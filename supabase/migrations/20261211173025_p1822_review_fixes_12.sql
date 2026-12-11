-- Migration: P1822 review fixes (round 19)
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261211152949_p1822_review_fixes_11.sql (_plan_apply_subscription)
--
-- WHAT CHANGES
--   1. An open plan_unmatched entry is settled only when its subscription becomes the person's LIVE record. Before,
--      the nightly reconcile could write a cancelled duplicate as the record and close its refund entry although the
--      charge was never refunded.
--   2. New trigger: when a person's plan record is deleted (account erasure cascades to it) while the subscription is
--      still billing, the subscription is added to plan_unmatched ('account erased while subscribed'), so the founder's
--      daily report shows it at once and the founder cancels it in Stripe before the next renewal.
-- client-safe: same signatures and results; the trigger only adds rows to a service-only table.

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
    -- The same per-person lock as the path below, then read again: a delivery for this person's other subscription may
    -- have replaced the record while this one waited, and an old subscription must not write over it.
    PERFORM pg_advisory_xact_lock(hashtextextended('p1822:plan:' || v_uid::text, 0));
    SELECT * INTO v_existing FROM public.user_plans u WHERE u.user_id = v_uid;
    IF v_existing.stripe_subscription_id IS DISTINCT FROM p_subscription THEN
      RETURN 'ignored';
    END IF;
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
      -- One delivery per person at a time: two paid checkouts landing together must not both read the old record and
      -- both pass the duplicate check below.
      PERFORM pg_advisory_xact_lock(hashtextextended('p1822:plan:' || v_uid::text, 0));
      SELECT * INTO v_existing FROM public.user_plans u WHERE u.user_id = v_uid;
      -- Judged on the record's own Stripe status, never _plan_is_premium: the exempt list would refuse an exempt person's
      -- payment, and an incomplete or paused record (not Premium) would be overwritten by another customer silently.
      IF v_existing.user_id IS NOT NULL
         AND v_existing.status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused')
         AND v_existing.stripe_customer_id <> p_customer
         AND p_status NOT IN ('canceled', 'incomplete_expired') THEN
        v_reason := 'already paying under another customer';
      ELSIF v_existing.user_id IS NOT NULL
            AND v_existing.status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused')
            AND v_existing.stripe_subscription_id IS DISTINCT FROM p_subscription
            AND p_status IN ('active', 'trialing', 'past_due') THEN
        -- A second live subscription of the same customer (two checkouts both paid): the founder refunds one by hand.
        v_reason := 'second live subscription for this person';
      ELSIF v_existing.user_id IS NOT NULL
            AND v_existing.status IN ('active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused')
            AND p_status NOT IN ('active', 'trialing', 'past_due') THEN
        -- Another subscription that is not live never replaces one Stripe still bills or is still completing (an
        -- incomplete replacement awaiting authentication must not be overwritten by an old, ended subscription).
        RETURN 'ignored';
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
  -- This subscription is now the person's record: an open unmatched entry for it is settled, so the founder is never
  -- asked to refund a subscription that is being applied normally.
  IF p_status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused') THEN
    UPDATE public.plan_unmatched SET resolved_at = now()
     WHERE stripe_subscription_id = p_subscription AND resolved_at IS NULL;
  END IF;
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public._plan_record_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete') THEN
    INSERT INTO public.plan_unmatched (stripe_customer_id, stripe_subscription_id, reason)
    VALUES (OLD.stripe_customer_id, OLD.stripe_subscription_id, 'account erased while subscribed')
    ON CONFLICT (stripe_subscription_id) WHERE resolved_at IS NULL DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_record_deleted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS plan_record_deleted ON public.user_plans;
CREATE TRIGGER plan_record_deleted AFTER DELETE ON public.user_plans
  FOR EACH ROW EXECUTE FUNCTION public._plan_record_deleted();
