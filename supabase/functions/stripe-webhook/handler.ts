/**
 * P1822: the Stripe webhook and the daily reconcile. Testable with fakes; index.ts holds env and clients.
 *
 * Webhook: verify the signature BEFORE anything else (an unverified request writes nothing), then re-read the
 * subscription from Stripe's API and write that state, so a repeated or out-of-order event cannot roll a record back.
 * Reconcile (x-plan-reconcile header = PLAN_RECONCILE_SECRET): walk every subscription Stripe has and repair drift for
 * the ones we can place (already recorded, or carrying metadata.profile_id from our own checkout).
 */

import { idOf, priceOf, profileOf, recordFromSubscription, verifyStripeSignature, type PlanRecordArgs, type StripeApi, type StripeObject } from '../_shared/stripe.ts';
import { secretMatches } from '../_shared/secret-matches.ts';

export const SECRET_OFF = 'not-configured';

export interface WebhookDeps {
  signingSecret: string;
  reconcileSecret: string;
  stripe: StripeApi | null;
  /** The Premium price ids (monthly, yearly). A subscription to any other product on the account is never applied. */
  premiumPrices: Set<string>;
  /** The reconcile's single write: every record in one RPC, returning per-result counts, or null on failure. */
  applyBatch(records: PlanRecordArgs[]): Promise<{ applied: number; unmatched: number; ignored: number; failed?: number } | null>;
  nowSeconds(): number;
  apply(args: PlanRecordArgs): Promise<string | null>;
  knownSubscriptions(): Promise<Set<string> | null>;
}

const HANDLED = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.paid', // a bank debit settles: the first invoice paid is what starts Premium
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated', // an inquiry that escalates to a chargeback arrives as an update
  'charge.dispute.closed', // a lost dispute may first show as lost here
]);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The subscription a charge paid for, through its invoice only. A charge with no invoice (a donation, a one-off
 *  product) belongs to no subscription: never guessed from the customer's latest one. */
/** Stripe could not be read mid-event: the delivery answers 500 so Stripe retries it, never 200. */
class StripeReadError extends Error {}

async function mustGet(stripe: StripeApi, path: string): Promise<StripeObject> {
  const obj = await stripe.get(path);
  if (!obj) throw new StripeReadError(path.split('/')[0]);
  return obj;
}

async function subscriptionOfCharge(stripe: StripeApi, charge: StripeObject): Promise<string | null> {
  const invoiceId = idOf(charge.invoice);
  if (!invoiceId) return null;
  const inv = await mustGet(stripe, `invoices/${encodeURIComponent(invoiceId)}`);
  return idOf(inv.subscription) ?? idOf(inv.parent?.subscription_details?.subscription);
}

/** Dispute states that are a chargeback: open or lost. An inquiry (warning_*) and a won dispute cancel nothing. */
const CHARGEBACK = new Set(['needs_response', 'under_review', 'lost']);

/** The subscription an invoice belongs to (older API versions name it directly, newer ones under parent). */
function invoiceSubscription(inv: StripeObject): string | null {
  return idOf(inv.subscription) ?? idOf(inv.parent?.subscription_details?.subscription);
}

/** The subscription a chargeback is about, or none (nothing is cancelled) for an inquiry or a won dispute. */
async function disputedSubscription(stripe: StripeApi, event: StripeObject): Promise<string | null> {
  // The dispute as it stands now, not the event's snapshot: a late 'needs_response' delivery after a win cancels nothing.
  const dispute = event.id ? await mustGet(stripe, `disputes/${encodeURIComponent(event.id)}`) : event;
  if (!CHARGEBACK.has(dispute.status)) return null;
  const chargeId = idOf(dispute.charge);
  const charge = chargeId ? await mustGet(stripe, `charges/${encodeURIComponent(chargeId)}`) : null;
  return charge ? await subscriptionOfCharge(stripe, charge) : null;
}

/**
 * Which subscription an event is about, the checkout reference it carries, and whether the event cancels it.
 * D10: a full refund or a bank dispute cancels the subscription in Stripe, so Premium follows Stripe's status alone.
 */
async function eventTarget(stripe: StripeApi, event: StripeObject):
  Promise<{ subscription: string | null; checkoutRef: string | null; cancel: boolean }> {
  const obj = event.data?.object ?? {};
  switch (event.type) {
    case 'checkout.session.completed':
      return { subscription: idOf(obj.subscription), checkoutRef: typeof obj.client_reference_id === 'string' ? obj.client_reference_id : null, cancel: false };
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return { subscription: idOf(obj), checkoutRef: null, cancel: false };
    case 'invoice.payment_failed':
    case 'invoice.paid':
      return { subscription: invoiceSubscription(obj), checkoutRef: null, cancel: false };
    case 'charge.refunded': {
      // The charge as it stands now, in our pinned API version: a late or failed refund's event snapshot does not decide,
      // and the endpoint's version may omit the invoice. Only a full refund of a real charge cancels; a partial refund
      // is a goodwill credit.
      const charge = obj.id ? await mustGet(stripe, `charges/${encodeURIComponent(obj.id)}`) : obj;
      const full = typeof charge.amount === 'number' && charge.amount > 0 && charge.amount_refunded >= charge.amount;
      if (!full) return { subscription: null, checkoutRef: null, cancel: false };
      return { subscription: await subscriptionOfCharge(stripe, charge), checkoutRef: null, cancel: true };
    }
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
      return { subscription: await disputedSubscription(stripe, obj), checkoutRef: null, cancel: true };
  }
  return { subscription: null, checkoutRef: null, cancel: false };
}

/**
 * A subscription is Premium only when every item is on a Premium price and Stripe sent the whole item list. Our checkout
 * makes exactly one item; a mixed subscription (edited in Stripe) never grants Premium, so it is never ours to cancel and
 * a refund or dispute on it cannot leave Premium running.
 */
function isPremium(sub: StripeObject, prices: Set<string>): boolean {
  const list = sub.items as StripeObject | undefined;
  const items = (list?.data ?? []) as StripeObject[];
  if (list?.has_more === true) return false;
  return items.length === 0 ? prices.has(priceOf(sub) ?? '') : items.every((it) => prices.has(idOf(it.price) ?? ''));
}

/**
 * The status to record. Another product never grants Premium: recorded as ended, so a Premium subscription moved to
 * another price loses Premium. A new subscription whose first invoice is not paid yet is recorded as incomplete even
 * when Stripe already shows it active: a bank debit (ACH, SEPA) activates the subscription while the money is still
 * on its way (Stripe: do not use subscription status alone), and invoice.paid brings the real status.
 */
function statusFor(sub: StripeObject, prices: Set<string>, firstInvoice: StripeObject | null): string | null {
  if (!isPremium(sub, prices)) return 'canceled';
  const pending = firstInvoice?.billing_reason === 'subscription_create' && firstInvoice.status !== 'paid';
  return pending && sub.status === 'active' ? 'incomplete' : (sub.status ?? null);
}

/** statusFor, reading the latest invoice when the subscription carries only its id. Undefined when that read failed. */
async function recordedStatus(stripe: StripeApi, sub: StripeObject, prices: Set<string>): Promise<string | null | undefined> {
  const li = sub.latest_invoice;
  if (!isPremium(sub, prices) || sub.status !== 'active' || !li) return statusFor(sub, prices, null);
  const invoice = typeof li === 'object' ? li : await stripe.get(`invoices/${encodeURIComponent(li)}`);
  return invoice ? statusFor(sub, prices, invoice) : undefined;
}

/** Subscription states that are already over: cancelling again is not needed. */
const ENDED = new Set(['canceled', 'incomplete_expired']);

/**
 * D10: refunded in full or disputed: stop billing now. Only a Premium subscription is ever cancelled (another product on
 * the account is not ours to end), and an ended one is not cancelled again, so a retry is harmless. Null when the cancel
 * failed; a cancel that failed because Stripe ended it meanwhile counts as done.
 */
/**
 * Stripe's cancel stops automatic collection of the customer's finalized invoices (API reference, Cancel a
 * subscription), which would pause what the customer owes for another product. These are the open invoices of the
 * customer's other subscriptions still collecting automatically, read before the cancel so it can be undone after.
 */
/** The customer's open invoices: this subscription's own, and other products' that collect automatically. */
async function openInvoices(stripe: StripeApi, sub: StripeObject): Promise<{ own: string[]; others: string[] } | null> {
  const customer = idOf(sub.customer);
  const found = { own: [] as string[], others: [] as string[] };
  if (!customer) return found;
  // Every page. Null when Stripe could not list them: the cancel waits (500, Stripe retries) rather than act unseen.
  let after = '';
  for (;;) {
    const list = await stripe.get(`invoices?customer=${encodeURIComponent(customer)}&status=open&limit=100${after}`);
    if (!list) return null;
    const page = (list.data ?? []) as StripeObject[];
    for (const inv of page) {
      if (invoiceSubscription(inv) === sub.id) found.own.push(inv.id as string);
      else if (inv.auto_advance === true) found.others.push(inv.id as string);
    }
    if (!list.has_more || !page.length) return found;
    after = `&starting_after=${encodeURIComponent(page[page.length - 1].id)}`;
  }
}

/** Voids the cancelled subscription's own open invoices, so the customer cannot pay for Premium they no longer get. */
async function voidInvoices(stripe: StripeApi, invoices: string[]): Promise<void> {
  for (const inv of invoices) {
    if (!(await stripe.post(`invoices/${encodeURIComponent(inv)}/void`, {}))) {
      console.error('stripe-webhook: open invoice of a cancelled subscription not voided', { invoice: inv });
    }
  }
}

/** Turns automatic collection back on for those invoices; a failure is logged for the founder, never retried. */
async function resumeCollection(stripe: StripeApi, invoices: string[]): Promise<void> {
  for (const inv of invoices) {
    if (!(await stripe.post(`invoices/${encodeURIComponent(inv)}`, { auto_advance: 'true' }))) {
      console.error('stripe-webhook: collection not resumed on another invoice', { invoice: inv });
    }
  }
}

async function cancelPremium(stripe: StripeApi, sub: StripeObject, prices: Set<string>): Promise<StripeObject | null> {
  if (!isPremium(sub, prices)) return sub;
  const open = await openInvoices(stripe, sub);
  if (open === null) return null;
  // Already cancelled (a replay, or a void that failed last time): void its open invoices again, nothing more.
  if (ENDED.has(sub.status)) {
    await voidInvoices(stripe, open.own);
    return sub;
  }
  const id = encodeURIComponent(sub.id);
  // A timeout rejects rather than answering null: either way, re-read what Stripe holds now.
  const after = (await stripe.del(`subscriptions/${id}`).catch(() => null)) ?? (await stripe.get(`subscriptions/${id}`).catch(() => null));
  if (!after || !ENDED.has(after.status)) return null;
  await voidInvoices(stripe, open.own);
  await resumeCollection(stripe, open.others);
  console.log('stripe-webhook: cancelled', { subscription: sub.id });
  return after;
}

/** The signed, parsed event, or the refusal to answer. */
async function verifiedEvent(raw: string, req: Request, d: WebhookDeps): Promise<StripeObject | Response> {
  // An unsigned request is refused the same way whether or not billing is set up (the prod smoke relies on it).
  if (!req.headers.get('Stripe-Signature')) return json(400, { error: 'bad signature' });
  // Both Premium prices must be configured: one missing would read its subscribers as another product and end them.
  if (d.signingSecret === SECRET_OFF || !d.stripe || d.premiumPrices.size < 2) return json(503, { error: 'not configured' });
  if (!(await verifyStripeSignature(raw, req.headers.get('Stripe-Signature'), d.signingSecret, d.nowSeconds()))) {
    return json(400, { error: 'bad signature' });
  }
  try {
    return JSON.parse(raw);
  } catch {
    return json(400, { error: 'bad body' });
  }
}

async function handleEvent(raw: string, req: Request, d: WebhookDeps): Promise<Response> {
  const verified = await verifiedEvent(raw, req, d);
  if (verified instanceof Response) return verified;
  const event = verified;
  if (!HANDLED.has(event.type) || !d.stripe) return json(200, { received: true, ignored: true });

  let target: Awaited<ReturnType<typeof eventTarget>>;
  try {
    target = await eventTarget(d.stripe, event);
  } catch (e) {
    if (e instanceof StripeReadError) return json(500, { error: 'stripe read failed' });
    throw e;
  }
  if (!target.subscription) {
    console.log('stripe-webhook: no subscription', { id: event.id, type: event.type });
    return json(200, { received: true, ignored: true });
  }
  let sub = await d.stripe.get(`subscriptions/${encodeURIComponent(target.subscription)}`);
  // Stripe could not be read: answer 500 so Stripe retries the delivery later.
  if (!sub) return json(500, { error: 'stripe read failed' });
  // Another product's subscription (no Premium price, no person in its metadata, never recorded) is not ours:
  // ignored, so the founder's unmatched list is not filled with it every billing cycle. One we hold a record for is
  // always applied, so a Premium record can never be left standing; if the records cannot be read, it is applied too.
  if (!isPremium(sub, d.premiumPrices) && profileOf(sub) === null && (await d.knownSubscriptions())?.has(sub.id) === false) {
    return json(200, { received: true, ignored: true });
  }
  if (target.cancel) {
    sub = await cancelPremium(d.stripe, sub, d.premiumPrices);
    if (!sub) return json(500, { error: 'stripe cancel failed' });
  }
  const args = recordFromSubscription(sub, event.id ?? null, null, d.premiumPrices);
  const status = await recordedStatus(d.stripe, sub, d.premiumPrices);
  if (status === undefined) return json(500, { error: 'stripe read failed' });
  args.p_status = status;
  // A checkout must name the same person our server wrote into the subscription. A mismatch (an edited Payment
  // Link) carries no person, so the record is reported unmatched, never applied to anyone.
  if (event.type === 'checkout.session.completed' && target.checkoutRef !== args.p_ref) args.p_ref = null;
  const result = await d.apply(args);
  if (result === null) return json(500, { error: 'write failed' });
  console.log('stripe-webhook: applied', { id: event.id, type: event.type, result });
  return json(200, { received: true, result });
}

async function handleReconcile(d: WebhookDeps): Promise<Response> {
  if (!d.stripe || d.premiumPrices.size < 2) return json(503, { error: 'not configured' });
  const known = await d.knownSubscriptions();
  if (!known) return json(500, { error: 'read failed' });
  let after: string | null = null;
  // Read every page first, then write once: one batch RPC, never one write per subscription (metered rule 1).
  const records: PlanRecordArgs[] = [];
  let skipped = 0;
  for (;;) {
    const list = await d.stripe.get(`subscriptions?status=all&limit=100&expand[]=data.latest_invoice${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`);
    if (!list) return json(500, { error: 'stripe read failed' });
    for (const sub of (list.data ?? []) as StripeObject[]) {
      const premium = isPremium(sub, d.premiumPrices);
      const placeable = known.has(sub.id) || (premium && profileOf(sub) !== null);
      if (!placeable) { skipped++; continue; }
      const args = recordFromSubscription(sub, 'reconcile', null, d.premiumPrices);
      args.p_status = statusFor(sub, d.premiumPrices, typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null);
      records.push(args);
    }
    if (!list.has_more || !list.data?.length) break;
    after = list.data[list.data.length - 1].id;
  }
  const counts = records.length ? await d.applyBatch(records) : { applied: 0, unmatched: 0, ignored: 0 };
  if (!counts) return json(500, { error: 'write failed', records: records.length });
  console.log('stripe-webhook: reconcile', { ...counts, skipped });
  return json(200, { ...counts, skipped });
}

export async function handleStripeWebhook(req: Request, d: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });
  const reconcileHeader = req.headers.get('x-plan-reconcile');
  if (reconcileHeader !== null) {
    if (d.reconcileSecret === SECRET_OFF || !secretMatches(reconcileHeader, d.reconcileSecret)) {
      return json(401, { error: 'unauthorized' });
    }
    return await handleReconcile(d);
  }
  return await handleEvent(await req.text(), req, d);
}
