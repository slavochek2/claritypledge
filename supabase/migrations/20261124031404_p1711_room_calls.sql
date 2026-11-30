-- P1711: room calls, the server half. Spec: features/p1711_in_app_calls_in_rooms_step_two.md, "Design for the first release"
-- (D1 server state, D3 passes, D4 the sweep, D5 the data estimate, D9 founder-only period).
--
-- diffed against: 20261116100000_p1688_call_switch.sql (chat_call_check_join, CALLED, never restated),
--   20261019203000_p1512_clarity_chat.sql (chat_my_access, _chat_blocked_either; realtime publication block),
--   20261027120100_p1576_chat_voice_notes.sql (the cron -> pg_net -> edge function pattern, P1256 vault lookup at run time).
-- client-safe: purely additive. New tables (clients may only SELECT chat_calls, under RLS), new functions granted to
--   service_role only except chat_call_dm_blocked_for_me (authenticated, caller-scoped), one cron job. No deployed client
--   names any of them.
--
-- Error codes raised by chat_call_issue_pass, each mapped to its own message by the call-pass function:
--   42501 / 55000  from chat_call_check_join (not a member, blocked, no such chat / the chat's switch is off)
--   CC001 not_open     the founder-only period and this person is not on the list
--   CC002 month_used   the month's minutes or data estimate reached the line (90% of the free plan)
--   CC003 sweep_down   a call has been running over 3 minutes and the sweep has not succeeded in the last 3 (fail closed)
--   CC004 call_full    8 people in this call
--   CC005 busy         90 people in calls across the account
--   CC006 share_used   this person used 450 minutes this month
--   CC007 too_many     more than 6 passes asked for in 5 minutes
--   CC008 call_over    this chat's call passed its 60-minute end and the sweep has not closed it yet

-- ============================================================================
-- 1. Tables
-- ============================================================================

-- One row per call. The ONLY call table in the realtime publication. Changes twice per call: INSERT at start, UPDATE
-- (ended_at) at the end. Never ended by DELETE: realtime sends DELETE to every subscriber without RLS (p1512, lines 32-35);
-- the random primary key is all such an event could carry (old ended rows are purged, section 5).
CREATE TABLE IF NOT EXISTS public.chat_calls (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  started_at      timestamptz NOT NULL DEFAULT now(),
  ends_at         timestamptz NOT NULL,
  ended_at        timestamptz,
  end_reason      text CHECK (end_reason IN ('hour', 'alone', 'empty', 'budget')),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
-- At most one running call per chat.
CREATE UNIQUE INDEX IF NOT EXISTS chat_calls_one_running ON public.chat_calls (conversation_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_calls_ended ON public.chat_calls (ended_at) WHERE ended_at IS NOT NULL;

-- One row per pass issued. Not published. session_id is the login session the pass was issued to (D3, D4).
CREATE TABLE IF NOT EXISTS public.chat_call_passes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id    uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL,
  session_id uuid,
  issued_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_call_passes_user ON public.chat_call_passes (user_id, issued_at);
CREATE INDEX IF NOT EXISTS chat_call_passes_call ON public.chat_call_passes (call_id, issued_at);
CREATE INDEX IF NOT EXISTS chat_call_passes_issued ON public.chat_call_passes (issued_at);

-- One row per engine connection the sweep has seen (sid = the engine's participant id). Not published.
CREATE TABLE IF NOT EXISTS public.chat_call_seen (
  call_id          uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  sid              text NOT NULL,
  user_id          uuid NOT NULL,
  joined_at        timestamptz NOT NULL,
  last_seen        timestamptz NOT NULL,
  gone_at          timestamptz,
  camera           boolean NOT NULL DEFAULT false,
  minutes_credited integer NOT NULL DEFAULT 0,
  mb_credited      numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (call_id, sid)
);
CREATE INDEX IF NOT EXISTS chat_call_seen_user ON public.chat_call_seen (user_id, joined_at);

-- Sweep-only state per call (since when it has had one person, since when nobody). Not published, so the per-minute
-- writes reach no one.
CREATE TABLE IF NOT EXISTS public.chat_call_watch (
  call_id     uuid PRIMARY KEY REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  alone_since timestamptz,
  empty_since timestamptz
);

-- The month's counters (UTC calendar month; whether the vendor's month matches is recorded when the live account exists).
CREATE TABLE IF NOT EXISTS public.chat_call_meter (
  month   date PRIMARY KEY,
  minutes integer NOT NULL DEFAULT 0,
  mb      numeric NOT NULL DEFAULT 0
);

-- Singleton: the sweep's lease (two runs never overlap) and its last success (the fail-closed rule, the daily health check).
CREATE TABLE IF NOT EXISTS public.chat_call_sweep_state (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  lease_id    uuid,
  lease_until timestamptz,
  last_run_at timestamptz,
  last_ok_at  timestamptz
);
INSERT INTO public.chat_call_sweep_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Singleton: the founder-only period (D9). true until the go-live migration sets it false.
CREATE TABLE IF NOT EXISTS public.chat_call_settings (
  id           boolean PRIMARY KEY DEFAULT true CHECK (id),
  founder_only boolean NOT NULL DEFAULT true
);
INSERT INTO public.chat_call_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Who may call during the founder-only period. Filled by hand on each server; never in this repository.
CREATE TABLE IF NOT EXISTS public.chat_call_allow (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);

-- ============================================================================
-- 2. RLS + grants: clients may SELECT chat_calls under RLS, nothing else on any call table
-- ============================================================================
ALTER TABLE public.chat_calls            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_passes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_seen        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_watch       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_meter       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_sweep_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_call_allow       ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.chat_calls            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_passes      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_seen        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_watch       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_meter       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_sweep_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_settings    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_call_allow       FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.chat_calls TO authenticated;

-- Is this a direct chat of the CALLER's in which either side has blocked the other? Caller-scoped (auth.uid(), no uid
-- argument), so it says nothing about anyone else's chats. Needed because chat_blocks' own RLS shows a person only the
-- blocks they made, so a policy cannot see the other side's block directly.
CREATE OR REPLACE FUNCTION public.chat_call_dm_blocked_for_me(p_conversation uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT public._chat_blocked_either(c.dm_user_a, c.dm_user_b)
      FROM public.chat_conversations c
     WHERE c.id = p_conversation AND c.kind = 'dm'
       AND (SELECT auth.uid()) IN (c.dm_user_a, c.dm_user_b)
  ), false);
$$;
REVOKE ALL ON FUNCTION public.chat_call_dm_blocked_for_me(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_dm_blocked_for_me(uuid) TO authenticated;

DROP POLICY IF EXISTS chat_calls_select ON public.chat_calls;
CREATE POLICY chat_calls_select ON public.chat_calls FOR SELECT TO authenticated
  USING (
    conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a)
    AND NOT public.chat_call_dm_blocked_for_me(conversation_id)
  );

-- ============================================================================
-- 3. Passes (D3)
-- ============================================================================
-- The thresholds, in one place. Data in MB (45 GB = 45,000 MB, the vendor's decimal GB).
CREATE OR REPLACE FUNCTION public._chat_call_limits()
RETURNS TABLE (people_per_call integer, people_account integer, month_minutes integer, month_mb numeric,
               person_minutes integer, passes_per_5min integer, call_minutes integer, sweep_stale interval)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT 8, 90, 4500, 45000::numeric, 450, 6, 60, interval '3 minutes'; $$;
REVOKE ALL ON FUNCTION public._chat_call_limits() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_call_month()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT date_trunc('month', now() AT TIME ZONE 'UTC')::date; $$;
REVOKE ALL ON FUNCTION public._chat_call_month() FROM PUBLIC, anon, authenticated;

-- People in a call for the size rules: connections the sweep saw in the last 2 minutes that have not gone, plus anyone
-- given a pass in the last 5 minutes (the pass lifetime), whether or not they have connected yet.
CREATE OR REPLACE FUNCTION public._chat_call_people(p_call uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.user_id FROM public.chat_call_seen s
   WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.last_seen > now() - interval '2 minutes'
  UNION
  SELECT p.user_id FROM public.chat_call_passes p
   WHERE p.call_id = p_call AND p.issued_at > now() - interval '5 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_people(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_issue_pass(p_uid uuid, p_conversation uuid, p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  l       record;
  v_call  uuid;
  v_start timestamptz;
  v_ends  timestamptz;
  v_meter record;
  v_n     integer;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();

  -- Access, blocks and the chat's switch: the one rule, called (raises 42501 or 55000).
  PERFORM public.chat_call_check_join(p_uid, p_conversation);

  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = p_uid) THEN
    RAISE EXCEPTION 'calls: not open' USING ERRCODE = 'CC001';
  END IF;

  -- One pass decision per chat at a time, so the size count and the one-running-call index never race.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call:' || p_conversation::text, 0));

  -- Fail closed when the sweep (the only enforcement of removal, the hour and the counters) has stopped. Only a call
  -- running for longer than the stale window counts, so the first minutes of a new call after an idle stretch pass.
  IF EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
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

  IF (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= public._chat_call_month()::timestamptz) >= l.person_minutes THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;

  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;

  IF v_call IS NOT NULL AND v_ends <= now() THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  END IF;

  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    IF v_n >= l.people_per_call THEN
      RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
    END IF;
  END IF;

  SELECT count(*) INTO v_n
    FROM (SELECT pp.user_id FROM public.chat_calls c, LATERAL public._chat_call_people(c.id) pp
           WHERE c.ended_at IS NULL) x
   WHERE x.user_id <> p_uid;
  IF v_n >= l.people_account THEN
    RAISE EXCEPTION 'calls: busy' USING ERRCODE = 'CC005';
  END IF;

  IF v_call IS NULL THEN
    INSERT INTO public.chat_calls (conversation_id, ends_at)
    VALUES (p_conversation, now() + make_interval(mins => l.call_minutes))
    RETURNING id, started_at, ends_at INTO v_call, v_start, v_ends;
    INSERT INTO public.chat_call_watch (call_id) VALUES (v_call);
  END IF;

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id) VALUES (v_call, p_uid, p_session);

  RETURN jsonb_build_object('call_id', v_call, 'started_at', v_start, 'ends_at', v_ends);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) TO service_role;

-- ============================================================================
-- 4. The sweep (D4). The call-pass function in mode `sweep` calls these in order:
--    begin -> (list rooms; live) -> call (once per running call) -> finish.
-- ============================================================================

-- Does the sweep need to talk to the engine? A running call, a call ended in the last 15 minutes, or a pass issued in the
-- last 15 minutes (it outlives every pass and every reconnect the sweep can see).
CREATE OR REPLACE FUNCTION public._chat_call_has_work()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at > now() - interval '15 minutes')
      OR EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.issued_at > now() - interval '15 minutes');
$$;
REVOKE ALL ON FUNCTION public._chat_call_has_work() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_call_end(p_call uuid, p_reason text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.chat_calls SET ended_at = now(), end_reason = p_reason WHERE id = p_call AND ended_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public._chat_call_end(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_call_assert_lease(p_lease uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_lease IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_call_sweep_state st
                                     WHERE st.id AND st.lease_id = p_lease AND st.lease_until > now()) THEN
    RAISE EXCEPTION 'calls: sweep lease lost' USING ERRCODE = '55P03';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_assert_lease(uuid) FROM PUBLIC, anon, authenticated;

-- Takes the lease (or returns lease null when another run holds it) and lists the running calls.
CREATE OR REPLACE FUNCTION public.chat_call_sweep_begin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease uuid;
BEGIN
  UPDATE public.chat_call_sweep_state
     SET lease_id = gen_random_uuid(), lease_until = now() + interval '55 seconds', last_run_at = now()
   WHERE id AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lease_id INTO v_lease;
  IF v_lease IS NULL THEN
    RETURN jsonb_build_object('lease', NULL);
  END IF;
  RETURN jsonb_build_object(
    'lease', v_lease,
    'engine', public._chat_call_has_work(),
    'calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id))
                         FROM public.chat_calls c WHERE c.ended_at IS NULL), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_begin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_begin() TO service_role;

-- Which of these call ids are still running? Asked AFTER listing the engine's rooms, so a call created between begin and
-- the listing is seen as running and its room is never deleted (its row commits before its room is created).
CREATE OR REPLACE FUNCTION public.chat_call_sweep_running(p_lease uuid, p_ids uuid[])
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_call_assert_lease(p_lease);
  RETURN COALESCE((SELECT array_agg(c.id) FROM public.chat_calls c
                    WHERE c.id = ANY (p_ids) AND c.ended_at IS NULL), '{}'::uuid[]);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_running(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_running(uuid, uuid[]) TO service_role;

-- One running call. p_participants: the engine's list, [{sid, identity, joined_at (unix seconds), camera, session}].
-- Records and credits what it saw, decides who must be removed and whether the call ends (ending it here).
-- Returns {remove: [sid...], end: reason | null}.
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
  v_empty    timestamptz;
  v_min_add  integer := 0;
  v_mb_add   numeric := 0;
  r          record;
  v_total    integer;
BEGIN
  PERFORM public._chat_call_assert_lease(p_lease);
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT cc.* INTO c FROM public.chat_calls cc WHERE cc.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NOT NULL THEN
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', COALESCE(c.end_reason, 'empty'));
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
    IF v_ok AND (v_session IS NULL OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid)) THEN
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

  -- 4. Does the call end? The hour; a monthly line crossed; nobody there (or no room) for 2 minutes running, never
  --    within 2 minutes of the start or of the last pass (a reconnect or a microphone prompt is not an empty call);
  --    one person alone for 5 minutes.
  SELECT count(DISTINCT s.user_id) INTO v_people FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  IF NOT p_room_exists THEN
    v_people := 0;
  END IF;
  UPDATE public.chat_call_watch w
     SET empty_since = CASE WHEN v_people = 0 THEN COALESCE(w.empty_since, now()) END,
         alone_since = CASE WHEN v_people = 1 THEN COALESCE(w.alone_since, now()) END
   WHERE w.call_id = p_call
  RETURNING w.alone_since, w.empty_since INTO v_alone, v_empty;
  IF now() >= c.ends_at THEN
    v_end := 'hour';
  ELSIF EXISTS (SELECT 1 FROM public.chat_call_meter m
                 WHERE m.month = public._chat_call_month() AND (m.minutes >= l.month_minutes OR m.mb >= l.month_mb)) THEN
    v_end := 'budget';
  ELSIF v_empty IS NOT NULL AND v_empty <= now() - interval '2 minutes'
        AND c.started_at < now() - interval '2 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes') THEN
    v_end := 'empty';
  ELSIF v_alone IS NOT NULL AND v_alone <= now() - interval '5 minutes' THEN
    v_end := 'alone';
  END IF;

  IF v_end IS NOT NULL THEN
    PERFORM public._chat_call_end(p_call, v_end);
  END IF;

  RETURN jsonb_build_object('remove', to_jsonb(v_remove), 'end', v_end);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_call(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_call(uuid, uuid, boolean, jsonb) TO service_role;

-- Releases the lease. Only a run that reached the engine without an error records a success (D3's fail-closed rule).
CREATE OR REPLACE FUNCTION public.chat_call_sweep_finish(p_lease uuid, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_call_sweep_state
     SET lease_id = NULL, lease_until = NULL,
         last_ok_at = CASE WHEN p_ok THEN now() ELSE last_ok_at END
   WHERE id AND lease_id = p_lease;
  IF p_ok THEN
    -- Retention: passes are needed for 15 minutes, connections for this month's per-person share, ended calls not at all.
    DELETE FROM public.chat_call_passes p WHERE p.issued_at < now() - interval '2 days';
    DELETE FROM public.chat_calls c WHERE c.ended_at < now() - interval '35 days';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) TO service_role;

-- What the daily health check reads.
CREATE OR REPLACE FUNCTION public.chat_call_health()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'running_calls', (SELECT count(*) FROM public.chat_calls c WHERE c.ended_at IS NULL),
    'last_ok_at', (SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id),
    'last_run_at', (SELECT st.last_run_at FROM public.chat_call_sweep_state st WHERE st.id),
    'month_minutes', (SELECT m.minutes FROM public.chat_call_meter m WHERE m.month = public._chat_call_month()),
    'month_mb', (SELECT m.mb FROM public.chat_call_meter m WHERE m.month = public._chat_call_month()));
$$;
REVOKE ALL ON FUNCTION public.chat_call_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_health() TO service_role;

-- ============================================================================
-- 5. The tick: pg_cron -> SQL gate -> pg_net -> call-pass mode `sweep` (the p1576 pattern, P1256 vault lookup at run time).
--    The anon key satisfies the API gateway's JWT check and is not the boundary; x-cron-secret is.
--    Vault secrets: chat_call_url, chat_call_cron_secret, chat_call_anon_key.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_call_sweep()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'chat_call_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'chat_call_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_call_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    -- Not silent in effect: with no successful sweep, passes are refused once a call is 3 minutes old (CC003).
    RAISE WARNING '_chat_call_call_sweep: vault config missing (url: %, secret: %, jwt: %), skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := '{"mode":"sweep"}'::jsonb,
    timeout_milliseconds := 50000);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_call_sweep() FROM PUBLIC, anon, authenticated;

-- Every minute, only when there is work: an idle system makes no edge-function invocation at all.
CREATE OR REPLACE FUNCTION public.chat_call_sweep_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public._chat_call_has_work() THEN
    PERFORM public._chat_call_call_sweep();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('chat_call_sweep')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'chat_call_sweep');
    PERFORM cron.schedule('chat_call_sweep', '* * * * *', $job$ SELECT public.chat_call_sweep_tick(); $job$);
  END IF;
END $$;

-- ============================================================================
-- 6. Realtime: chat_calls only, after its policy exists. REPLICA IDENTITY stays DEFAULT.
-- ============================================================================
DO $realtime$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_calls') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_calls;
  END IF;
END;
$realtime$;

-- ============================================================================
-- 7. Deploy-time assertions
-- ============================================================================
DO $assert$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chat_calls', 'chat_call_passes', 'chat_call_seen', 'chat_call_watch', 'chat_call_meter',
                           'chat_call_sweep_state', 'chat_call_settings', 'chat_call_allow'] LOOP
    IF has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || t, 'DELETE')
       OR has_table_privilege('anon', 'public.' || t, 'SELECT')
       OR (t <> 'chat_calls' AND has_table_privilege('authenticated', 'public.' || t, 'SELECT')) THEN
      RAISE EXCEPTION 'P1711: a client role holds a forbidden privilege on public.%', t;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = ('public.' || t)::regclass) THEN
      RAISE EXCEPTION 'P1711: RLS is not enabled on public.%', t;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_publication_tables
              WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
                AND tablename IN ('chat_call_passes', 'chat_call_seen', 'chat_call_watch', 'chat_call_meter',
                                  'chat_call_sweep_state', 'chat_call_settings', 'chat_call_allow')) THEN
    RAISE EXCEPTION 'P1711: an unpublished call table is in the realtime publication';
  END IF;
END;
$assert$;
