/**
 * P1822: Stripe → the per-person plan record. Logic in handler.ts.
 *
 * Secrets (each has an explicit "off" default, so the function answers 503 rather than guessing on a project where
 * billing is not set up): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (the endpoint's signing secret),
 * PLAN_RECONCILE_SECRET (the daily reconcile's header). Deployed with JWT verification off: Stripe sends no JWT; the
 * signature is the authentication.
 */

import { createClient } from '@supabase/supabase-js';
import { stripeApi } from '../_shared/stripe.ts';
import { handleStripeWebhook, SECRET_OFF } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? SECRET_OFF;
const STRIPE_WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? SECRET_OFF;
const PLAN_RECONCILE_SECRET = Deno.env.get('PLAN_RECONCILE_SECRET') ?? SECRET_OFF;

const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

Deno.serve((req) =>
  handleStripeWebhook(req, {
    signingSecret: STRIPE_WEBHOOK_SECRET,
    reconcileSecret: PLAN_RECONCILE_SECRET,
    stripe: STRIPE_SECRET_KEY === SECRET_OFF ? null : stripeApi(STRIPE_SECRET_KEY),
    premiumPrices: new Set([Deno.env.get('STRIPE_PRICE_MONTHLY') ?? '', Deno.env.get('STRIPE_PRICE_YEARLY') ?? ''].filter(Boolean)),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    apply: async (args) => {
      const { data, error } = await service.rpc('_plan_apply_subscription', args);
      if (error) {
        console.error('stripe-webhook: apply failed', { code: error.code });
        return null;
      }
      return String(data);
    },
    applyBatch: async (records) => {
      const { data, error } = await service.rpc('_plan_apply_subscriptions', { p_records: records });
      if (error) {
        console.error('stripe-webhook: batch apply failed', { code: error.code });
        return null;
      }
      return data as { applied: number; unmatched: number; ignored: number; failed: number };
    },
    knownSubscriptions: async () => {
      // Paged: PostgREST caps an unpaged select at 1000 rows.
      const ids = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await service.from('user_plans').select('stripe_subscription_id').order('user_id').range(from, from + 999);
        if (error) return null;
        for (const r of (data ?? []) as { stripe_subscription_id: string }[]) ids.add(r.stripe_subscription_id);
        if (!data || data.length < 1000) return ids;
      }
    },
  })
);
