// P1894: the page sends what it shows, and Stripe's refusals each reach the buyer as the right message.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { createCheckoutUrl, createPortalUrl } from '@/app/data/checkout-service';

const shown = { period: 'year', amount: 99600, currency: 'usd' } as const;
const refused = (status: number) => ({ data: null, error: { context: new Response('{}', { status }) } });

describe('createCheckoutUrl', () => {
  beforeEach(() => invoke.mockReset());

  it('sends the period, amount and currency on the page, and returns the address', async () => {
    invoke.mockResolvedValue({ data: { url: 'https://checkout.stripe.com/x' }, error: null });
    expect(await createCheckoutUrl(shown)).toEqual({ kind: 'url', url: 'https://checkout.stripe.com/x' });
    expect(invoke).toHaveBeenCalledWith('stripe-checkout', { body: shown });
  });

  it.each([[412, 'price_changed'], [409, 'already_premium'], [502, 'failed'], [503, 'failed']])('%i is %s', async (status, kind) => {
    invoke.mockResolvedValue(refused(status));
    expect(await createCheckoutUrl(shown)).toEqual({ kind });
  });

  it('fails on an unsafe or missing address, and when the call itself throws', async () => {
    for (const data of [{ url: 'javascript:alert(1)' }, {}, null]) {
      invoke.mockResolvedValueOnce({ data, error: null });
      expect(await createCheckoutUrl(shown)).toEqual({ kind: 'failed' });
    }
    invoke.mockRejectedValueOnce(new Error('offline'));
    expect(await createCheckoutUrl(shown)).toEqual({ kind: 'failed' });
  });
});

describe('createPortalUrl (D14)', () => {
  beforeEach(() => invoke.mockReset());

  it('names nobody, and returns only a safe address', async () => {
    invoke.mockResolvedValueOnce({ data: { url: 'https://billing.stripe.com/p/session/x' }, error: null });
    expect(await createPortalUrl()).toBe('https://billing.stripe.com/p/session/x');
    expect(invoke).toHaveBeenCalledWith('stripe-checkout', { body: { manage: true } });
    for (const answer of [refused(404), refused(400), { data: { url: 'javascript:alert(1)' }, error: null }, { data: null, error: null }]) {
      invoke.mockResolvedValueOnce(answer);
      expect(await createPortalUrl()).toBeNull();
    }
    invoke.mockRejectedValueOnce(new Error('offline'));
    expect(await createPortalUrl()).toBeNull();
  });
});
