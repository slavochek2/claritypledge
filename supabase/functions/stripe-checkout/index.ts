/**
 * P1822 D2: creates the signed-in person's Stripe Checkout Session. Logic in handler.ts.
 * Secrets: STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY, STRIPE_PRICE_GUIDED_START (price ids, not secret but per environment);
 * optional STRIPE_PORTAL_CONFIGURATION (bpc_..., else the account's default customer portal).
 */

import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders, resolveExactOrigin } from '../_shared/cors.ts';
import { denyHeldAccount } from '../_shared/guest.ts';
import { stripeApi } from '../_shared/stripe.ts';
import { handleStripeCheckout } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const KEY_OFF = 'not-configured';
const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? KEY_OFF;
const STRIPE_PRICE_MONTHLY = Deno.env.get('STRIPE_PRICE_MONTHLY') ?? '';
const STRIPE_PRICE_YEARLY = Deno.env.get('STRIPE_PRICE_YEARLY') ?? '';
const STRIPE_PORTAL_CONFIGURATION = Deno.env.get('STRIPE_PORTAL_CONFIGURATION') ?? '';
const STRIPE_PRICE_GUIDED_START = Deno.env.get('STRIPE_PRICE_GUIDED_START') ?? '';

const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// P1809: a held account (guest) cannot buy; refused before any Stripe call.
Deno.serve(async (req) =>
  (await denyHeldAccount(req, buildCorsHeaders(req), async (token) => (await anon.auth.getUser(token)).data.user)) ??
  handleStripeCheckout(req, {
    stripe: STRIPE_SECRET_KEY === KEY_OFF ? null : stripeApi(STRIPE_SECRET_KEY),
    priceMonthly: STRIPE_PRICE_MONTHLY,
    priceYearly: STRIPE_PRICE_YEARLY,
    priceGuidedStart: STRIPE_PRICE_GUIDED_START,
    portalConfiguration: STRIPE_PORTAL_CONFIGURATION,
    // The return addresses: an exact address of ours only, never one accepted by name pattern (CORS stays wider).
    origin: resolveExactOrigin(req),
    now: () => new Date(),
    cors: buildCorsHeaders(req),
    getUser: async (token) => {
      const { data, error } = await anon.auth.getUser(token);
      if (error || !data.user) return null;
      return { id: data.user.id, email: data.user.email ?? null };
    },
    alreadyPremium: async (userId) => {
      const { data, error } = await service.from('user_plans').select('status, flag, current_period_end').eq('user_id', userId).maybeSingle();
      // Unknown is not "not Premium": a failed read refuses the checkout (the handler answers 500), never risks a double bill.
      if (error) throw new Error('plan read failed');
      if (!data) return false;
      // Any subscription Stripe still bills or retries blocks a second one, whatever the cached period end says
      // (a failed renewal leaves the period end behind while Stripe retries the invoice).
      // An incomplete one (first payment failed or abandoned) does not block: the buyer retries, and if both end up paid
      // the second goes to plan_unmatched for a refund (spec, Known limitations).
      return ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(data.status);
    },
    existingCustomer: async (userId) => {
      const { data, error } = await service.from('user_plans').select('stripe_customer_id').eq('user_id', userId).maybeSingle();
      if (error) throw new Error('customer read failed'); // never a second Stripe customer on a failed read
      return data?.stripe_customer_id ?? null;
    },
  })
);
