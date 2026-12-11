import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleStripeWebhook, SECRET_OFF, type WebhookDeps } from './handler.ts';
import { signPayload, type PlanRecordArgs, type StripeObject } from '../_shared/stripe.ts';

const SECRET = 'whsec_test';
const NOW = 1_800_000_000;
const PROFILE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

function sub(status: string, periodEnd = NOW + 86400, extra: StripeObject = {}): StripeObject {
  return {
    id: 'sub_1', customer: 'cus_1', status, cancel_at_period_end: false, metadata: { profile_id: PROFILE },
    items: { data: [{ price: { id: 'price_m', recurring: { interval: 'month' } }, current_period_end: periodEnd }] },
    ...extra,
  };
}

const cancelled: string[] = [];

function deps(api: Record<string, StripeObject | null>, applied: PlanRecordArgs[], over: Partial<WebhookDeps> = {}): WebhookDeps {
  return {
    signingSecret: SECRET,
    reconcileSecret: 'rec',
    premiumPrices: new Set(['price_m', 'price_y']),
    stripe: {
      // A customer's open-invoice list is empty unless a test names one, as Stripe answers for a customer owing nothing.
      get: (path) => Promise.resolve(path in api ? api[path] : path.startsWith('invoices?customer=') ? { data: [] } : null),
      post: () => Promise.resolve(null),
      // Cancelling answers the subscription as ended; the call is recorded under its path.
      del: (path) => { cancelled.push(path); const s = api[path]; return Promise.resolve(s ? { ...s, status: 'canceled' } : null); },
    },
    nowSeconds: () => NOW,
    apply: (a) => { applied.push(a); return Promise.resolve('applied'); },
    applyBatch: (rs) => { applied.push(...rs); return Promise.resolve({ applied: rs.length, unmatched: 0, ignored: 0 }); },
    knownSubscriptions: () => Promise.resolve(new Set<string>()),
    ...over,
  };
}

async function signed(event: StripeObject, t = NOW, secret = SECRET): Promise<Request> {
  const body = JSON.stringify(event);
  const sig = await signPayload(secret, t, body);
  return new Request('http://x/', { method: 'POST', body, headers: { 'Stripe-Signature': `t=${t},v1=${sig}` } });
}

Deno.test('an unsigned, wrongly signed or stale request writes nothing', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active') }, applied);
  const ev = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(new Request('http://x/', { method: 'POST', body: JSON.stringify(ev) }), d)).status, 400);
  assertEquals((await handleStripeWebhook(await signed(ev, NOW, 'whsec_other'), d)).status, 400);
  assertEquals((await handleStripeWebhook(await signed(ev, NOW - 301), d)).status, 400);
  assertEquals(applied.length, 0);
});

Deno.test('not configured answers 503 and writes nothing', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({}, applied, { signingSecret: SECRET_OFF });
  const ev = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 503);
  assertEquals(applied.length, 0);
});

Deno.test('checkout completed writes the state re-read from Stripe with the checkout reference', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active') }, applied);
  const ev = { id: 'evt_2', type: 'checkout.session.completed',
    data: { object: { client_reference_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', subscription: 'sub_1', customer: 'cus_1' } } };
  const res = await handleStripeWebhook(await signed(ev), d);
  assertEquals(res.status, 200);
  assertEquals(applied[0].p_ref, PROFILE);
  assertEquals(applied[0].p_status, 'active');
  assertEquals(applied[0].p_interval, 'month');
  assertEquals(applied[0].p_period_end, new Date((NOW + 86400) * 1000).toISOString());
});

Deno.test('an edited Payment Link reference (not the profile our checkout wrote) applies to nobody', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active') }, applied);
  const ev = { id: 'evt_e', type: 'checkout.session.completed',
    data: { object: { client_reference_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', subscription: 'sub_1' } } };
  await handleStripeWebhook(await signed(ev), d);
  assertEquals(applied[0].p_ref, null);
});

Deno.test('a subscription on another product is recorded as ended: it never grants Premium, and a moved one loses it', async () => {
  const applied: PlanRecordArgs[] = [];
  const other = sub('active', NOW + 86400, { items: { data: [{ price: { id: 'price_membership', recurring: { interval: 'month' } } }] } });
  const d = deps({ 'subscriptions/sub_1': other }, applied);
  const ev = { id: 'evt_o', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 200);
  assertEquals(applied[0].p_status, 'canceled');
});

Deno.test('with no Premium prices configured the webhook and reconcile refuse, never ending every subscription', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active') }, applied, { premiumPrices: new Set() });
  const ev = { id: 'evt_n', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 503);
  assertEquals((await handleStripeWebhook(new Request('http://x/', { method: 'POST', headers: { 'x-plan-reconcile': 'rec' } }), d)).status, 503);
  assertEquals(applied.length, 0);
});

Deno.test('a Stripe read that fails while resolving a refund answers 500 so Stripe retries', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'invoices/in_1': null }, applied);
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { amount: 5, amount_refunded: 5, invoice: 'in_1' } } }), d);
  assertEquals(res.status, 500);
  assertEquals(applied.length, 0);
});

Deno.test('a refunded charge with no invoice flags no subscription', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'subscriptions?customer=cus_1&status=all&limit=1': { data: [{ id: 'sub_1' }] } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { amount: 500, amount_refunded: 500, customer: 'cus_1' } } }), d);
  assertEquals(applied.length, 0);
});

Deno.test('an older event replayed after a newer one still writes what Stripe reports now', async () => {
  const applied: PlanRecordArgs[] = [];
  // Stripe now says canceled; the old event payload said active.
  const d = deps({ 'subscriptions/sub_1': sub('canceled') }, applied);
  const old = { id: 'evt_old', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'active' } } };
  await handleStripeWebhook(await signed(old), d);
  assertEquals(applied[0].p_status, 'canceled');
});

Deno.test('a failed payment writes the reported status', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('past_due') }, applied);
  const ev = { id: 'evt_f', type: 'invoice.payment_failed', data: { object: { subscription: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 200);
  assertEquals(applied[0].p_status, 'past_due');
});

Deno.test('D10: a full refund cancels the subscription in Stripe and records it ended; a partial refund changes nothing', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'invoices/in_1': { subscription: 'sub_1' }, 'charges/ch_r': { id: 'ch_r', amount: 2900, amount_refunded: 2900, invoice: 'in_1' } }, applied);
  const partial = { id: 'evt_p', type: 'charge.refunded', data: { object: { amount: 2900, amount_refunded: 500, invoice: 'in_1' } } };
  await handleStripeWebhook(await signed(partial), d);
  assertEquals(applied.length, 0);
  assertEquals(cancelled.length, 0);
  const full = { id: 'evt_r', type: 'charge.refunded', data: { object: { id: 'ch_r', amount: 2900, amount_refunded: 2900 } } };
  await handleStripeWebhook(await signed(full), d);
  assertEquals(cancelled, ['subscriptions/sub_1']);
  assertEquals(applied[0].p_status, 'canceled');
  assertEquals(applied[0].p_flag, null);
});

Deno.test('D10: a dispute cancels the subscription; a retried event on an ended one does not cancel again', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const base = { 'disputes/dp_1': { id: 'dp_1', charge: 'ch_1', status: 'needs_response' }, 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } };
  const ev = { id: 'evt_d', type: 'charge.dispute.created', data: { object: { id: 'dp_1', charge: 'ch_1', status: 'needs_response' } } };
  await handleStripeWebhook(await signed(ev), deps({ ...base, 'subscriptions/sub_1': sub('active') }, applied));
  assertEquals(cancelled, ['subscriptions/sub_1']);
  assertEquals(applied[0].p_status, 'canceled');
  await handleStripeWebhook(await signed(ev), deps({ ...base, 'subscriptions/sub_1': sub('canceled') }, applied));
  assertEquals(cancelled.length, 1);
});

Deno.test('a full refund on another product on the account cancels nothing', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const other = sub('active', NOW + 86400, { items: { data: [{ price: { id: 'price_membership', recurring: { interval: 'month' } } }] } });
  const d = deps({ 'subscriptions/sub_1': other, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { amount: 9, amount_refunded: 9, invoice: 'in_1' } } }), d);
  assertEquals(cancelled.length, 0);
});

Deno.test('an inquiry (warning) dispute cancels nothing', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { charge: 'ch_1', status: 'warning_needs_response' } } }), d);
  assertEquals(cancelled.length, 0);
});

Deno.test('an inquiry that escalates (dispute updated, no longer warning) cancels', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.updated', data: { object: { charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(cancelled, ['subscriptions/sub_1']);
});

Deno.test('a cancel that races Stripe\'s own (DELETE fails, the re-read shows it ended) is done, not 500', async () => {
  const applied: PlanRecordArgs[] = [];
  let reads = 0;
  const d = deps({ 'invoices/in_1': { subscription: 'sub_1' }, 'charges/ch_r': { id: 'ch_r', amount: 5, amount_refunded: 5, invoice: 'in_1' } }, applied);
  d.stripe = { ...d.stripe!, get: (path) => Promise.resolve(path === 'subscriptions/sub_1' ? sub(reads++ === 0 ? 'active' : 'canceled') : path.startsWith('invoices?customer=') ? { data: [] } : (({ 'invoices/in_1': { subscription: 'sub_1' }, 'charges/ch_r': { id: 'ch_r', amount: 5, amount_refunded: 5, invoice: 'in_1' } }) as Record<string, StripeObject>)[path] ?? null), del: () => Promise.reject(new Error('timeout')) };
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { id: 'ch_r', amount: 5, amount_refunded: 5 } } }), d);
  assertEquals(res.status, 200);
  assertEquals(applied[0].p_status, 'canceled');
});

Deno.test('a disputed subscription carrying another product is not cancelled and never grants Premium', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const mixed = sub('active', NOW + 86400, { items: { data: [
    { price: { id: 'price_m', recurring: { interval: 'month' } } },
    { price: { id: 'price_addon', recurring: { interval: 'month' } } },
  ] } });
  const d = deps({ 'subscriptions/sub_1': mixed, 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(res.status, 200);
  assertEquals(cancelled.length, 0);
  assertEquals(applied[0].p_status, 'canceled', 'a mixed subscription is recorded as not Premium');
});

Deno.test('a truncated item list (has_more) is not Premium and is not cancelled', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const long = sub('active', NOW + 86400, { items: { has_more: true, data: [{ price: { id: 'price_m', recurring: { interval: 'month' } } }] } });
  const d = deps({ 'subscriptions/sub_1': long, 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(cancelled.length, 0);
  assertEquals(applied[0].p_status, 'canceled');
});

Deno.test('a won dispute (dispute updated, status won) cancels nothing', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.updated', data: { object: { charge: 'ch_1', status: 'won' } } }), d);
  assertEquals(cancelled.length, 0);
});

Deno.test('a late needs_response delivery after the dispute was won cancels nothing (the dispute is re-read)', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'disputes/dp_9': { id: 'dp_9', charge: 'ch_1', status: 'won' }, 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { id: 'dp_9', charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(cancelled.length, 0);
});

for (const status of ['under_review', 'lost']) {
  Deno.test(`a dispute now ${status} (closed event) cancels`, async () => {
    cancelled.length = 0;
    const applied: PlanRecordArgs[] = [];
    const d = deps({ 'disputes/dp_8': { id: 'dp_8', charge: 'ch_1', status }, 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
    await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.closed', data: { object: { id: 'dp_8', charge: 'ch_1', status: 'warning_closed' } } }), d);
    assertEquals(cancelled, ['subscriptions/sub_1']);
  });
}

Deno.test('a refund event whose charge is no longer fully refunded (refund failed) cancels nothing', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'charges/ch_f': { id: 'ch_f', amount: 2900, amount_refunded: 0, invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' }, 'subscriptions/sub_1': sub('active') }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { id: 'ch_f', amount: 2900, amount_refunded: 2900 } } }), d);
  assertEquals(cancelled.length, 0);
});

Deno.test('a new subscription active while its first invoice is unpaid (bank debit) is recorded incomplete; invoice.paid makes it active', async () => {
  const applied: PlanRecordArgs[] = [];
  const store: Record<string, StripeObject> = { 'subscriptions/sub_1': sub('active', NOW + 86400, { latest_invoice: 'in_1' }), 'invoices/in_1': { id: 'in_1', subscription: 'sub_1', billing_reason: 'subscription_create', status: 'open' } };
  const d = deps(store, applied);
  await handleStripeWebhook(await signed({ id: 'e1', type: 'customer.subscription.created', data: { object: { id: 'sub_1' } } }), d);
  assertEquals(applied[0].p_status, 'incomplete');
  store['invoices/in_1'] = { ...store['invoices/in_1'], status: 'paid' };
  await handleStripeWebhook(await signed({ id: 'e2', type: 'invoice.paid', data: { object: { id: 'in_1', subscription: 'sub_1' } } }), d);
  assertEquals(applied[1].p_status, 'active');
});

Deno.test('a renewal invoice still open does not mark a running subscription incomplete', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active', NOW + 86400, { latest_invoice: 'in_2' }), 'invoices/in_2': { id: 'in_2', billing_reason: 'subscription_cycle', status: 'open' } }, applied);
  await handleStripeWebhook(await signed({ id: 'e', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } }), d);
  assertEquals(applied[0].p_status, 'active');
});

Deno.test('D10 cancel turns collection back on for the customer\'s other open invoices', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'disputes/dp_7': { id: 'dp_7', charge: 'ch_1', status: 'needs_response' }, 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' },
    'invoices?customer=cus_1&status=open&limit=100': { has_more: true, data: [
      { id: 'in_other', auto_advance: true, subscription: 'sub_membership' },
      { id: 'in_own', auto_advance: true, subscription: 'sub_1' },
    ] },
    'invoices?customer=cus_1&status=open&limit=100&starting_after=in_own': { has_more: false, data: [
      { id: 'in_manual', auto_advance: false, subscription: 'sub_x' },
      { id: 'in_page2', auto_advance: true, subscription: 'sub_other2' },
    ] } }, applied);
  const posted: string[] = [];
  d.stripe = { ...d.stripe!, post: (path) => { posted.push(path); return Promise.resolve({ id: 'x' }); } };
  await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { id: 'dp_7', charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(cancelled, ['subscriptions/sub_1']);
  assertEquals(posted, ['invoices/in_own/void', 'invoices/in_other', 'invoices/in_page2'], 'own open invoice voided; others resumed on every page');
});

Deno.test('D10 cancel waits (500, nothing cancelled) when the customer\'s open invoices cannot be listed', async () => {
  cancelled.length = 0;
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'disputes/dp_6': { id: 'dp_6', charge: 'ch_1', status: 'needs_response' }, 'subscriptions/sub_1': sub('active'), 'charges/ch_1': { invoice: 'in_1' }, 'invoices/in_1': { subscription: 'sub_1' } }, applied);
  const base = d.stripe!;
  d.stripe = { ...base, get: (path) => path.startsWith('invoices?customer=') ? Promise.resolve(null) : base.get(path) };
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'charge.dispute.created', data: { object: { id: 'dp_6', charge: 'ch_1', status: 'needs_response' } } }), d);
  assertEquals(res.status, 500);
  assertEquals(cancelled.length, 0);
});

Deno.test('another product\'s subscription with no person in its metadata is ignored, not written', async () => {
  const applied: PlanRecordArgs[] = [];
  const membership = sub('active', NOW + 86400, { metadata: {}, items: { data: [{ price: { id: 'price_membership', recurring: { interval: 'month' } } }] } });
  const d = deps({ 'subscriptions/sub_1': membership }, applied);
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } }), d);
  assertEquals(res.status, 200);
  assertEquals(applied.length, 0);
});

Deno.test('a recorded subscription moved off Premium with no person in its metadata is still applied', async () => {
  const applied: PlanRecordArgs[] = [];
  const moved = sub('active', NOW + 86400, { metadata: {}, items: { data: [{ price: { id: 'price_membership', recurring: { interval: 'month' } } }] } });
  const d = deps({ 'subscriptions/sub_1': moved }, applied, { knownSubscriptions: () => Promise.resolve(new Set(['sub_1'])) });
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } }), d);
  assertEquals(res.status, 200);
  assertEquals(applied.length, 1);
  assertEquals(applied[0].p_status, 'canceled');
});

Deno.test('a refund replay on an already cancelled subscription voids its open invoices again', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'charges/ch_1': { id: 'ch_1', amount: 2900, amount_refunded: 2900, invoice: 'in_1' }, 'invoices/in_1': { id: 'in_1', subscription: 'sub_1' }, 'subscriptions/sub_1': sub('canceled', NOW), 'invoices?customer=cus_1&status=open&limit=100': { has_more: false, data: [{ id: 'in_left', auto_advance: false, subscription: 'sub_1' }] } }, applied);
  const posted: string[] = [];
  d.stripe = { ...d.stripe!, post: (path) => { posted.push(path); return Promise.resolve({ id: 'x' }); } };
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'charge.refunded', data: { object: { id: 'ch_1' } } }), d);
  assertEquals(res.status, 200);
  assertEquals(posted, ['invoices/in_left/void']);
});

Deno.test('a cancel that fails answers 500 so Stripe retries', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active'), 'invoices/in_1': { subscription: 'sub_1' } }, applied, {});
  d.stripe = { ...d.stripe!, del: () => Promise.resolve(null) };
  const full = { id: 'evt_r', type: 'charge.refunded', data: { object: { amount: 5, amount_refunded: 5, invoice: 'in_1' } } };
  assertEquals((await handleStripeWebhook(await signed(full), d)).status, 500);
  assertEquals(applied.length, 0);
});

Deno.test('with only one Premium price configured the webhook refuses, never ending the other price\'s subscribers', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({ 'subscriptions/sub_1': sub('active') }, applied, { premiumPrices: new Set(['price_m']) });
  const ev = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 503);
  assertEquals(applied.length, 0);
});

Deno.test('Stripe unreadable answers 500 so Stripe retries, and writes nothing', async () => {
  const applied: PlanRecordArgs[] = [];
  const d = deps({}, applied);
  const ev = { id: 'evt_x', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
  assertEquals((await handleStripeWebhook(await signed(ev), d)).status, 500);
  assertEquals(applied.length, 0);
});

Deno.test('unhandled event types are acknowledged and ignored', async () => {
  const applied: PlanRecordArgs[] = [];
  const res = await handleStripeWebhook(await signed({ id: 'e', type: 'customer.created', data: { object: {} } }), deps({}, applied));
  assertEquals(res.status, 200);
  assertEquals(applied.length, 0);
});

Deno.test('reconcile needs its secret and repairs only placeable subscriptions', async () => {
  const applied: PlanRecordArgs[] = [];
  const list = { has_more: false, data: [sub('active', NOW, { metadata: {} }), sub('active', NOW, { id: 'sub_2', metadata: {} }), sub('active', NOW, { id: 'sub_3', metadata: { profile_id: PROFILE } })] };
  const d = deps({ 'subscriptions?status=all&limit=100&expand[]=data.latest_invoice': list }, applied, { knownSubscriptions: () => Promise.resolve(new Set(['sub_1'])) });
  assertEquals((await handleStripeWebhook(new Request('http://x/', { method: 'POST', headers: { 'x-plan-reconcile': 'wrong' } }), d)).status, 401);
  assertEquals(applied.length, 0);
  const res = await handleStripeWebhook(new Request('http://x/', { method: 'POST', headers: { 'x-plan-reconcile': 'rec' } }), d);
  assertEquals(res.status, 200);
  assertEquals(applied.map((a) => a.p_subscription), ['sub_1', 'sub_3']);
  assertEquals(applied[1].p_ref, PROFILE);
});
