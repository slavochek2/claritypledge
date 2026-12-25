/**
 * P1822 D2: a Stripe Checkout Session created on the server for the signed-in person, so the buyer's identity comes
 * from their login, never from the address bar (a Payment Link's client_reference_id can be edited by anyone).
 *
 * POST { period: 'month' | 'year', amount, currency } with the caller's JWT → { url }. Amount (in cents) and currency are
 * what the page shows; anything missing or different from the price in Stripe is refused with 412 (P1894), so nobody is
 * charged an amount their page did not name. With plan: 'guided_start' it buys Guided start instead: its one
 * payment now, and monthly Premium whose first charge comes three months later (`then`, also compared). The period is
 * then only the view to come back to. The profile id travels as client_reference_id
 * AND as the subscription's metadata.profile_id, so the webhook can place every later subscription event.
 * With manage: true it sells nothing: it returns the caller's own subscription page at Stripe, so a signed-in member
 * is not asked for their email and a code again (P1894 D14).
 * Promotion codes are allowed on Guided start and on monthly, not on yearly: the Guided start code is a fixed amount off three monthly invoices, and
 * Stripe limits a code to a product, not to a period (P1894). Return URLs are built from an exact origin of ours only (resolveExactOrigin).
 */

import type { StripeApi, StripeObject } from '../_shared/stripe.ts';

export interface CheckoutDeps {
  stripe: StripeApi | null;
  priceMonthly: string;
  priceYearly: string;
  /** Empty until Guided start is set up here; then only Guided start is refused, never Premium. */
  priceGuidedStart: string;
  /** The Stripe customer-portal settings to use; empty = the account's default. */
  portalConfiguration: string;
  origin: string;
  cors: Record<string, string>;
  getUser(token: string): Promise<{ id: string; email: string | null } | null>;
  existingCustomer(userId: string): Promise<string | null>;
  /** True when the person already holds a live Premium plan (a second checkout would bill them twice). */
  alreadyPremium(userId: string): Promise<boolean>;
  now(): Date;
}

/** What can be bought: Premium by the month or the year, or Guided start, paid once with Premium after it. */
type Item = 'month' | 'year' | 'guided_start';

const priceId = (d: CheckoutDeps, item: Item) =>
  ({ month: d.priceMonthly, year: d.priceYearly, guided_start: d.priceGuidedStart })[item];

/** Guided start is one payment; a Premium price renews every one month or every one year. */
function rhythmMatches(price: StripeObject, item: Item): boolean {
  if (item === 'guided_start') return price.type === 'one_time' && !price.recurring;
  return price.recurring?.interval === item && price.recurring?.interval_count === 1;
}

/**
 * True when Stripe's price is exactly what the page showed: same amount, currency and rhythm, for one unit, with VAT
 * added on top (an inclusive price hides VAT inside the amount; an unspecified one follows an account setting).
 */
function priceMatches(price: StripeObject, item: Item, amount: unknown, currency: unknown): boolean {
  return typeof amount === 'number' && typeof currency === 'string' &&
    price.active === true && price.unit_amount === amount && price.currency === currency &&
    rhythmMatches(price, item) && price.tax_behavior === 'exclusive' && !price.transform_quantity;
}

/** What the page says it is selling. Untrusted: compared, never charged. */
interface Shown { manage?: unknown; plan?: unknown; period?: unknown; amount?: unknown; currency?: unknown; /** Guided start: the monthly price after it. */ then?: unknown }

function itemOf({ plan, period }: Shown): Item | null {
  if (plan === 'guided_start') return plan;
  return plan === undefined && (period === 'month' || period === 'year') ? period : null;
}

/** Compares every price this purchase will charge with what the page showed: Guided start also charges monthly Premium later. */
async function checkPrices(d: CheckoutDeps, item: Item, shown: Shown): Promise<'ok' | 'changed' | 'unavailable'> {
  const first = await checkPrice(d, item, shown);
  return first === 'ok' && item === 'guided_start' ? await checkPrice(d, 'month', { ...shown, amount: shown.then }) : first;
}

/** Reads the price that would be charged and compares it with what the page showed. */
async function checkPrice(d: CheckoutDeps, item: Item, shown: Shown): Promise<'ok' | 'changed' | 'unavailable'> {
  if (shown.amount === undefined || shown.currency === undefined) return 'changed';
  const price = await d.stripe?.get(`prices/${encodeURIComponent(priceId(d, item))}`);
  if (!price) return 'unavailable';
  if (priceMatches(price, item, shown.amount, shown.currency)) return 'ok';
  console.error('stripe-checkout: the page and the Stripe price differ', { item });
  return 'changed';
}

/** Three calendar months after `from`; a day the month does not have becomes its last (30 November: 28 February). */
export function threeMonthsAfter(from: Date): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + 3);
  if (end.getUTCDate() !== from.getUTCDate()) end.setUTCDate(0);
  return end;
}

/** The fields that differ between Guided start and a subscription. Both ways back name the period (P1894). */
function itemFields(d: CheckoutDeps, userId: string, item: Item, period: unknown): Record<string, string> {
  if (item === 'guided_start') {
    const view = period === 'month' ? 'monthly' : 'yearly';
    // An hour of slack, so Stripe's page counts full days ("90 days free") while the buyer types.
    const until = threeMonthsAfter(new Date(d.now().getTime() + 3_600_000));
    const day = until.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    return {
      // Premium starts now as Stripe's trial, so the webhook grants it and a second purchase is refused like any member's.
      // Only Guided start makes a trial, which is how the page and the cost report know it.
      mode: 'subscription',
      'line_items[1][price]': d.priceMonthly,
      'line_items[1][quantity]': '1',
      'subscription_data[trial_end]': String(Math.floor(until.getTime() / 1000)),
      'subscription_data[metadata][plan]': item,
      'subscription_data[metadata][profile_id]': userId,
      // Stripe's own line names no date, and with a code it says "starting next month".
      'custom_text[submit][message]': `Premium is included until ${day}. It then continues at the monthly price above until you cancel. Cancel before that day and you pay nothing more.`,
      allow_promotion_codes: 'true',
      success_url: `${d.origin}/pricing?subscribed=1&plan=guided_start&period=${view}`,
      cancel_url: `${d.origin}/pricing?period=${view}`,
    };
  }
  const shownPeriod = item === 'year' ? 'yearly' : 'monthly';
  return {
    mode: 'subscription',
    'subscription_data[metadata][profile_id]': userId,
    ...(item === 'month' ? { allow_promotion_codes: 'true' } : {}),
    // The pricing page's thank-you note reads ?subscribed=1.
    success_url: `${d.origin}/pricing?subscribed=1&period=${shownPeriod}`,
    cancel_url: `${d.origin}/pricing?period=${shownPeriod}`,
  };
}

/** The Checkout Session fields for this buyer and what they buy. */
function sessionForm(d: CheckoutDeps, user: { id: string; email: string | null }, item: Item, period: unknown, customer: string | null): Record<string, string> {
  const form: Record<string, string> = {
    ...itemFields(d, user.id, item, period),
    'line_items[0][price]': priceId(d, item),
    'line_items[0][quantity]': '1',
    client_reference_id: user.id,
    // As P1794's Payment Links: Stripe Tax on the tax-exclusive prices, and a VAT ID field for EU business buyers.
    // D11 (founder): cards only (Apple Pay and Google Pay run on cards). A card payment confirms at once, so no buyer
    // holds Premium before paying, pays twice while a bank transfer settles, or is stuck unable to retry.
    'payment_method_types[0]': 'card',
    'automatic_tax[enabled]': 'true',
    // Otherwise Stripe follows the account's setting and may charge a local currency the page did not name (P1894).
    'adaptive_pricing[enabled]': 'false',
    'tax_id_collection[enabled]': 'true',
  };
  if (customer) {
    form.customer = customer;
    // Stripe Tax and the VAT ID field on a returning customer need Checkout to save the address and name it collects.
    form['customer_update[address]'] = 'auto';
    form['customer_update[name]'] = 'auto';
  }
  else if (user.email) form.customer_email = user.email;
  return form;
}

/** Two distinct prices, as the webhook requires: the same id in both would sell a price the webhook cannot tell apart. */
const premiumPricesSet = (d: CheckoutDeps) => !!d.priceMonthly && !!d.priceYearly && d.priceMonthly !== d.priceYearly;

/** The caller's own subscription page at Stripe. Only the customer recorded for their login is ever opened. */
async function portalSession(d: CheckoutDeps, userId: string): Promise<{ status: number; body: unknown }> {
  let customer: string | null;
  try {
    customer = await d.existingCustomer(userId);
  } catch {
    return { status: 500, body: { error: 'plan read failed' } };
  }
  if (!customer) return { status: 404, body: { error: 'no subscription' } };
  const session = await d.stripe?.post('billing_portal/sessions', {
    customer,
    return_url: `${d.origin}/pricing?period=yearly`,
    ...(d.portalConfiguration ? { configuration: d.portalConfiguration } : {}),
  });
  if (typeof session?.url !== 'string') return { status: 502, body: { error: 'portal unavailable' } };
  return { status: 200, body: { url: session.url } };
}

export async function handleStripeCheckout(req: Request, d: CheckoutDeps): Promise<Response> {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...d.cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: d.cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });
  if (!d.stripe || !premiumPricesSet(d)) return json(503, { error: 'not configured' });

  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return json(401, { error: 'unauthorized' });
  const user = await d.getUser(auth.slice('Bearer '.length));
  if (!user) return json(401, { error: 'unauthorized' });

  let shown: Shown;
  try {
    shown = (await req.json()) ?? {};
  } catch {
    return json(400, { error: 'bad body' });
  }
  if (shown.manage === true) {
    const { status, body } = await portalSession(d, user.id);
    return json(status, body);
  }
  const item = itemOf(shown);
  if (!item) return json(400, { error: 'bad period' });
  if (!priceId(d, item)) return json(503, { error: 'not configured' });

  let premium: boolean;
  let customer: string | null;
  try {
    // Guided start brings its own Premium, so a member would pay for two. They write to us instead (the page says so).
    premium = await d.alreadyPremium(user.id);
    customer = await d.existingCustomer(user.id);
  } catch {
    return json(500, { error: 'plan read failed' });
  }
  if (premium) return json(409, { error: 'already_premium' });

  const checked = await checkPrices(d, item, shown);
  if (checked === 'unavailable') return json(502, { error: 'checkout unavailable' });
  // Not 409: a tab opened before this check existed reads 409 as "already subscribed".
  if (checked === 'changed') return json(412, { error: 'price_changed' });

  const form = sessionForm(d, user, item, shown.period, customer);

  const session = await d.stripe.post('checkout/sessions', form);
  if (!session || typeof session.url !== 'string') return json(502, { error: 'checkout unavailable' });
  return json(200, { url: session.url });
}
