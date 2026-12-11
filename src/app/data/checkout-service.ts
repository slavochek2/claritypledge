import { supabase } from '@/lib/supabase';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';

export type CheckoutResult = { kind: 'url'; url: string } | { kind: 'already_premium' } | { kind: 'failed' };

/**
 * P1822 D2: asks the server for the signed-in person's Stripe Checkout URL. `already_premium` when they already pay
 * (no second subscription); `failed` on anything else (not signed in, billing not configured, Stripe unavailable).
 * Only an http(s) URL is returned.
 */
export async function createCheckoutUrl(period: 'month' | 'year'): Promise<CheckoutResult> {
  try {
    const { data, error } = await supabase.functions.invoke('stripe-checkout', { body: { period } });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      if (ctx?.status === 409) return { kind: 'already_premium' };
      return { kind: 'failed' };
    }
    const url = typeof data?.url === 'string' ? safeLinkHref(data.url) : undefined;
    return url ? { kind: 'url', url } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}
