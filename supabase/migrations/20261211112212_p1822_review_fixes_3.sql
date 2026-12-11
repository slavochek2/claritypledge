-- Migration: P1822 review fixes (round 3)
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261211110340_p1822_review_fixes_2.sql (_plan_apply_subscription, _plan_apply_subscriptions)
--
-- WHAT CHANGES
--   1. _plan_apply_subscription: a 'refunded' flag ends when the same subscription renews (its paid period moves
--      forward). Before, one refunded invoice kept a still-paying subscriber on Free forever. A won dispute still lifts
--      only 'disputed'; a dispute flag is untouched by renewal.
--   2. _plan_apply_subscriptions: each record in its own block; a bad one is counted as 'failed' and skipped instead of
--      failing the whole daily repair.
-- client-safe: same signatures; the batch result gains a 'failed' count.

CREATE OR REPLACE FUNCTION public._plan_apply_subscription(
  p_event_id text, p_ref text, p_customer text, p_subscription text, p_status text, p_price text,
  p_interval text, p_period_end timestamptz, p_cancel_at_period_end boolean, p_flag text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid;
  v_existing public.user_plans;
  v_reason   text;
BEGIN
  IF p_subscription IS NULL OR p_customer IS NULL OR p_status IS NULL THEN
    RETURN 'ignored';
  END IF;
  SELECT * INTO v_existing FROM public.user_plans u WHERE u.stripe_subscription_id = p_subscription;
  IF v_existing.user_id IS NOT NULL THEN
    v_uid := v_existing.user_id;
  ELSE
    IF p_ref IS NULL THEN
      v_reason := 'no reference';
    ELSIF p_ref !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_reason := 'unknown profile';  -- checked on its own: the cast below never sees a non-UUID
    ELSIF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_ref::uuid) THEN
      v_reason := 'unknown profile';
    END IF;
    IF v_reason IS NULL THEN
      v_uid := p_ref::uuid;
      SELECT * INTO v_existing FROM public.user_plans u WHERE u.user_id = v_uid;
      IF v_existing.user_id IS NOT NULL AND public._plan_is_premium(v_uid) THEN
        IF v_existing.stripe_customer_id <> p_customer THEN
          v_reason := 'already paying under another customer';
        ELSIF p_status NOT IN ('active', 'trialing', 'past_due') THEN
          -- Another subscription of the same customer, not live: the live record stays.
          RETURN 'ignored';
        END IF;
      END IF;
    END IF;
    IF v_reason IS NOT NULL THEN
      INSERT INTO public.plan_unmatched (stripe_event_id, client_reference_id, stripe_customer_id, stripe_subscription_id, reason)
      VALUES (p_event_id, left(p_ref, 255), p_customer, p_subscription, v_reason)
      ON CONFLICT (stripe_subscription_id) WHERE resolved_at IS NULL DO NOTHING;
      RETURN 'unmatched';
    END IF;
  END IF;

  INSERT INTO public.user_plans AS u (user_id, status, stripe_customer_id, stripe_subscription_id, price_id,
                                       billing_interval, current_period_end, cancel_at_period_end, flag, last_event_id, updated_at)
  VALUES (v_uid, left(p_status, 40), p_customer, p_subscription, p_price,
          CASE WHEN p_interval IN ('month', 'year') THEN p_interval END, p_period_end,
          COALESCE(p_cancel_at_period_end, false), NULLIF(p_flag, 'clear'), p_event_id, now())
  ON CONFLICT (user_id) DO UPDATE SET
    status = EXCLUDED.status, stripe_customer_id = EXCLUDED.stripe_customer_id,
    stripe_subscription_id = EXCLUDED.stripe_subscription_id, price_id = EXCLUDED.price_id,
    billing_interval = EXCLUDED.billing_interval, current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    -- A flag sticks for this subscription until 'clear' (a dispute won) or a different subscription replaces it.
    flag = CASE WHEN p_flag = 'clear' THEN (CASE WHEN u.flag = 'disputed' THEN NULL ELSE u.flag END)
                -- A renewal (the paid period moved forward on the same subscription) ends a refund's flag: they paid again.
                WHEN u.stripe_subscription_id = EXCLUDED.stripe_subscription_id AND EXCLUDED.flag IS NULL AND u.flag = 'refunded'
                     AND EXCLUDED.current_period_end > u.current_period_end THEN NULL
                WHEN u.stripe_subscription_id = EXCLUDED.stripe_subscription_id THEN COALESCE(EXCLUDED.flag, u.flag)
                ELSE EXCLUDED.flag END,
    last_event_id = EXCLUDED.last_event_id, updated_at = now();
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public._plan_apply_subscriptions(p_records jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r jsonb;
  v text;
  n_applied integer := 0; n_unmatched integer := 0; n_ignored integer := 0; n_failed integer := 0;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_records, '[]'::jsonb)) LOOP
    BEGIN
      v := public._plan_apply_subscription(r->>'p_event_id', r->>'p_ref', r->>'p_customer', r->>'p_subscription',
             r->>'p_status', r->>'p_price', r->>'p_interval', (r->>'p_period_end')::timestamptz,
             (r->>'p_cancel_at_period_end')::boolean, r->>'p_flag');
    EXCEPTION WHEN OTHERS THEN
      -- One bad record is counted and skipped; the rest of the day's repair still lands.
      RAISE WARNING '_plan_apply_subscriptions: record skipped (sqlstate %)', SQLSTATE;
      v := 'failed';
    END;
    IF v = 'applied' THEN n_applied := n_applied + 1;
    ELSIF v = 'unmatched' THEN n_unmatched := n_unmatched + 1;
    ELSIF v = 'failed' THEN n_failed := n_failed + 1;
    ELSE n_ignored := n_ignored + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('applied', n_applied, 'unmatched', n_unmatched, 'ignored', n_ignored, 'failed', n_failed);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_apply_subscriptions(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._plan_apply_subscriptions(jsonb) TO service_role;
