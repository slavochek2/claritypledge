-- Migration: P1822 review fixes (round 2)
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261211105113_p1822_review_fixes.sql (_plan_apply_subscription, _plan_pass_grace, _plan_grace_over)
-- -- new function: _plan_call_present (no earlier definition).
-- -- new function: _plan_apply_subscriptions (no earlier definition).
--
-- WHAT CHANGES (each from a verified freshness-round finding)
--   1. _plan_call_present: one definition of "in the call now" for grace decisions: connected per the sweep, or a pass
--      in the last 5 minutes that no later departure cancels. Before, a second person holding a pass but not yet
--      connected was invisible after 90 seconds, so a third could join with no grace at all.
--   2. _plan_pass_grace: a person whose grace exists but who finds a free seat (someone left) is let back in and the
--      grace is lifted; before, an expired grace refused them for the rest of the call.
--   3. _plan_apply_subscription: a won dispute lifts only a 'disputed' flag, never 'refunded'; the UUID check runs on its
--      own so the cast cannot raise; unmatched rows are unique per open subscription (index below), race-free.
--   4. _plan_apply_subscriptions(jsonb): the daily reconcile's one batch write (metered-services rule 1).
-- client-safe: same signatures and return shapes; two new service-role functions.

CREATE UNIQUE INDEX IF NOT EXISTS plan_unmatched_open_sub
  ON public.plan_unmatched (stripe_subscription_id) WHERE resolved_at IS NULL;

CREATE OR REPLACE FUNCTION public._plan_call_present(p_call uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.user_id FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL
  UNION
  SELECT pa.user_id FROM public.chat_call_passes pa
   WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '5 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_seen g
                      WHERE g.call_id = p_call AND g.user_id = pa.user_id AND g.gone_at >= pa.issued_at);
$$;
REVOKE ALL ON FUNCTION public._plan_call_present(uuid) FROM PUBLIC, anon, authenticated;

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
  n_applied integer := 0; n_unmatched integer := 0; n_ignored integer := 0;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_records, '[]'::jsonb)) LOOP
    v := public._plan_apply_subscription(r->>'p_event_id', r->>'p_ref', r->>'p_customer', r->>'p_subscription',
           r->>'p_status', r->>'p_price', r->>'p_interval', (r->>'p_period_end')::timestamptz,
           (r->>'p_cancel_at_period_end')::boolean, r->>'p_flag');
    IF v = 'applied' THEN n_applied := n_applied + 1;
    ELSIF v = 'unmatched' THEN n_unmatched := n_unmatched + 1;
    ELSE n_ignored := n_ignored + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('applied', n_applied, 'unmatched', n_unmatched, 'ignored', n_ignored);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_apply_subscriptions(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._plan_apply_subscriptions(jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public._plan_pass_grace(p_call uuid, p_host uuid, p_uid uuid, p_others integer)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_started timestamptz;
  v_grace   integer;
  v_free    integer;
  v_here    integer;
BEGIN
  -- p_others is kept for the signature; the count below is the one grace decisions use.
  IF p_call IS NULL OR p_uid = p_host OR NOT public._plan_limited(p_host) THEN
    RETURN NULL;
  END IF;
  SELECT l.grace_minutes, l.free_people_per_call INTO v_grace, v_free FROM public._plan_limits() l;
  SELECT count(*) INTO v_here FROM public._plan_call_present(p_call) x WHERE x.user_id <> p_uid;
  SELECT g.started_at INTO v_started FROM public.plan_call_grace g WHERE g.call_id = p_call AND g.user_id = p_uid;
  IF v_started IS NOT NULL THEN
    IF v_here < v_free THEN
      -- A seat is free now (someone left): they are an ordinary member again.
      DELETE FROM public.plan_call_grace g WHERE g.call_id = p_call AND g.user_id = p_uid;
      RETURN NULL;
    END IF;
  ELSE
    -- Already in the call: a re-issued pass, never a grace. Only a newcomer to a full Free call gets one.
    IF EXISTS (SELECT 1 FROM public._plan_call_present(p_call) x WHERE x.user_id = p_uid) OR v_here < v_free THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.plan_call_grace (call_id, user_id) VALUES (p_call, p_uid)
    ON CONFLICT (call_id, user_id) DO NOTHING;
    SELECT g.started_at INTO v_started FROM public.plan_call_grace g WHERE g.call_id = p_call AND g.user_id = p_uid;
  END IF;
  IF v_started + make_interval(mins => v_grace) <= now() THEN
    RAISE EXCEPTION 'calls: upgrade needed' USING ERRCODE = 'CC030';
  END IF;
  RETURN v_started + make_interval(mins => v_grace);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_pass_grace(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_grace_over(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.plan_call_grace g
                  WHERE g.call_id = p_call AND g.user_id = p_uid
                    AND g.started_at + make_interval(mins => (SELECT l.grace_minutes FROM public._plan_limits() l)) <= now())
     AND public._plan_limited(public._plan_call_host(p_call))
     AND (SELECT count(*) FROM public._plan_call_present(p_call) x WHERE x.user_id <> p_uid)
         >= (SELECT l.free_people_per_call FROM public._plan_limits() l);
$$;
REVOKE ALL ON FUNCTION public._plan_grace_over(uuid, uuid) FROM PUBLIC, anon, authenticated;
