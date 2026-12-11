-- Migration: P1822 — a per-person plan record kept by Stripe, monthly usage, and the plan limits behind upgrade prompts
-- Created: 2026-12-11
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md (founder decisions D0, D2, D5, D6, D9)
--
-- diffed against: 20261209160914_p1787_call_limits.sql (chat_call_issue_pass),
--   20261210094729_p1793_one_on_one_alone_five_minutes.sql (chat_call_sweep_call),
--   20261210125134_p1827_call_size_30.sql (_chat_call_limits, read only),
--   20261125110523_p1722_mirror_reply_rule_order.sql (mirror_request_reply).
--   The three replaced functions are their newest bodies with only the P1822-marked lines added.
--
-- WHAT CHANGES
--   1. user_plans: one row per paying person (D0). Readable by its owner; written only by service_role through
--      _plan_apply_subscription (the Stripe webhook and the daily reconcile).
--   2. plan_unmatched: checkouts the webhook could not apply (unknown profile, profile already paying under another
--      Stripe customer). Reported, never applied.
--   3. plan_settings: the emergency switch, default ON (D5). plan_exempt: the explicit exempt list (D9).
--   4. plan_usage: transcription seconds per person per UTC month (Mirror replies are counted from mirror_jobs).
--   5. plan_call_grace: the third person's 5 minutes in a Free host's call, one row per (call, person), so leaving and
--      rejoining does not restart them.
--   6. Limits (_plan_limits): first numbers are double P1794's cards (founder 2026-12-11, "generous numbers until
--      P1823 costs land"); the Premium call length stays at the platform's 180 minutes (P1787 is a non-goal here).
--   7. chat_call_issue_pass / chat_call_sweep_call: Free host's call length, the third-person grace, its removal.
--      mirror_request_reply: a Free/Premium monthly reply limit answers 'plan_limit' instead of starting a job.
--   8. Client RPCs: my_plan() and chat_call_plan_state(conversation).
--
-- client-safe: additive. A deployed client that knows none of this keeps working; it simply shows no prompt
--   (a refused pass already surfaces as a refusal, a 'plan_limit' Mirror state as no reply).

-- ── 1. Plan record ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.user_plans (
  user_id                uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan                   text NOT NULL DEFAULT 'premium' CHECK (plan IN ('premium')),
  status                 text NOT NULL CHECK (char_length(status) <= 40),
  stripe_customer_id     text NOT NULL CHECK (char_length(stripe_customer_id) <= 255),
  stripe_subscription_id text NOT NULL UNIQUE CHECK (char_length(stripe_subscription_id) <= 255),
  price_id               text CHECK (price_id IS NULL OR char_length(price_id) <= 255),
  billing_interval       text CHECK (billing_interval IS NULL OR billing_interval IN ('month', 'year')),
  current_period_end     timestamptz,
  cancel_at_period_end   boolean NOT NULL DEFAULT false,
  flag                   text CHECK (flag IS NULL OR flag IN ('refunded', 'disputed')),
  last_event_id          text CHECK (last_event_id IS NULL OR char_length(last_event_id) <= 255),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_plans TO authenticated;
DROP POLICY IF EXISTS user_plans_owner_read ON public.user_plans;
CREATE POLICY user_plans_owner_read ON public.user_plans FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
COMMENT ON TABLE public.user_plans IS
  'P1822 D0: the per-person Premium record. Written only by _plan_apply_subscription (service_role), always to the '
  'state Stripe reports at the time of writing, never to an event''s old payload.';

CREATE TABLE IF NOT EXISTS public.plan_unmatched (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id        text CHECK (stripe_event_id IS NULL OR char_length(stripe_event_id) <= 255),
  client_reference_id    text CHECK (client_reference_id IS NULL OR char_length(client_reference_id) <= 255),
  stripe_customer_id     text CHECK (stripe_customer_id IS NULL OR char_length(stripe_customer_id) <= 255),
  stripe_subscription_id text CHECK (stripe_subscription_id IS NULL OR char_length(stripe_subscription_id) <= 255),
  reason                 text NOT NULL CHECK (char_length(reason) <= 80),
  created_at             timestamptz NOT NULL DEFAULT now(),
  resolved_at            timestamptz
);
ALTER TABLE public.plan_unmatched ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_unmatched FROM PUBLIC, anon, authenticated;

-- ── 2. Switch and exempt list ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.plan_settings (
  id      boolean PRIMARY KEY DEFAULT true CHECK (id),
  enforce boolean NOT NULL DEFAULT true
);
INSERT INTO public.plan_settings (id, enforce) VALUES (true, true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.plan_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_settings FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.plan_settings IS
  'P1822 D5: emergency off for every plan limit. Default ON: limits apply from ship. '
  'UPDATE public.plan_settings SET enforce = false; turns every limit off at once.';

CREATE TABLE IF NOT EXISTS public.plan_exempt (
  user_id  uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.plan_exempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_exempt FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.plan_exempt IS
  'P1822 D9: the only exception to plan limits (no organizer exemption). Rows are added by hand on each '
  'environment; no person is named in this public file.';

-- ── 3. Usage and grace ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.plan_usage (
  user_id               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  month                 date NOT NULL,
  transcription_seconds integer NOT NULL DEFAULT 0 CHECK (transcription_seconds >= 0),
  PRIMARY KEY (user_id, month)
);
ALTER TABLE public.plan_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_usage FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.plan_call_grace (
  call_id    uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id)
);
ALTER TABLE public.plan_call_grace ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_call_grace FROM PUBLIC, anon, authenticated;

-- ── 4. Rules ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._plan_limits()
RETURNS TABLE (
  free_call_minutes          integer,
  free_people_per_call       integer,
  grace_minutes              integer,
  free_transcription_minutes integer,
  premium_transcription_minutes integer,
  free_mirror_replies        integer,
  premium_mirror_replies     integer
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  -- Double P1794's cards (45 min, 2 h, 20 h, 50, 500) until P1823's measured costs set the final numbers.
  SELECT 90, 2, 5, 240, 2400, 100, 1000;
$$;
REVOKE ALL ON FUNCTION public._plan_limits() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_enforced()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.enforce FROM public.plan_settings s WHERE s.id), true);
$$;
REVOKE ALL ON FUNCTION public._plan_enforced() FROM PUBLIC, anon, authenticated;

-- Premium = exempt, or a subscription Stripe reports as active, trialing or past_due (Stripe is still retrying the
-- card) whose paid period has not run out. A refund or a dispute flags the record and ends Premium at once.
CREATE OR REPLACE FUNCTION public._plan_is_premium(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_uid IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = p_uid)
    OR EXISTS (SELECT 1 FROM public.user_plans u
                WHERE u.user_id = p_uid
                  AND u.status IN ('active', 'trialing', 'past_due')
                  AND u.flag IS NULL
                  AND (u.current_period_end IS NULL OR u.current_period_end > now()))
  );
$$;
REVOKE ALL ON FUNCTION public._plan_is_premium(uuid) FROM PUBLIC, anon, authenticated;

-- Free and limited: the one question every limit asks. False while the emergency switch is off.
CREATE OR REPLACE FUNCTION public._plan_limited(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public._plan_enforced() AND NOT public._plan_is_premium(p_uid);
$$;
REVOKE ALL ON FUNCTION public._plan_limited(uuid) FROM PUBLIC, anon, authenticated;

-- The host of a call: an online_cp event meeting's host, otherwise the person who started the call.
CREATE OR REPLACE FUNCTION public._plan_call_host(p_call uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT e.host_id FROM public.chat_calls c
       JOIN public.chat_conversations cv ON cv.id = c.conversation_id AND cv.kind = 'event'
       JOIN public.events e ON e.id = cv.event_id AND e.meeting_mode = 'online_cp'
      WHERE c.id = p_call),
    (SELECT c.started_by FROM public.chat_calls c WHERE c.id = p_call));
$$;
REVOKE ALL ON FUNCTION public._plan_call_host(uuid) FROM PUBLIC, anon, authenticated;

-- The latest end a host's plan allows for a call started at p_started: infinity unless the host is limited.
CREATE OR REPLACE FUNCTION public._plan_call_end_cap(p_host uuid, p_started timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN public._plan_limited(p_host)
              THEN p_started + make_interval(mins => (SELECT l.free_call_minutes FROM public._plan_limits() l))
              ELSE 'infinity'::timestamptz END;
$$;
REVOKE ALL ON FUNCTION public._plan_call_end_cap(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- The third-person grace, decided at pass time. Returns the end of the caller's grace (NULL when none applies);
-- raises CC020 once it has run out. p_others = people in the call other than the caller.
CREATE OR REPLACE FUNCTION public._plan_pass_grace(p_call uuid, p_host uuid, p_uid uuid, p_others integer)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_started timestamptz;
  v_grace   integer;
BEGIN
  IF p_call IS NULL OR p_uid = p_host OR NOT public._plan_limited(p_host) THEN
    RETURN NULL;
  END IF;
  SELECT g.started_at INTO v_started FROM public.plan_call_grace g WHERE g.call_id = p_call AND g.user_id = p_uid;
  SELECT l.grace_minutes INTO v_grace FROM public._plan_limits() l;
  IF v_started IS NULL THEN
    -- Not over the Free size: no grace. The host counts among the others when present.
    IF p_others < (SELECT l.free_people_per_call FROM public._plan_limits() l) THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.plan_call_grace (call_id, user_id) VALUES (p_call, p_uid)
    ON CONFLICT (call_id, user_id) DO NOTHING;
    SELECT g.started_at INTO v_started FROM public.plan_call_grace g WHERE g.call_id = p_call AND g.user_id = p_uid;
  END IF;
  IF v_started + make_interval(mins => v_grace) <= now() THEN
    RAISE EXCEPTION 'calls: upgrade needed' USING ERRCODE = 'CC020';
  END IF;
  RETURN v_started + make_interval(mins => v_grace);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_pass_grace(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

-- The sweep's side: has this person's grace in this call run out while the host is still limited?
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
     AND public._plan_limited(public._plan_call_host(p_call));
$$;
REVOKE ALL ON FUNCTION public._plan_grace_over(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_month_start()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
$$;
REVOKE ALL ON FUNCTION public._plan_month_start() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_mirror_used(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)::integer FROM public.mirror_jobs j
   WHERE j.owner_id = p_uid AND j.kind IN ('reply', 'ask')
     AND j.state NOT IN ('failed', 'capped', 'cancelled')
     AND j.created_at >= public._plan_month_start();
$$;
REVOKE ALL ON FUNCTION public._plan_mirror_used(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_mirror_allowed(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT public._plan_enforced()
      OR EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = p_uid)
      OR public._plan_mirror_used(p_uid) < (SELECT CASE WHEN public._plan_is_premium(p_uid)
                                                          THEN l.premium_mirror_replies ELSE l.free_mirror_replies END
                                              FROM public._plan_limits() l);
$$;
REVOKE ALL ON FUNCTION public._plan_mirror_allowed(uuid) FROM PUBLIC, anon, authenticated;

-- Who pays for a transcription room's microphones: the host of the call running in its chat, else the meeting's
-- event host, else the room's first member (whoever opened it).
CREATE OR REPLACE FUNCTION public._plan_transcribe_payer(p_room uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT public._plan_call_host(c.id) FROM public.transcribe_rooms r
       JOIN public.chat_calls c ON c.conversation_id = r.conversation_id AND c.ended_at IS NULL
      WHERE r.id = p_room LIMIT 1),
    (SELECT e.host_id FROM public.transcribe_rooms r JOIN public.events e ON e.id = r.event_id WHERE r.id = p_room),
    (SELECT m.profile_id FROM public.transcribe_room_members m WHERE m.room_id = p_room ORDER BY m.joined_at, m.id LIMIT 1));
$$;
REVOKE ALL ON FUNCTION public._plan_transcribe_payer(uuid) FROM PUBLIC, anon, authenticated;

-- One slice of one microphone, charged to the payer before the transcriber is called (service_role, transcribe-slice).
-- Counted per microphone: two members speaking for a minute is two minutes of the payer's allowance.
CREATE OR REPLACE FUNCTION public.plan_transcribe_charge(p_room uuid, p_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payer uuid := public._plan_transcribe_payer(p_room);
  v_month date := (public._plan_month_start() AT TIME ZONE 'UTC')::date;
  v_used  integer;
  v_cap   integer;
BEGIN
  IF v_payer IS NULL OR p_seconds IS NULL OR p_seconds < 0 OR p_seconds > 60 THEN
    RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
  END IF;
  SELECT CASE WHEN public._plan_is_premium(v_payer) THEN l.premium_transcription_minutes
              ELSE l.free_transcription_minutes END * 60
    INTO v_cap FROM public._plan_limits() l;
  SELECT u.transcription_seconds INTO v_used FROM public.plan_usage u WHERE u.user_id = v_payer AND u.month = v_month;
  IF public._plan_enforced() AND NOT EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = v_payer)
     AND COALESCE(v_used, 0) >= v_cap THEN
    RETURN jsonb_build_object('allowed', false, 'payer', v_payer);
  END IF;
  INSERT INTO public.plan_usage AS u (user_id, month, transcription_seconds) VALUES (v_payer, v_month, p_seconds)
  ON CONFLICT (user_id, month) DO UPDATE SET transcription_seconds = u.transcription_seconds + EXCLUDED.transcription_seconds;
  RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
END;
$$;
REVOKE ALL ON FUNCTION public.plan_transcribe_charge(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plan_transcribe_charge(uuid, integer) TO service_role;

-- ── 5. Writing the record (webhook and reconcile) ───────────────────────────
-- p_ref = the profile id the checkout named (NULL for a subscription-only event: the record is found by subscription
-- id). The caller passes the subscription AS STRIPE REPORTS IT NOW (re-read from the API), so a repeated or late
-- event cannot roll the record back. Returns 'applied', 'unmatched' or 'ignored'.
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
BEGIN
  IF p_subscription IS NULL OR p_customer IS NULL OR p_status IS NULL THEN
    RETURN 'ignored';
  END IF;
  SELECT * INTO v_existing FROM public.user_plans u WHERE u.stripe_subscription_id = p_subscription;
  IF v_existing.user_id IS NOT NULL THEN
    v_uid := v_existing.user_id;
  ELSE
    IF p_ref IS NULL OR p_ref !~ '^[0-9a-fA-F-]{36}$'
       OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_ref::uuid) THEN
      INSERT INTO public.plan_unmatched (stripe_event_id, client_reference_id, stripe_customer_id, stripe_subscription_id, reason)
      VALUES (p_event_id, left(p_ref, 255), p_customer, p_subscription, CASE WHEN p_ref IS NULL THEN 'no reference' ELSE 'unknown profile' END);
      RETURN 'unmatched';
    END IF;
    v_uid := p_ref::uuid;
    SELECT * INTO v_existing FROM public.user_plans u WHERE u.user_id = v_uid;
    IF v_existing.user_id IS NOT NULL AND v_existing.stripe_customer_id <> p_customer
       AND public._plan_is_premium(v_uid) THEN
      INSERT INTO public.plan_unmatched (stripe_event_id, client_reference_id, stripe_customer_id, stripe_subscription_id, reason)
      VALUES (p_event_id, p_ref, p_customer, p_subscription, 'already paying under another customer');
      RETURN 'unmatched';
    END IF;
  END IF;

  INSERT INTO public.user_plans AS u (user_id, status, stripe_customer_id, stripe_subscription_id, price_id,
                                       billing_interval, current_period_end, cancel_at_period_end, flag, last_event_id, updated_at)
  VALUES (v_uid, left(p_status, 40), p_customer, p_subscription, p_price,
          CASE WHEN p_interval IN ('month', 'year') THEN p_interval END, p_period_end,
          COALESCE(p_cancel_at_period_end, false), p_flag, p_event_id, now())
  ON CONFLICT (user_id) DO UPDATE SET
    status = EXCLUDED.status, stripe_customer_id = EXCLUDED.stripe_customer_id,
    stripe_subscription_id = EXCLUDED.stripe_subscription_id, price_id = EXCLUDED.price_id,
    billing_interval = EXCLUDED.billing_interval, current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    -- A flag sticks for this subscription until a different subscription replaces the record.
    flag = CASE WHEN u.stripe_subscription_id = EXCLUDED.stripe_subscription_id THEN COALESCE(EXCLUDED.flag, u.flag)
                ELSE EXCLUDED.flag END,
    last_event_id = EXCLUDED.last_event_id, updated_at = now();
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._plan_apply_subscription(text, text, text, text, text, text, text, timestamptz, boolean, text)
  TO service_role;

-- ── 6. Client reads ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.my_plan()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  l     record;
  v_prem boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'plan: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM public._plan_limits();
  v_prem := public._plan_is_premium(v_uid);
  RETURN jsonb_build_object(
    'plan', CASE WHEN v_prem THEN 'premium' ELSE 'free' END,
    'enforced', public._plan_enforced(),
    'mirror_used', public._plan_mirror_used(v_uid),
    'mirror_limit', CASE WHEN v_prem THEN l.premium_mirror_replies ELSE l.free_mirror_replies END,
    'transcription_minutes_used', COALESCE((SELECT u.transcription_seconds FROM public.plan_usage u
                                            WHERE u.user_id = v_uid
                                              AND u.month = (public._plan_month_start() AT TIME ZONE 'UTC')::date), 0) / 60,
    'transcription_minutes_limit', CASE WHEN v_prem THEN l.premium_transcription_minutes ELSE l.free_transcription_minutes END,
    'call_minutes_limit', CASE WHEN v_prem THEN NULL ELSE l.free_call_minutes END,
    'people_per_call_limit', CASE WHEN v_prem THEN NULL ELSE l.free_people_per_call END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.my_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_plan() TO authenticated;

-- For someone in the running call of this chat: is the host limited, and whose grace is counting down?
-- Anyone else, or no running call, gets an empty answer (nothing is learned about other chats).
CREATE OR REPLACE FUNCTION public.chat_call_plan_state(p_conversation uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := (SELECT auth.uid());
  v_call record;
  v_host uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;
  SELECT c.id, c.ends_at INTO v_call FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
     AND EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = c.id AND pa.user_id = v_uid);
  IF v_call.id IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;
  v_host := public._plan_call_host(v_call.id);
  RETURN jsonb_build_object(
    'is_host', v_host = v_uid,
    'host_limited', public._plan_limited(v_host),
    'ends_at', v_call.ends_at,
    'grace', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', g.user_id,
               'name', COALESCE(NULLIF(btrim(p.name), ''), 'Someone'),
               'until', g.started_at + make_interval(mins => (SELECT l.grace_minutes FROM public._plan_limits() l)))
             ORDER BY g.started_at)
        FROM public.plan_call_grace g JOIN public.profiles p ON p.id = g.user_id
       WHERE g.call_id = v_call.id AND public._plan_limited(v_host)), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_plan_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_plan_state(uuid) TO authenticated;

-- ── 7. Replaced functions (newest bodies + P1822 lines) ─────────────────────
CREATE OR REPLACE FUNCTION public.chat_call_issue_pass(p_uid uuid, p_conversation uuid, p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  l                  record;
  v_call             uuid;
  v_start            timestamptz;
  v_ends             timestamptz;
  v_meter            record;
  v_n                integer;
  v_pass             bigint;
  v_kind             text;
  v_event_id         uuid;
  v_event            record;
  v_host             uuid;
  v_latest_end       timestamptz;
  v_is_event_meeting boolean := false;
  v_open_at          timestamptz;
  v_close_at         timestamptz;
  v_cap              integer;
  v_new_ends         timestamptz;
  v_dm               record;
  v_grace_until      timestamptz;  -- P1822
  v_others           integer;      -- P1822
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();

  -- Access, blocks and the chat's switch: the one rule, called (raises 42501 or 55000).
  PERFORM public.chat_call_check_join(p_uid, p_conversation);

  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = p_uid) THEN
    RAISE EXCEPTION 'calls: not open' USING ERRCODE = 'CC001';
  END IF;

  -- r3: one pass decision at a time across the account (it was per chat), so the per-person, rate and account-line
  -- checks cannot be overshot by simultaneous passes in different chats. The sweep takes the same lock per call.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));

  -- Fail closed when the sweep (the only enforcement of removal, the hour and the counters) has stopped. Only a call
  -- running for longer than the stale window counts, so the first minutes of a new call after an idle stretch pass.
  IF EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  -- Idle too: the sweep proves itself at least every 15 minutes (_chat_call_has_work), so a success older than 20 means
  -- the scheduler or the function path is down, and a first call would run with nothing to end it.
  IF COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.idle_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;

  SELECT m.minutes, m.mb INTO v_meter FROM public.chat_call_meter m WHERE m.month = public._chat_call_month();
  IF COALESCE(v_meter.minutes, 0) >= l.month_minutes OR COALESCE(v_meter.mb, 0) >= l.month_mb THEN
    RAISE EXCEPTION 'calls: month used' USING ERRCODE = 'CC002';
  END IF;

  IF (SELECT count(*) FROM public.chat_call_passes p
       WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes') >= l.passes_per_5min THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007';
  END IF;

  -- P1787: an account in chat_call_share_exempt skips both halves of the per-person share; the month's pools still apply.
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = p_uid)
     AND (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_minutes THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;
  -- The data share too (10% of the month's data), counted as the data this person received.
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = p_uid)
     AND (SELECT COALESCE(sum(s.mb_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_mb THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;

  SELECT cv.kind, cv.event_id INTO v_kind, v_event_id
    FROM public.chat_conversations cv WHERE cv.id = p_conversation;
  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;

  -- P1746: Event meeting rooms (meeting_mode = 'online_cp')
  IF v_kind = 'event' AND v_event_id IS NOT NULL THEN
    SELECT e.id, e.host_id, e.status, e.datetime, e.duration_minutes, e.meeting_mode
      INTO v_event
      FROM public.events e
     WHERE e.id = v_event_id;

    IF v_event.id IS NOT NULL AND v_event.meeting_mode = 'online_cp' THEN
      v_is_event_meeting := true;
      v_host := v_event.host_id;

      IF v_event.status = 'cancelled' THEN
        RAISE EXCEPTION 'calls: meeting cancelled' USING ERRCODE = 'CC014';
      END IF;

      -- event_rsvps has no status column; cancelling an RSVP deletes the row.
      IF p_uid IS DISTINCT FROM v_event.host_id
         AND NOT EXISTS (
           SELECT 1 FROM public.event_rsvps r
            WHERE r.event_id = v_event.id AND r.profile_id = p_uid
         ) THEN
        RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = '42501';
      END IF;

      v_open_at := v_event.datetime - l.event_open_before;
      v_latest_end := v_event.datetime + l.event_max_duration;
      v_close_at := CASE
        WHEN v_event.duration_minutes IS NOT NULL AND v_event.duration_minutes > 0 THEN
          LEAST(
            v_event.datetime + make_interval(mins => v_event.duration_minutes) + l.event_grace_after,
            v_event.datetime + l.event_max_duration
          )
        ELSE
          v_event.datetime + l.event_max_duration
      END;
      -- P1822: a limited host's meeting runs at most the Free call length from its start.
      v_close_at := LEAST(v_close_at, public._plan_call_end_cap(v_host, COALESCE(v_start, now())));

      IF now() < v_open_at THEN
        RAISE EXCEPTION 'calls: meeting not open' USING ERRCODE = 'CC015';
      END IF;

      IF now() >= v_close_at THEN
        RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
      END IF;

      -- Sync active call ends_at when the event schedule was edited live.
      IF v_call IS NOT NULL AND v_ends IS DISTINCT FROM v_close_at THEN
        UPDATE public.chat_calls SET ends_at = v_close_at WHERE id = v_call;
        v_ends := v_close_at;
      END IF;
    END IF;
  END IF;

  IF v_kind = 'dm' THEN
    -- P1711 D18: a direct call is made only by chat_call_ring, and connects only once answered. So a late Accept can
    -- never start a new call here with the roles swapped, and an Accept on one device cannot be raced by another.
    SELECT c.started_by, c.answered_at, w.answered_session INTO v_dm
      FROM public.chat_calls c LEFT JOIN public.chat_call_watch w ON w.call_id = c.id WHERE c.id = v_call;
    IF v_call IS NULL OR v_dm.answered_at IS NULL THEN
      RAISE EXCEPTION 'calls: not answered' USING ERRCODE = 'CC012';
    END IF;
    -- The person called connects first from the session that accepted; after that the takeover rule (D8) applies.
    IF v_dm.started_by IS DISTINCT FROM p_uid
       AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = v_call AND pa.user_id = p_uid)
       AND v_dm.answered_session IS DISTINCT FROM p_session THEN
      RAISE EXCEPTION 'calls: answered elsewhere' USING ERRCODE = 'CC013';
    END IF;
  END IF;

  IF v_call IS NOT NULL AND v_ends <= now() THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  END IF;

  v_cap := CASE WHEN v_is_event_meeting THEN l.event_people_per_call ELSE l.people_per_call END;

  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    -- Fix: the host is read only as the scalar v_host, and only for an event meeting. The P1746 form read the record
    -- field in one AND chain; preparing that condition resolves the field's type, so wherever the record was never
    -- assigned (a dm, a non-event group, an event chat with no event) joining an existing call raised 55000 'record
    -- "v_event" is not assigned yet', which call-pass answers as `refused`.
    IF v_is_event_meeting THEN
      IF p_uid IS DISTINCT FROM v_host
         AND NOT EXISTS (SELECT 1 FROM public._chat_call_people(v_call) pp WHERE pp.user_id = v_host) THEN
        -- Reserve 1 seat for the host when the host is not yet in the room.
        IF v_n >= v_cap - 1 THEN
          RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
        END IF;
      ELSIF v_n >= v_cap THEN
        RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
      END IF;
    ELSIF v_n >= v_cap THEN
      RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
    END IF;
  END IF;

  -- P1822: a limited host's call holds 2; each further person gets 5 minutes (once per call), then CC020.
  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_others FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    v_grace_until := public._plan_pass_grace(v_call, COALESCE(v_host, public._plan_call_host(v_call)), p_uid, v_others);
  END IF;

  -- r4 (Opus M-A): (call, person) pairs, not people. The engine's account cap counts connections, and one person in
  -- many calls at once holds one per call; counting each person once let one account fill many rooms. The caller's
  -- own place in THIS call (a rejoin) is not counted again.
  SELECT count(*) INTO v_n
    FROM public.chat_calls c, LATERAL public._chat_call_people(c.id) pp
   WHERE c.ended_at IS NULL
     AND (c.id IS DISTINCT FROM v_call OR pp.user_id <> p_uid);
  IF v_n >= l.people_account THEN
    RAISE EXCEPTION 'calls: busy' USING ERRCODE = 'CC005';
  END IF;

  IF v_call IS NULL THEN
    v_new_ends := CASE
      WHEN v_is_event_meeting THEN v_close_at
      -- P1822: a limited host's new call ends at the Free call length.
      ELSE LEAST(now() + make_interval(mins => l.call_minutes), public._plan_call_end_cap(p_uid, now()))
    END;
    INSERT INTO public.chat_calls (conversation_id, ends_at, started_by)
    VALUES (p_conversation, v_new_ends, p_uid)
    RETURNING id, started_at, ends_at INTO v_call, v_start, v_ends;
    INSERT INTO public.chat_call_watch (call_id) VALUES (v_call);
    -- P1711 D26: a group or event call's start line, unread for the others. _chat_call_end removes it again if nobody
    -- ever connects (a failed engine step, a press and leave).
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
    VALUES (p_conversation, p_uid, jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', v_call)::text,
            'message', 'call_unread');
    UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = p_conversation;
  END IF;

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id) VALUES (v_call, p_uid, p_session)
  RETURNING id INTO v_pass;

  RETURN jsonb_build_object(
    'call_id', v_call,
    'started_at', v_start,
    'ends_at', v_ends,
    'pass_id', v_pass,
    'room_cap', v_cap,
    -- P1787: an event meeting's latest possible end (start + event_max_duration; null for any other call). The browser's
    -- own time limit never fires before it, and its presence turns on the alone check (20 minutes, Stay). A scalar set
    -- inside the event branch, never v_event read here: an unassigned record cannot be read (P1746 fix).
    'meeting_latest_end', v_latest_end,
    -- P1822: the end of this person's grace in a limited host's call (null when none); call-pass caps the token.
    'grace_until', v_grace_until
  );
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_call(p_lease uuid, p_call uuid, p_room_exists boolean, p_participants jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  l          record;
  c          record;
  p          jsonb;
  v_uid      uuid;
  v_session  uuid;
  v_ok       boolean;
  v_remove   text[] := '{}';
  v_kept     jsonb := '[]'::jsonb;
  v_people   integer;
  v_cams     integer;
  v_end      text;
  v_alone    timestamptz;
  v_ack      timestamptz;
  v_empty    timestamptz;
  v_min_add  integer := 0;
  v_mb_add   numeric := 0;
  r          record;
  v_total    integer;
  v_dm               boolean;
  v_event            record;
  v_event_cancelled  boolean := false;
  v_is_event_meeting boolean := false;
  v_close_at         timestamptz;
  v_ends             timestamptz;
  v_target           timestamptz;  -- P1822
BEGIN
  -- r3: the pass lock, so a pass cannot commit for a call this run is ending. r4 (Opus L-e): taken BEFORE the lease
  -- check, so a lease that ran out while this run waited for the lock is refused rather than acted on.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  PERFORM public._chat_call_assert_lease(p_lease);
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT cc.* INTO c FROM public.chat_calls cc WHERE cc.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NOT NULL THEN
    -- r3: nothing was ended by THIS run, so `end` is null (the run's count stays true); a leftover room is deleted by
    -- the orphan step, which treats every room without a running call as an orphan.
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', NULL, 'already_ended', COALESCE(c.end_reason, 'gone'));
  END IF;

  -- P1711 D19: a direct call is known by its deadline (only chat_call_ring sets one), which still holds when its chat
  -- was deleted. While it rings it has no room: past the deadline it ends as missed, before it nothing is done.
  v_dm := c.ring_until IS NOT NULL
          OR COALESCE((SELECT cv.kind = 'dm' FROM public.chat_conversations cv WHERE cv.id = c.conversation_id), false);
  IF v_dm AND c.answered_at IS NULL THEN
    IF c.ring_until IS NULL OR now() >= c.ring_until THEN
      PERFORM public._chat_call_end(p_call, 'missed');
      RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', 'missed');
    END IF;
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', NULL);
  END IF;

  -- 1. Who may stay. A malformed identity, a refused join check, the founder-only list, or a login session that no
  --    longer exists all mean removal.
  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) LOOP
    v_ok := true;
    BEGIN
      v_uid := (p ->> 'identity')::uuid;
      v_session := NULLIF(p ->> 'session', '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_ok := false;
    END;
    IF v_ok THEN
      BEGIN
        PERFORM public.chat_call_check_join(v_uid, c.conversation_id);
      EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
        v_ok := false;
      END;
    END IF;
    IF v_ok AND (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
       AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
      v_ok := false;
    END IF;
    -- r4 (Opus M-A): a person who has used their month's share (minutes or data, all their calls together) is
    -- removed; the pass-time check alone let one person run on in many calls past it.
    IF v_ok AND NOT EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = v_uid)
       AND EXISTS (SELECT 1 FROM public.chat_call_seen s
                         WHERE s.user_id = v_uid
                           AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')
                         HAVING COALESCE(sum(s.minutes_credited), 0) >= l.person_minutes
                             OR COALESCE(sum(s.mb_credited), 0) >= l.person_mb) THEN
      v_ok := false;
    END IF;
    -- P1822: a person whose 5 minutes in a limited host's call ran out is removed (an upgrade lifts it at once).
    IF v_ok AND public._plan_grace_over(p_call, v_uid) THEN
      v_ok := false;
    END IF;
    IF v_ok AND (v_session IS NULL OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid
                                                          AND (s.not_after IS NULL OR s.not_after > now()))) THEN
      v_ok := false;
    END IF;
    IF v_ok THEN
      v_kept := v_kept || jsonb_build_array(p || jsonb_build_object('uid', v_uid));
    ELSE
      v_remove := v_remove || (p ->> 'sid');
    END IF;
  END LOOP;

  -- 2. Record the connections that stay; mark the ones no longer listed as gone.
  INSERT INTO public.chat_call_seen AS s (call_id, sid, user_id, joined_at, last_seen, camera)
  SELECT p_call, k ->> 'sid', (k ->> 'uid')::uuid,
         to_timestamp(LEAST(COALESCE((k ->> 'joined_at')::double precision, extract(epoch FROM now())), extract(epoch FROM now()))),
         now(), COALESCE((k ->> 'camera')::boolean, false)
    FROM jsonb_array_elements(v_kept) k
  ON CONFLICT (call_id, sid) DO UPDATE SET last_seen = now(), camera = EXCLUDED.camera, gone_at = NULL;
  UPDATE public.chat_call_seen s SET gone_at = now()
   WHERE s.call_id = p_call AND s.gone_at IS NULL
     AND s.sid <> ALL (SELECT k ->> 'sid' FROM jsonb_array_elements(v_kept) k);

  -- 3. Credit minutes per connection (whole minutes from joined_at, at least one) and the data estimate per receiving
  --    connection: each receives every other voice (0.6 MB/min) and every other published camera (5 MB/min). D5.
  SELECT count(*), count(*) FILTER (WHERE s.camera) INTO v_people, v_cams
    FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  FOR r IN SELECT * FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL LOOP
    v_total := GREATEST(1, ceil(extract(epoch FROM now() - r.joined_at) / 60.0)::integer);
    IF v_total > r.minutes_credited THEN
      v_min_add := v_min_add + (v_total - r.minutes_credited);
      v_mb_add := v_mb_add + (v_total - r.minutes_credited)
                  * ((v_people - 1) * 0.6 + (v_cams - CASE WHEN r.camera THEN 1 ELSE 0 END) * 5.0);
      UPDATE public.chat_call_seen s
         SET minutes_credited = v_total,
             mb_credited = s.mb_credited + (v_total - r.minutes_credited)
                           * ((v_people - 1) * 0.6 + (v_cams - CASE WHEN r.camera THEN 1 ELSE 0 END) * 5.0)
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
  END LOOP;
  IF v_min_add > 0 OR v_mb_add > 0 THEN
    INSERT INTO public.chat_call_meter AS m (month, minutes, mb) VALUES (public._chat_call_month(), v_min_add, v_mb_add)
    ON CONFLICT (month) DO UPDATE SET minutes = m.minutes + EXCLUDED.minutes, mb = m.mb + EXCLUDED.mb;
  END IF;

  -- 4. Does the call end? Cancelled event; the hour/schedule end; a monthly line crossed; nobody there (or no room)
  --    for 2 minutes running, never within 2 minutes of the start or of the last pass; one person alone for 5 minutes.
  SELECT count(DISTINCT s.user_id) INTO v_people FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  IF NOT p_room_exists THEN
    v_people := 0;
  END IF;
  -- P1711 D25: the people count for the Join bar, written only when it changed.
  UPDATE public.chat_calls x SET people = v_people WHERE x.id = p_call AND x.people IS DISTINCT FROM v_people;
  UPDATE public.chat_call_watch w
     SET empty_since = CASE WHEN v_people = 0 THEN COALESCE(w.empty_since, now()) END,
         alone_since = CASE WHEN v_people = 1 THEN COALESCE(w.alone_since, now()) END,
         alone_ack_at = CASE WHEN v_people = 1 THEN w.alone_ack_at END  -- a Stay counts for one alone stretch only
   WHERE w.call_id = p_call
  RETURNING w.alone_since, w.empty_since, w.alone_ack_at INTO v_alone, v_empty, v_ack;

  v_ends := c.ends_at;
  SELECT e.status, e.datetime, e.duration_minutes, e.meeting_mode
    INTO v_event
    FROM public.chat_conversations cv
    JOIN public.events e ON e.id = cv.event_id
   WHERE cv.id = c.conversation_id
     AND cv.kind = 'event';
  IF FOUND THEN
    v_event_cancelled := (v_event.status = 'cancelled');
    IF v_event.meeting_mode = 'online_cp' THEN
      v_is_event_meeting := true;
      v_close_at := CASE
        WHEN v_event.duration_minutes IS NOT NULL AND v_event.duration_minutes > 0 THEN
          LEAST(
            v_event.datetime + make_interval(mins => v_event.duration_minutes) + l.event_grace_after,
            v_event.datetime + l.event_max_duration
          )
        ELSE
          v_event.datetime + l.event_max_duration
      END;
      -- P1822: a limited host's meeting runs at most the Free call length from its start.
      v_close_at := LEAST(v_close_at, public._plan_call_end_cap(public._plan_call_host(p_call), c.started_at));
      IF v_ends IS DISTINCT FROM v_close_at THEN
        UPDATE public.chat_calls x SET ends_at = v_close_at WHERE x.id = p_call;
        v_ends := v_close_at;
      END IF;
    END IF;
  END IF;

  -- P1822: any other call follows its host's plan: the Free length while limited, the full length after an upgrade.
  IF NOT v_is_event_meeting AND (NOT v_dm OR c.answered_at IS NOT NULL) THEN
    v_target := LEAST(COALESCE(c.answered_at, c.started_at) + make_interval(mins => l.call_minutes),
                      public._plan_call_end_cap(public._plan_call_host(p_call), COALESCE(c.answered_at, c.started_at)));
    IF v_ends IS DISTINCT FROM v_target AND v_ends > now() THEN
      UPDATE public.chat_calls x SET ends_at = v_target WHERE x.id = p_call;
      v_ends := v_target;
    END IF;
  END IF;

  IF v_event_cancelled THEN
    v_end := 'cancelled';
  ELSIF now() >= v_ends THEN
    v_end := 'hour';
  ELSIF EXISTS (SELECT 1 FROM public.chat_call_meter m
                 WHERE m.month = public._chat_call_month() AND (m.minutes >= l.month_minutes OR m.mb >= l.month_mb)) THEN
    v_end := 'budget';
  ELSIF v_empty IS NOT NULL AND v_empty <= now() - interval '2 minutes'
        AND COALESCE(c.answered_at, c.started_at) < now() - interval '2 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes') THEN
    v_end := CASE WHEN v_dm THEN 'hung_up' ELSE 'empty' END;
  -- P1793 (replaces P1711 D23's 60 seconds): a person alone in an answered direct call waits 5 minutes, as in a group,
  -- for the other to rejoin or reconnect (a Wi-Fi switch outlasted a minute). The end reason stays 'hung_up', so the
  -- browser shows a direct call's end as before.
  -- P1787 (replaces P1746's exemption): a person alone in an online_cp event meeting is asked after 20 minutes whether
  -- they are still there and has 60 seconds to press Stay (chat_call_still_here sets alone_ack_at). The meeting ends
  -- once both the time alone and the last Stay are 21 minutes old, so a closed laptop is ended too.
  ELSIF v_alone IS NOT NULL
        AND v_alone <= now() - (CASE WHEN v_is_event_meeting THEN interval '21 minutes' ELSE interval '5 minutes' END)
        AND (NOT v_is_event_meeting OR v_ack IS NULL OR v_ack <= now() - interval '21 minutes')
        -- other person answered connects only when the tab is shown.
        AND COALESCE(c.answered_at, c.started_at) < now() - interval '2 minutes'
        -- r3: only a pass for someone OTHER than the person present holds the alone end off.
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes'
                           AND pa.user_id NOT IN (SELECT s.user_id FROM public.chat_call_seen s
                                                   WHERE s.call_id = p_call AND s.gone_at IS NULL)) THEN
    v_end := CASE WHEN v_dm THEN 'hung_up' ELSE 'alone' END;
  END IF;

  IF v_end IS NOT NULL THEN
    PERFORM public._chat_call_end(p_call, v_end);
  END IF;

  RETURN jsonb_build_object('remove', to_jsonb(v_remove), 'end', v_end);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_call(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_call(uuid, uuid, boolean, jsonb) TO service_role;


CREATE OR REPLACE FUNCTION public.mirror_request_reply(p_message uuid)
 RETURNS TABLE(job_id uuid, state text, reply_message_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.chat_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT m.* INTO v_msg
    FROM public.chat_messages m
    JOIN public.chat_conversations c ON c.id = m.conversation_id
   WHERE m.id = p_message AND c.kind = 'mirror' AND c.owner_id = v_uid AND m.author_id = v_uid;
  IF NOT FOUND OR v_msg.deleted_at IS NOT NULL OR v_msg.kind NOT IN ('message', 'clarify') THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;

  -- P1536 (founder 2026-10-27: the mirror stays quiet in canvas threads): no job for any message in a thread rooted
  -- at a canvas draft, or for the root itself, whatever the draft's state (open, published or discarded). The canvas
  -- engine posts its own replies; in a published thread the client asks "Start a new version?". A job that already
  -- exists is still returned, as for a quiet share. Ordinary mirror threads are unchanged.
  -- Placed BEFORE P1576's transcript wait: a voice note in a canvas thread is quiet at once, never 'transcribing'
  -- (that state promises a Mirror reply once the transcript lands, and none will come here).
  IF EXISTS (SELECT 1 FROM public.canvas_drafts d
              WHERE d.thread_root_id = COALESCE(v_msg.thread_root_id, v_msg.id))
     AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id) THEN
    RETURN;
  END IF;

  -- P1576: a voice note is answered only once its transcript exists. No job until then; the client asks again.
  -- A transcript that is done but blank (a silent note) is treated as failed: nothing to answer.
  IF v_msg.audio_duration_ms IS NOT NULL
     AND (v_msg.transcript_status IS DISTINCT FROM 'done' OR btrim(COALESCE(v_msg.transcript, '')) = '') THEN
    RETURN QUERY SELECT NULL::uuid, CASE WHEN v_msg.transcript_status = 'pending'
                                         THEN 'transcribing' ELSE 'transcript_failed' END, NULL::uuid;
    RETURN;
  END IF;

  -- P1631: the same quiet rule for a Clarify-draft thread (its root, or any reply in it), keyed on the thread MARKER clarify_start writes, never on draft rows: deleting the last draft must not turn the generic reply on.
  -- Placed AFTER the transcript wait so the P1536 edit above (the canvas rule directly before that wait) stays one contiguous text, which
  -- p1536-draft-versions-migration.test.ts pins in the newest definition; a voice note here is answered 'transcribing' until its transcript lands,
  -- and the server-side voice path below is quiet at once.
  IF EXISTS (SELECT 1 FROM public.clarify_threads ct -- P1631
              WHERE ct.root_id = COALESCE(v_msg.thread_root_id, v_msg.id)) -- P1631
     AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id) THEN -- P1631
    RETURN; -- P1631
  END IF; -- P1631

  -- P1722: a transcribed line (a recording made in the Mirror posts its lines here) starts no Mirror reply: no job, as for a quiet share. A job that already exists is still returned.
  IF v_msg.is_transcription AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id) THEN
    RETURN;
  END IF;

  -- A share (a plain message with an attachment and no text) is filed quietly: no new job, no reply.
  IF v_msg.kind = 'message' AND v_msg.attachment_id IS NOT NULL AND btrim(coalesce(v_msg.body, '')) = ''
     AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id) THEN
    RETURN;
  END IF;

  -- P1822: past the month's reply allowance, no job: the client shows the upgrade prompt. An existing job is returned.
  IF NOT public._plan_mirror_allowed(v_uid)
     AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id) THEN
    RETURN QUERY SELECT NULL::uuid, 'plan_limit'::text, NULL::uuid;
    RETURN;
  END IF;

  INSERT INTO public.mirror_jobs (owner_id, kind, trigger_message_id, context_conversation_id)
  VALUES (v_uid, CASE WHEN v_msg.context_conversation_id IS NULL THEN 'reply' ELSE 'ask' END,
          v_msg.id, v_msg.context_conversation_id)
  ON CONFLICT (trigger_message_id) WHERE trigger_message_id IS NOT NULL DO NOTHING;

  RETURN QUERY
    SELECT j.id, j.state, j.reply_message_id FROM public.mirror_jobs j WHERE j.trigger_message_id = v_msg.id;
END;
$$;

