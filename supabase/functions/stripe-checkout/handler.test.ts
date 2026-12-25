import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleStripeCheckout, threeMonthsAfter, type CheckoutDeps } from './handler.ts';

const price = (unit_amount: number, interval: string) => ({
  active: true, unit_amount, currency: 'usd', recurring: { interval, interval_count: 1 }, tax_behavior: 'exclusive', transform_quantity: null,
});
const PRICES: Record<string, Record<string, unknown>> = { 'prices/price_m': price(11900, 'month'), 'prices/price_y': price(99600, 'year'), 'prices/price_g': { ...price(180000, ''), type: 'one_time', recurring: null } };
/** What the page sends for each period. */
const MONTH = { period: 'month', amount: 11900, currency: 'usd' };
const YEAR = { period: 'year', amount: 99600, currency: 'usd' };
const GUIDED = { plan: 'guided_start', amount: 180000, currency: 'usd', then: 11900 };

function deps(posted: Record<string, string>[], over: Partial<CheckoutDeps> = {}): CheckoutDeps {
  return {
    stripe: { get: (p) => Promise.resolve(PRICES[p] ?? null), post: (_p, f) => { posted.push(f); return Promise.resolve({ url: 'https://checkout.stripe.com/x' }); }, del: () => Promise.resolve(null) },
    priceMonthly: 'price_m',
    priceYearly: 'price_y',
    priceGuidedStart: 'price_g',
    portalConfiguration: '',
    origin: 'https://claritypledge.com',
    cors: {},
    getUser: (t) => Promise.resolve(t === 'good' ? { id: 'user-1', email: 'a@example.com' } : null),
    existingCustomer: () => Promise.resolve(null),
    alreadyPremium: () => Promise.resolve(false),
    now: () => new Date('2026-12-24T10:00:00Z'),
    ...over,
  };
}

const req = (body: unknown, token: string | null = 'good') =>
  new Request('http://x/', { method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });

Deno.test('the buyer comes from the login, never from the request body', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req({ ...YEAR, client_reference_id: 'someone-else' }), deps(posted));
  assertEquals(res.status, 200);
  assertEquals(posted[0].client_reference_id, 'user-1');
  assertEquals(posted[0]['subscription_data[metadata][profile_id]'], 'user-1');
  assertEquals(posted[0]['line_items[0][price]'], 'price_y');
  assertEquals(posted[0].customer_email, 'a@example.com');
});

Deno.test('no login, a bad period, or no configuration creates no session', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req(MONTH, null), deps(posted))).status, 401);
  assertEquals((await handleStripeCheckout(req(MONTH, 'bad'), deps(posted))).status, 401);
  assertEquals((await handleStripeCheckout(req({ ...MONTH, period: 'week' }), deps(posted))).status, 400);
  assertEquals((await handleStripeCheckout(req(MONTH), deps(posted, { stripe: null }))).status, 503);
  assertEquals(posted.length, 0);
});

Deno.test('someone already on Premium gets no second checkout', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req(MONTH), deps(posted, { alreadyPremium: () => Promise.resolve(true) }));
  assertEquals(res.status, 409);
  assertEquals(posted.length, 0);
});

Deno.test('a plan read that fails refuses the checkout (never a possible double bill)', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req(MONTH), deps(posted, { alreadyPremium: () => Promise.reject(new Error('x')) }));
  assertEquals(res.status, 500);
  assertEquals(posted.length, 0);
});

Deno.test('the session carries Stripe Tax and the VAT ID field; the same price in both settings is refused', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req(MONTH), deps(posted))).status, 200);
  assertEquals(posted[0]['automatic_tax[enabled]'], 'true');
  assertEquals(posted[0]['tax_id_collection[enabled]'], 'true');
  assertEquals(posted[0]['payment_method_types[0]'], 'card', 'D11: cards only');
  const same = await handleStripeCheckout(req(MONTH), deps(posted, { priceYearly: 'price_m' , priceMonthly: 'price_m' }));
  assertEquals(same.status, 503);
});

Deno.test('an existing customer is reused instead of a new email', async () => {
  const posted: Record<string, string>[] = [];
  await handleStripeCheckout(req(MONTH), deps(posted, { existingCustomer: () => Promise.resolve('cus_9') }));
  assertEquals(posted[0].customer, 'cus_9');
  assertEquals(posted[0].customer_email, undefined);
  assertEquals(posted[0]['line_items[0][price]'], 'price_m');
});

Deno.test('P1894: a page that shows another amount, currency or period, or sends none, is refused before Stripe opens', async () => {
  const posted: Record<string, string>[] = [];
  const bodies = [
    { period: 'month' }, { period: 'year' }, // a tab opened before the check existed
    { ...MONTH, amount: 2900 }, { ...YEAR, amount: 29000 }, { ...MONTH, amount: '11900' }, { ...MONTH, amount: null },
    { period: 'month', amount: 11900 }, { ...MONTH, currency: 'eur' },
    { ...MONTH, period: 'year' }, { ...YEAR, period: 'month' },
  ];
  for (const body of bodies) {
    const res = await handleStripeCheckout(req(body), deps(posted));
    assertEquals([res.status, await res.json()], [412, { error: 'price_changed' }], JSON.stringify(body));
  }
  assertEquals(posted.length, 0);
});

Deno.test('P1894: a Stripe price that is archived, tax-inclusive, or on another rhythm is refused', async () => {
  const posted: Record<string, string>[] = [];
  const wrong = [
    { active: false }, { tax_behavior: 'inclusive' }, { tax_behavior: 'unspecified' }, { unit_amount: null }, { transform_quantity: { divide_by: 2 } }, { recurring: null },
    { recurring: { interval: 'month', interval_count: 3 } }, { recurring: { interval: 'year', interval_count: 1 } },
  ];
  for (const w of wrong) {
    const d = deps(posted);
    d.stripe!.get = () => Promise.resolve({ ...price(11900, 'month'), ...w });
    assertEquals((await handleStripeCheckout(req(MONTH), d)).status, 412, JSON.stringify(w));
  }
  assertEquals(posted.length, 0);
});

Deno.test('P1894: a price Stripe cannot give right now is an error to retry, not a changed price', async () => {
  const posted: Record<string, string>[] = [];
  const d = deps(posted);
  d.stripe!.get = () => Promise.resolve(null);
  assertEquals((await handleStripeCheckout(req(MONTH), d)).status, 502);
  assertEquals(posted.length, 0);
});

Deno.test('P1894: the code field is offered on monthly only, and Back keeps the period', async () => {
  const posted: Record<string, string>[] = [];
  await handleStripeCheckout(req(MONTH), deps(posted));
  await handleStripeCheckout(req(YEAR), deps(posted));
  assertEquals(posted.map((f) => f['line_items[0][price]']), ['price_m', 'price_y']);
  assertEquals(posted.map((f) => f.allow_promotion_codes), ['true', undefined]);
  assertEquals(posted.map((f) => f['adaptive_pricing[enabled]']), ['false', 'false']);
  assertEquals(posted.map((f) => new URL(f.success_url).search), ['?subscribed=1&period=monthly', '?subscribed=1&period=yearly']);
  assertEquals(posted.map((f) => f.cancel_url), [
    'https://claritypledge.com/pricing?period=monthly', 'https://claritypledge.com/pricing?period=yearly',
  ]);
});

Deno.test('P1894: Guided start is paid once now, and its Premium is charged monthly from three months later', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req(GUIDED), deps(posted))).status, 200);
  const f = posted[0];
  assertEquals([f.mode, f['line_items[0][price]'], f['line_items[1][price]'], f.client_reference_id], ['subscription', 'price_g', 'price_m', 'user-1']);
  assertEquals(new Date(Number(f['subscription_data[trial_end]']) * 1000).toISOString(), '2027-03-24T11:00:00.000Z');
  assertEquals([f['subscription_data[metadata][plan]'], f['subscription_data[metadata][profile_id]']], ['guided_start', 'user-1']);
  assertEquals(f['custom_text[submit][message]'].startsWith('Premium is included until March 24, 2027.'), true);
  assertEquals([f['adaptive_pricing[enabled]'], f['automatic_tax[enabled]'], f['tax_id_collection[enabled]'], f.allow_promotion_codes], ['false', 'true', 'true', 'true']);
  assertEquals([f.success_url, f.cancel_url], ['https://claritypledge.com/pricing?subscribed=1&plan=guided_start&period=yearly', 'https://claritypledge.com/pricing?period=yearly']);
  await handleStripeCheckout(req({ ...GUIDED, period: 'month' }), deps(posted));
  assertEquals([posted[1].cancel_url, new URL(posted[1].success_url).searchParams.get('period')], ['https://claritypledge.com/pricing?period=monthly', 'monthly']);
  // Premium bought on its own starts paid: only Guided start makes a trial.
  await handleStripeCheckout(req(MONTH), deps(posted));
  assertEquals([posted[2]['subscription_data[trial_end]'], posted[2]['line_items[1][price]']], [undefined, undefined]);
});

Deno.test('P1894: three months later is the same day, or the last day of a shorter month', () => {
  const after = (day: string) => threeMonthsAfter(new Date(`${day}T10:00:00Z`)).toISOString().slice(0, 10);
  assertEquals(['2026-12-24', '2026-11-30', '2027-11-30', '2027-01-31', '2026-10-15'].map(after), ['2027-03-24', '2027-02-28', '2028-02-29', '2027-04-30', '2027-01-15']);
});

Deno.test('P1894: someone on Premium, or already in Guided start, gets no checkout for Guided start', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req(GUIDED), deps(posted, { alreadyPremium: () => Promise.resolve(true) }))).status, 409);
  assertEquals(posted.length, 0);
});

Deno.test('P1894: Guided start is refused when the later monthly price is missing or not the one shown', async () => {
  const posted: Record<string, string>[] = [];
  for (const then of [undefined, 9900, 180000]) assertEquals((await handleStripeCheckout(req({ ...GUIDED, then }), deps(posted))).status, 412);
  assertEquals(posted.length, 0);
});

Deno.test('P1894: Guided start at another amount, on a subscription price, or signed out is refused', async () => {
  const posted: Record<string, string>[] = [];
  const d = deps(posted);
  for (const body of [{ ...GUIDED, amount: 120000 }, { plan: 'guided_start' }, { ...GUIDED, currency: 'thb' }]) assertEquals((await handleStripeCheckout(req(body), d)).status, 412);
  assertEquals((await handleStripeCheckout(req(GUIDED), deps(posted, { priceGuidedStart: 'price_m' }))).status, 412);
  assertEquals((await handleStripeCheckout(req({ ...GUIDED, amount: 11900 }), deps(posted, { priceGuidedStart: 'price_m' }))).status, 412);
  assertEquals((await handleStripeCheckout(req({ ...MONTH, amount: 180000 }), deps(posted, { priceMonthly: 'price_g' }))).status, 412);
  assertEquals((await handleStripeCheckout(req({ ...GUIDED, plan: 'other', period: 'month' }), d)).status, 400);
  assertEquals((await handleStripeCheckout(req(GUIDED, null), d)).status, 401);
  assertEquals(posted.length, 0);
});

Deno.test('P1894: without a Guided start price only Guided start is refused; Premium still sells', async () => {
  const posted: Record<string, string>[] = [];
  const d = deps(posted, { priceGuidedStart: '' });
  assertEquals((await handleStripeCheckout(req(GUIDED), d)).status, 503);
  assertEquals((await handleStripeCheckout(req(YEAR), d)).status, 200);
});

Deno.test('manage opens the page of the customer recorded for the login, whatever the body names', async () => {
  const posted: Record<string, string>[] = [];
  const paths: string[] = [];
  const asked: string[] = [];
  const over = (configuration: string): Partial<CheckoutDeps> => ({
    portalConfiguration: configuration,
    existingCustomer: (id) => { asked.push(id); return Promise.resolve('cus_mine'); },
    alreadyPremium: () => Promise.resolve(true),
    stripe: { get: () => Promise.resolve(null), post: (p, f) => { paths.push(p); posted.push(f); return Promise.resolve({ url: 'https://billing.stripe.com/x' }); }, del: () => Promise.resolve(null) },
  });
  const res = await handleStripeCheckout(req({ manage: true, customer: 'cus_other' }), deps(posted, over('')));
  assertEquals([res.status, await res.json()], [200, { url: 'https://billing.stripe.com/x' }]);
  await handleStripeCheckout(req({ manage: true }), deps(posted, over('bpc_1')));
  assertEquals(paths, ['billing_portal/sessions', 'billing_portal/sessions']);
  assertEquals(asked, ['user-1', 'user-1']);
  const base = { customer: 'cus_mine', return_url: 'https://claritypledge.com/pricing?period=yearly' };
  assertEquals(posted, [base, { ...base, configuration: 'bpc_1' }]);
});

Deno.test('manage without a login, a customer, a readable plan or an answer from Stripe opens nothing', async () => {
  const posted: Record<string, string>[] = [];
  const M = { manage: true };
  const cus = () => Promise.resolve('cus_mine');
  assertEquals((await handleStripeCheckout(req(M, 'bad'), deps(posted, { existingCustomer: cus }))).status, 401);
  assertEquals((await handleStripeCheckout(req(M), deps(posted))).status, 404);
  assertEquals((await handleStripeCheckout(req(M), deps(posted, { existingCustomer: () => Promise.reject(new Error('x')) }))).status, 500);
  assertEquals(posted.length, 0);
  const down = { get: () => Promise.resolve(null), post: () => Promise.resolve(null), del: () => Promise.resolve(null) };
  assertEquals((await handleStripeCheckout(req(M), deps(posted, { existingCustomer: cus, stripe: down }))).status, 502);
});
