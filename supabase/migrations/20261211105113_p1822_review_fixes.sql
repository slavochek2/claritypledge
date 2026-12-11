-- Migration: P1822 review fixes (round 1)
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261211100651_p1822_plans_and_limits.sql (_plan_apply_subscription, _plan_pass_grace, _plan_grace_over,
--   _plan_mirror_allowed, plan_transcribe_charge, chat_call_plan_state) and
--   20261110170000_p1631_review_fixes.sql (_mirror_voice_start_reply: newest body + only the P1822 block).
--
-- WHAT CHANGES (each from a verified review finding)
--   1. _plan_apply_subscription: p_flag 'clear' lifts a flag (a dispute won); a reference that is not a UUID is
--      recorded unmatched instead of raising (Stripe would retry forever); an event about another, inactive
--      subscription of a person whose current subscription is live is ignored (an old cancelled subscription must
--      not overwrite a live one); an unplaceable subscription is recorded unmatched once, not on every reconcile.
--   2. _plan_pass_grace: CC030, not CC020 (P1711 already uses CC020 for 'not allowed'); a person already in the call
--      before it went over two people never gets a grace on a re-issued pass.
--   3. _plan_mirror_allowed: takes a per-person lock, so simultaneous requests cannot overshoot the allowance; the
--      voice-note path (_mirror_voice_start_reply) now asks it too.
--   4. plan_transcribe_charge: a per-payer lock, so simultaneous microphones cannot overshoot the allowance.
--   2b. A grace counts only people connected now; _plan_grace_over removes a graced person only while the call is
--      still over the Free size (someone left: they stay).
--   5. chat_call_plan_state: answers only someone in the call now (seen, or a pass in the last 3 minutes).
-- client-safe: same signatures and return shapes.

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
    ELSIF p_ref !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_ref::uuid) THEN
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
      IF NOT EXISTS (SELECT 1 FROM public.plan_unmatched m
                      WHERE m.stripe_subscription_id = p_subscription AND m.resolved_at IS NULL) THEN
        INSERT INTO public.plan_unmatched (stripe_event_id, client_reference_id, stripe_customer_id, stripe_subscription_id, reason)
        VALUES (p_event_id, left(p_ref, 255), p_customer, p_subscription, v_reason);
      END IF;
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
    flag = CASE WHEN p_flag = 'clear' THEN NULL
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
ALTER TABLE public.user_plans DROP CONSTRAINT IF EXISTS user_plans_flag_check;
ALTER TABLE public.user_plans ADD CONSTRAINT user_plans_flag_check CHECK (flag IS NULL OR flag IN ('refunded', 'disputed'));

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
    -- Already in the call (connected, or a pass in the last 5 minutes): a re-issued pass, never a grace. Only a
    -- newcomer to a call already at the Free size gets one.
    IF EXISTS (SELECT 1 FROM public._chat_call_people(p_call) pp WHERE pp.user_id = p_uid) THEN
      RETURN NULL;
    END IF;
    -- Count the people really here: connected per the sweep, or a pass in the last 90 seconds (joining now). The
    -- caller's p_others counts passes up to 5 minutes old, so someone who just left would still count.
    IF (SELECT count(DISTINCT x.user_id) FROM (
          SELECT s.user_id FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL
          UNION
          SELECT pa.user_id FROM public.chat_call_passes pa
           WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '90 seconds') x
         WHERE x.user_id <> p_uid) < (SELECT l.free_people_per_call FROM public._plan_limits() l) THEN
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
     AND (SELECT count(DISTINCT s.user_id) FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL)
         > (SELECT l.free_people_per_call FROM public._plan_limits() l);
$$;
REVOKE ALL ON FUNCTION public._plan_grace_over(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_mirror_allowed(p_uid uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public._plan_enforced() OR EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = p_uid) THEN
    RETURN true;
  END IF;
  -- One decision at a time per person, held to the end of the transaction that inserts the job.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1822:mirror:' || p_uid::text, 0));
  RETURN public._plan_mirror_used(p_uid) < (SELECT CASE WHEN public._plan_is_premium(p_uid)
                                                         THEN l.premium_mirror_replies ELSE l.free_mirror_replies END
                                             FROM public._plan_limits() l);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_mirror_allowed(uuid) FROM PUBLIC, anon, authenticated;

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
  PERFORM pg_advisory_xact_lock(hashtextextended('p1822:transcribe:' || v_payer::text, 0));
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
  -- Only someone in the call now: connected per the sweep, or a pass in the last 3 minutes (a fresh join).
  SELECT c.id, c.ends_at INTO v_call FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
     AND (EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id AND s.user_id = v_uid AND s.gone_at IS NULL)
          OR EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = c.id AND pa.user_id = v_uid
                      AND pa.issued_at > now() - interval '3 minutes'));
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

CREATE OR REPLACE FUNCTION public._mirror_voice_start_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner  uuid;
  v_job    uuid;
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT c.owner_id INTO v_owner
    FROM public.chat_conversations c
   WHERE c.id = NEW.conversation_id AND c.kind = 'mirror';
  -- P1631: the Mirror stays quiet in Clarify-draft threads too (the thread marker, see mirror_request_reply). Placed before the owner check so the P1536 edit below (the canvas rule directly after
  -- that check) stays one contiguous text, which p1536-draft-versions-migration.test.ts pins in the newest definition.
  IF EXISTS (SELECT 1 FROM public.clarify_threads ct -- P1631
              WHERE ct.root_id = COALESCE(NEW.thread_root_id, NEW.id)) THEN -- P1631
    RETURN NEW; -- P1631
  END IF; -- P1631
  IF v_owner IS NULL OR NEW.author_id IS DISTINCT FROM v_owner
     OR NEW.context_conversation_id IS NOT NULL OR NEW.deleted_at IS NOT NULL
     OR btrim(COALESCE(NEW.transcript, '')) = '' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.canvas_drafts d
              WHERE d.thread_root_id = COALESCE(NEW.thread_root_id, NEW.id)) THEN
    RETURN NEW; -- P1536: the mirror stays quiet in canvas threads
  END IF;

  -- P1822: past the month's reply allowance, no job (the client's reply check answers plan_limit).
  IF NOT public._plan_mirror_allowed(v_owner)
     AND NOT EXISTS (SELECT 1 FROM public.mirror_jobs j WHERE j.trigger_message_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  BEGIN
    INSERT INTO public.mirror_jobs (owner_id, kind, trigger_message_id, context_conversation_id)
    VALUES (v_owner, 'reply', NEW.id, NULL)
    ON CONFLICT (trigger_message_id) WHERE trigger_message_id IS NOT NULL DO NOTHING;
    SELECT j.id INTO v_job FROM public.mirror_jobs j
     WHERE j.trigger_message_id = NEW.id AND j.state = 'queued';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_mirror_voice_start_reply: job not created (sqlstate %), transcript write kept', SQLSTATE;
    RETURN NEW;
  END;
  IF v_job IS NULL THEN
    RETURN NEW; -- already running, done, failed or cancelled: nothing to start
  END IF;

  -- A SEPARATE block: a failed dispatch must not roll back the queued job above. A queued job that never
  -- runs is still visible to the owner (the client's job check turns it into "failed, Try again").
  BEGIN
    SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'mirror_reply_url';
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'mirror_internal_secret';
    SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_voice_anon_key';
    IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
      RAISE WARNING '_mirror_voice_start_reply: vault config missing (url: %, secret: %, jwt: %), job left queued',
        (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url     := v_url,
      headers := jsonb_build_object(
                   'Content-Type',      'application/json',
                   'Authorization',     'Bearer ' || v_jwt,
                   'x-mirror-internal', v_secret),
      body    := jsonb_build_object('job_id', v_job),
      timeout_milliseconds := 60000);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_mirror_voice_start_reply: dispatch failed (sqlstate %), job left queued', SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
