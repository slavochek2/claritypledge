/**
 * P1822 D2: a Stripe Checkout Session created on the server for the signed-in person, so the buyer's identity comes
 * from their login, never from the address bar (a Payment Link's client_reference_id can be edited by anyone).
 *
 * POST { period: 'month' | 'year' } with the caller's JWT → { url }. The profile id travels as client_reference_id
 * AND as the subscription's metadata.profile_id, so the webhook can place every later subscription event.
 * Promotion codes are allowed (Solution item 10). Return URLs are built from the allowed origin only.
 */

import type { StripeApi, StripeObject } from '../_shared/stripe.ts';

export interface CheckoutDeps {
  stripe: StripeApi | null;
  priceMonthly: string;
  priceYearly: string;
  origin: string;
  cors: Record<string, string>;
  getUser(token: string): Promise<{ id: string; email: string | null } | null>;
  existingCustomer(userId: string): Promise<string | null>;
  /** True when the person already holds a live Premium plan (a second checkout would bill them twice). */
  alreadyPremium(userId: string): Promise<boolean>;
}

/** The Checkout Session fields for this buyer and period. */
function sessionForm(d: CheckoutDeps, user: { id: string; email: string | null }, period: 'month' | 'year', customer: string | null): Record<string, string> {
  const form: Record<string, string> = {
    mode: 'subscription',
    'line_items[0][price]': period === 'year' ? d.priceYearly : d.priceMonthly,
    'line_items[0][quantity]': '1',
    client_reference_id: user.id,
    'subscription_data[metadata][profile_id]': user.id,
    allow_promotion_codes: 'true',
    // As P1794's Payment Links: Stripe Tax on the tax-exclusive prices, and a VAT ID field for EU business buyers.
    'automatic_tax[enabled]': 'true',
    'tax_id_collection[enabled]': 'true',
    // The pricing page's existing thank-you note reads ?subscribed=1; its period param is 'yearly'.
    success_url: `${d.origin}/pricing?subscribed=1`,
    cancel_url: period === 'year' ? `${d.origin}/pricing?period=yearly` : `${d.origin}/pricing`,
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

/** Creates the session. A saved Stripe customer that is gone (deleted in Stripe) gets one fresh try by email. */
async function createSession(stripe: StripeApi, form: Record<string, string>, email: string | null): Promise<StripeObject | null> {
  const session = await stripe.post('checkout/sessions', form);
  if (session || !form.customer) return session;
  const { customer: _gone, 'customer_update[address]': _a, 'customer_update[name]': _n, ...fresh } = form;
  if (email) fresh.customer_email = email;
  return await stripe.post('checkout/sessions', fresh);
}

export async function handleStripeCheckout(req: Request, d: CheckoutDeps): Promise<Response> {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...d.cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: d.cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });
  // Two distinct prices, as the webhook requires: the same id in both would sell a price the webhook cannot tell apart.
  if (!d.stripe || !d.priceMonthly || !d.priceYearly || d.priceMonthly === d.priceYearly) return json(503, { error: 'not configured' });

  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return json(401, { error: 'unauthorized' });
  const user = await d.getUser(auth.slice('Bearer '.length));
  if (!user) return json(401, { error: 'unauthorized' });

  let period: unknown;
  try {
    period = (await req.json())?.period;
  } catch {
    return json(400, { error: 'bad body' });
  }
  if (period !== 'month' && period !== 'year') return json(400, { error: 'bad period' });

  let premium: boolean;
  let customer: string | null;
  try {
    premium = await d.alreadyPremium(user.id);
    customer = await d.existingCustomer(user.id);
  } catch {
    return json(500, { error: 'plan read failed' });
  }
  if (premium) return json(409, { error: 'already_premium' });

  const form = sessionForm(d, user, period, customer);

  const session = await createSession(d.stripe, form, user.email);
  if (!session || typeof session.url !== 'string') return json(502, { error: 'checkout unavailable' });
  return json(200, { url: session.url });
}
