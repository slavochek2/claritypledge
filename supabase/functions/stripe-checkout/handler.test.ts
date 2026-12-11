import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleStripeCheckout, type CheckoutDeps } from './handler.ts';

function deps(posted: Record<string, string>[], over: Partial<CheckoutDeps> = {}): CheckoutDeps {
  return {
    stripe: { get: () => Promise.resolve(null), post: (_p, f) => { posted.push(f); return Promise.resolve({ url: 'https://checkout.stripe.com/x' }); }, del: () => Promise.resolve(null) },
    priceMonthly: 'price_m',
    priceYearly: 'price_y',
    origin: 'https://claritypledge.com',
    cors: {},
    getUser: (t) => Promise.resolve(t === 'good' ? { id: 'user-1', email: 'a@example.com' } : null),
    existingCustomer: () => Promise.resolve(null),
    alreadyPremium: () => Promise.resolve(false),
    ...over,
  };
}

const req = (body: unknown, token: string | null = 'good') =>
  new Request('http://x/', { method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });

Deno.test('the buyer comes from the login, never from the request body', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req({ period: 'year', client_reference_id: 'someone-else' }), deps(posted));
  assertEquals(res.status, 200);
  assertEquals(posted[0].client_reference_id, 'user-1');
  assertEquals(posted[0]['subscription_data[metadata][profile_id]'], 'user-1');
  assertEquals(posted[0]['line_items[0][price]'], 'price_y');
  assertEquals(posted[0].allow_promotion_codes, 'true');
  assertEquals(posted[0].customer_email, 'a@example.com');
});

Deno.test('no login, a bad period, or no configuration creates no session', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req({ period: 'month' }, null), deps(posted))).status, 401);
  assertEquals((await handleStripeCheckout(req({ period: 'month' }, 'bad'), deps(posted))).status, 401);
  assertEquals((await handleStripeCheckout(req({ period: 'week' }), deps(posted))).status, 400);
  assertEquals((await handleStripeCheckout(req({ period: 'month' }), deps(posted, { stripe: null }))).status, 503);
  assertEquals(posted.length, 0);
});

Deno.test('someone already on Premium gets no second checkout', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req({ period: 'month' }), deps(posted, { alreadyPremium: () => Promise.resolve(true) }));
  assertEquals(res.status, 409);
  assertEquals(posted.length, 0);
});

Deno.test('a plan read that fails refuses the checkout (never a possible double bill)', async () => {
  const posted: Record<string, string>[] = [];
  const res = await handleStripeCheckout(req({ period: 'month' }), deps(posted, { alreadyPremium: () => Promise.reject(new Error('x')) }));
  assertEquals(res.status, 500);
  assertEquals(posted.length, 0);
});

Deno.test('the session carries Stripe Tax and the VAT ID field; the same price in both settings is refused', async () => {
  const posted: Record<string, string>[] = [];
  assertEquals((await handleStripeCheckout(req({ period: 'month' }), deps(posted))).status, 200);
  assertEquals(posted[0]['automatic_tax[enabled]'], 'true');
  assertEquals(posted[0]['tax_id_collection[enabled]'], 'true');
  const same = await handleStripeCheckout(req({ period: 'month' }), deps(posted, { priceYearly: 'price_m' , priceMonthly: 'price_m' }));
  assertEquals(same.status, 503);
});

Deno.test('a saved customer Stripe no longer has: one fresh session by email', async () => {
  const posted: Record<string, string>[] = [];
  const d = deps(posted, { existingCustomer: () => Promise.resolve('cus_gone') });
  d.stripe = { get: () => Promise.resolve(null), del: () => Promise.resolve(null), post: (_p, f) => { posted.push(f); return Promise.resolve(f.customer ? null : { url: 'https://checkout.stripe.com/y' }); } };
  assertEquals((await handleStripeCheckout(req({ period: 'month' }), d)).status, 200);
  assertEquals(posted.length, 2);
  assertEquals(posted[0]['customer_update[address]'], 'auto');
  assertEquals(posted[1].customer, undefined);
});

Deno.test('an existing customer is reused instead of a new email', async () => {
  const posted: Record<string, string>[] = [];
  await handleStripeCheckout(req({ period: 'month' }), deps(posted, { existingCustomer: () => Promise.resolve('cus_9') }));
  assertEquals(posted[0].customer, 'cus_9');
  assertEquals(posted[0].customer_email, undefined);
  assertEquals(posted[0]['line_items[0][price]'], 'price_m');
});
