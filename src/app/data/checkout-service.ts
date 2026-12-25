import { supabase } from '@/lib/supabase';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';

export type CheckoutResult = { kind: 'url'; url: string } | { kind: 'already_premium' } | { kind: 'price_changed' } | { kind: 'failed' };

/** What the page is selling, and at which amount (in cents). For Guided start the period is only the view to come back to, and `then` is the monthly price after it. */
export interface Purchase { plan?: 'guided_start'; period: 'month' | 'year'; amount: number; currency: string; then?: number }

/**
 * P1822 D2: asks the server for the signed-in person's Stripe Checkout URL. `already_premium` when they already pay
 * (no second subscription); `price_changed` when Stripe's price is not the one this page shows (P1894); `failed` on anything else (not signed in, billing not configured, Stripe unavailable).
 * Only an http(s) URL is returned.
 */
export async function createCheckoutUrl(shown: Purchase): Promise<CheckoutResult> {
  try {
    const { data, error } = await supabase.functions.invoke('stripe-checkout', { body: shown });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      if (ctx?.status === 409) return { kind: 'already_premium' };
      if (ctx?.status === 412) return { kind: 'price_changed' };
      return { kind: 'failed' };
    }
    const url = typeof data?.url === 'string' ? safeLinkHref(data.url) : undefined;
    return url ? { kind: 'url', url } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** P1894 D14: the signed-in person's own subscription page at Stripe, or null when the server could not open it. */
export async function createPortalUrl(): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke('stripe-checkout', { body: { manage: true } });
    return !error && typeof data?.url === 'string' ? safeLinkHref(data.url) ?? null : null;
  } catch {
    return null;
  }
}
