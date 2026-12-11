import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { stripeApi } from './stripe.ts';

// P1822: a timeout or network error answers null like an HTTP error, so callers never see a throw.
Deno.test('stripeApi: a throwing fetch answers null on every method', async () => {
  const api = stripeApi('sk_test_x', () => Promise.reject(new DOMException('timed out', 'TimeoutError')));
  assertEquals(await api.get('subscriptions/sub_1'), null);
  assertEquals(await api.del('subscriptions/sub_1'), null);
  assertEquals(await api.post('checkout/sessions', { a: 'b' }), null);
});

Deno.test('stripeApi: an HTTP error answers null; a 200 answers the body', async () => {
  const bad = stripeApi('sk_test_x', () => Promise.resolve(new Response('no', { status: 404 })));
  assertEquals(await bad.get('customers/cus_1'), null);
  const ok = stripeApi('sk_test_x', () => Promise.resolve(new Response('{"id":"sub_1"}', { status: 200 })));
  assertEquals((await ok.get('subscriptions/sub_1'))?.id, 'sub_1');
});
