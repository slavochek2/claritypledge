/**
 * P1822: the small part of Stripe's API the plan functions use, over plain fetch (no SDK).
 *
 * Signature check: Stripe signs `${t}.${raw body}` with HMAC-SHA256 under the endpoint's signing secret and sends
 * `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>...]`. A request is accepted only when one v1 matches and t is within
 * the tolerance, so a captured request cannot be replayed later.
 *
 * Logging rule: event ids, types and status codes only; never a key, a signature, an email or a payload.
 */

export const SIGNATURE_TOLERANCE_SECONDS = 300;

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function equalTime(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function signPayload(secret: string, timestamp: number, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${payload}`)));
}

/** True only for a well-formed header carrying a matching v1 signature inside the tolerance window. */
export async function verifyStripeSignature(
  payload: string, header: string | null, secret: string, nowSeconds: number,
  tolerance = SIGNATURE_TOLERANCE_SECONDS,
): Promise<boolean> {
  if (!header || !secret) return false;
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2);
    if (k?.trim() === 't') t = Number(v);
    else if (k?.trim() === 'v1' && v) v1.push(v.trim());
  }
  if (!Number.isFinite(t) || v1.length === 0) return false;
  if (Math.abs(nowSeconds - t) > tolerance) return false;
  const expected = await signPayload(secret, t, payload);
  return v1.some((s) => equalTime(s, expected));
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Stripe's payloads are untyped JSON read defensively
export type StripeObject = Record<string, any>;

export interface StripeApi {
  get(path: string): Promise<StripeObject | null>;
  post(path: string, form: Record<string, string>): Promise<StripeObject | null>;
  /** DELETE (cancel a subscription now). Null on a failed request. */
  del(path: string): Promise<StripeObject | null>;
}

export function stripeApi(secretKey: string, fetchImpl: typeof fetch = fetch): StripeApi {
  const headers = { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': '2024-06-20' };
  // One request. Null on any failure (an HTTP error, a timeout, a network error): every caller already treats null as
  // "Stripe did not answer", so a throw never escapes as an unhandled 500 without CORS headers.
  async function call(method: string, path: string, label: string, form?: Record<string, string>): Promise<StripeObject | null> {
    try {
      const res = await fetchImpl(`https://api.stripe.com/v1/${path}`, {
        method,
        headers: form ? { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' } : headers,
        body: form ? new URLSearchParams(form).toString() : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return await res.json();
      console.error(`stripe: ${method} failed`, { status: res.status, path: label });
      await res.body?.cancel();
    } catch (e) {
      console.error(`stripe: ${method} failed`, { error: e instanceof Error ? e.name : 'unknown', path: label });
    }
    return null;
  }
  return {
    get: (path) => call('GET', path, path.split('?')[0].split('/')[0]),
    del: (path) => call('DELETE', path, path.split('/')[0]),
    post: (path, form) => call('POST', path, path, form),
  };
}

export interface PlanRecordArgs {
  p_event_id: string | null;
  p_ref: string | null;
  p_customer: string | null;
  p_subscription: string | null;
  p_status: string | null;
  p_price: string | null;
  p_interval: string | null;
  p_period_end: string | null;
  p_cancel_at_period_end: boolean;
  p_flag: string | null;
}

function idOf(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof (v as StripeObject).id === 'string') return (v as StripeObject).id;
  return null;
}

/** The profile our own server checkout wrote onto the subscription (Payment Links cannot set it). */
export function profileOf(sub: StripeObject): string | null {
  return typeof sub.metadata?.profile_id === 'string' ? sub.metadata.profile_id : null;
}

/** The price of the subscription's first item. */
export function priceOf(sub: StripeObject): string | null {
  return idOf(sub.items?.data?.[0]?.price);
}

/**
 * The arguments for _plan_apply_subscription from a subscription AS STRIPE REPORTS IT NOW. The person is only ever
 * the profile our server checkout wrote into the subscription's metadata (P1822 review: a Payment Link's
 * client_reference_id is editable by anyone, so it is never trusted on its own).
 */
export function recordFromSubscription(sub: StripeObject, eventId: string | null, flag: string | null, prices?: Set<string>): PlanRecordArgs {
  // The Premium item when one is named (an add-on listed first must not supply the price, interval or period).
  const items = (sub.items?.data ?? []) as StripeObject[];
  const item = (prices && items.find((it) => prices.has(idOf(it.price) ?? ''))) ?? items[0];
  // Newer API versions moved the period onto the item; read either.
  const periodEnd = sub.current_period_end ?? item?.current_period_end ?? null;
  return {
    p_event_id: eventId,
    p_ref: profileOf(sub),
    p_customer: idOf(sub.customer),
    p_subscription: typeof sub.id === 'string' ? sub.id : null,
    p_status: typeof sub.status === 'string' ? sub.status : null,
    p_price: idOf(item?.price),
    p_interval: item?.price?.recurring?.interval ?? null,
    p_period_end: typeof periodEnd === 'number' ? new Date(periodEnd * 1000).toISOString() : null,
    // Stripe's portal may name the day instead of the period (P1894).
    p_cancel_at_period_end: sub.cancel_at_period_end === true || (typeof sub.cancel_at === 'number' && typeof periodEnd === 'number' && sub.cancel_at <= periodEnd),
    p_flag: flag,
  };
}

export { idOf };
