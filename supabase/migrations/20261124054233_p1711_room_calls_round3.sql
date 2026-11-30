-- P1711 round-3 review fixes (Gemini, GLM and an Opus adversary on 20261124031404 + 20261124035050), and the client's
-- "may I call here" read.
--   * A deleted chat (a host deleting an event, an organisation deleted) no longer deletes its calls: the chat link is
--     cleared instead. The call's accounting (passes, connections) survives, the sweep sees the call still running,
--     everyone in it fails the join check and is removed at the next run, and the empty rule ends it.
--   * One pass decision at a time across the account (was per chat); the sweep takes the same lock per call.
--   * The account line counts people once (DISTINCT), not once per call they hold a pass in.
--   * The per-person month start is compared in UTC whatever the session time zone.
--   * The size window covers one missed sweep run (3 minutes).
--   * An idle failing sweep retries every 4 minutes, not every minute.
--   * A call 2 minutes past its hour is ended at sweep begin, without the engine.
--   * Only a pass for someone other than the person present holds the alone end off.
--   * A pass whose engine room could not be made is handed back (chat_call_refund_pass): it no longer counts against
--     the person's rate, and a call that existed only for it is ended at once.
--   * The issued pass returns its id (pass_id) for that refund.
--   * A sweep of a call that is already ended reports no end of its own (end is null; already_ended carries the reason).
--   * Deploy-time assertions also cover EXECUTE on every call function.
--
-- diffed against: 20261124035050_p1711_room_calls_review_fixes.sql (_chat_call_people, _chat_call_has_work,
--   chat_call_issue_pass, chat_call_sweep_call: each redefined here from that file's body by counted replacement) and
--   20261124031404_p1711_room_calls.sql (chat_call_sweep_begin, chat_calls' conversation_id foreign key).
-- client-safe: chat_calls.conversation_id becomes nullable, but the only client read is chat_calls' SELECT policy,
--   which admits a row only when conversation_id is in the reader's own chats, so a client never sees a NULL. One new
--   function is granted to authenticated (chat_call_offered, caller-scoped, read-only); every other function changed
--   here is granted to service_role or to no role (the REVOKE lines re-state the existing grants). No deployed client
--   calls any of them.

-- ============================================================================
-- 1. A deleted chat clears the call's link instead of deleting the call.
-- ============================================================================
ALTER TABLE public.chat_calls ALTER COLUMN conversation_id DROP NOT NULL;
ALTER TABLE public.chat_calls DROP CONSTRAINT IF EXISTS chat_calls_conversation_id_fkey;
ALTER TABLE public.chat_calls ADD CONSTRAINT chat_calls_conversation_id_fkey
  FOREIGN KEY (conversation_id) REFERENCES public.chat_conversations(id) ON DELETE SET NULL;

-- ============================================================================
-- 2. Redefined functions
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_people(p_call uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.user_id FROM public.chat_call_seen s
   WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.last_seen > now() - interval '3 minutes'
  UNION
  SELECT p.user_id FROM public.chat_call_passes p
   WHERE p.call_id = p_call AND p.issued_at > now() - interval '5 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_people(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_call_has_work()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at > now() - interval '15 minutes')
      OR EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.issued_at > now() - interval '15 minutes')
      -- Idle: a full engine sweep whenever the last success is 14 minutes old. It reaps a room that a reconnect recreated
      -- after the 15-minute window, and it keeps the sweep's health proven while no call runs (D3 refuses after 20).
      -- r3: and only when the last ATTEMPT is 4 minutes old too, so a failing idle sweep retries every 4 minutes, not
      -- every minute, and still recovers inside the 20-minute idle stale window (a running call or a recent pass still
      -- sweeps every minute through the clauses above).
      OR (COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - interval '14 minutes'
          AND COALESCE((SELECT st.last_run_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - interval '4 minutes');
$$;
REVOKE ALL ON FUNCTION public._chat_call_has_work() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_begin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease uuid;
  v_work  boolean;
BEGIN
  -- r3: whether the engine is needed is read BEFORE this run stamps last_run_at, which the idle rule reads.
  v_work := public._chat_call_has_work();
  UPDATE public.chat_call_sweep_state
     SET lease_id = gen_random_uuid(), lease_until = now() + interval '55 seconds', last_run_at = now()
   WHERE id AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lease_id INTO v_lease;
  IF v_lease IS NULL THEN
    RETURN jsonb_build_object('lease', NULL);
  END IF;
  -- r3: the hour end needs no engine. A call 2 minutes past its hour (its own run could not list the room) is ended
  -- here, so one room the engine cannot list never keeps a call running; the orphan step then deletes its room.
  UPDATE public.chat_calls c SET ended_at = now(), end_reason = 'hour'
   WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes';
  RETURN jsonb_build_object(
    'lease', v_lease,
    'engine', v_work,
    'calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id))
                         FROM public.chat_calls c WHERE c.ended_at IS NULL), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_begin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_begin() TO service_role;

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
  v_pass  bigint;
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

  IF (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_minutes THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;
  -- The data share too (10% of the month's data), counted as the data this person received.
  IF (SELECT COALESCE(sum(s.mb_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_mb THEN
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

  SELECT count(DISTINCT x.user_id) INTO v_n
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

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id) VALUES (v_call, p_uid, p_session)
  RETURNING id INTO v_pass;

  RETURN jsonb_build_object('call_id', v_call, 'started_at', v_start, 'ends_at', v_ends, 'pass_id', v_pass);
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
  v_empty    timestamptz;
  v_min_add  integer := 0;
  v_mb_add   numeric := 0;
  r          record;
  v_total    integer;
BEGIN
  PERFORM public._chat_call_assert_lease(p_lease);
  -- r3: the pass lock, so a pass cannot commit for a call this run is ending.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT cc.* INTO c FROM public.chat_calls cc WHERE cc.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NOT NULL THEN
    -- r3: nothing was ended by THIS run, so `end` is null (the run's count stays true); a leftover room is deleted by
    -- the orphan step, which treats every room without a running call as an orphan.
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', NULL, 'already_ended', COALESCE(c.end_reason, 'gone'));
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
  ELSIF v_alone IS NOT NULL AND v_alone <= now() - interval '5 minutes'
        -- r3: only a pass for someone OTHER than the person present holds the alone end off.
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes'
                           AND pa.user_id NOT IN (SELECT s.user_id FROM public.chat_call_seen s
                                                   WHERE s.call_id = p_call AND s.gone_at IS NULL)) THEN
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

-- A pass whose engine room could not be made: delete it (it no longer counts against the person's rate) and, when the
-- call existed only for it (no other pass, nobody ever seen), end the call at once rather than after the empty rule.
CREATE OR REPLACE FUNCTION public.chat_call_refund_pass(p_pass bigint, p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_call uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  DELETE FROM public.chat_call_passes p
   WHERE p.id = p_pass AND p.user_id = p_uid AND p.issued_at > now() - interval '2 minutes'
  RETURNING p.call_id INTO v_call;
  IF v_call IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = v_call)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = v_call) THEN
    PERFORM public._chat_call_end(v_call, 'empty');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_refund_pass(bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_refund_pass(bigint, uuid) TO service_role;

-- ============================================================================
-- 3. May the signed-in person start or join a call in this chat? (the client's call control)
-- ============================================================================
-- Caller-scoped (auth.uid(), no uid argument): it says only whether THIS person may call here, which the pass
-- function would also tell them. The pass function still decides every join; this read grants nothing.
CREATE OR REPLACE FUNCTION public.chat_call_offered(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR p_conversation IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    -- Access, blocks and the chat's switch: the one rule, called. Any refusal means no call control.
    PERFORM public.chat_call_check_join(v_uid, p_conversation);
  EXCEPTION WHEN OTHERS THEN
    RETURN false;
  END;
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_offered(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_offered(uuid) TO authenticated;

-- ============================================================================
-- 4. Deploy-time assertions
-- ============================================================================
DO $assert$
DECLARE
  f text;
  r record;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._chat_call_assert_lease(uuid)', 'public._chat_call_call_sweep()', 'public._chat_call_end(uuid, text)',
    'public._chat_call_has_work()', 'public._chat_call_limits()', 'public._chat_call_month()',
    'public._chat_call_people(uuid)', 'public.chat_call_check_join(uuid, uuid)', 'public.chat_call_health()',
    'public.chat_call_issue_pass(uuid, uuid, uuid)', 'public.chat_call_refund_pass(bigint, uuid)',
    'public.chat_call_sweep_begin()', 'public.chat_call_sweep_call(uuid, uuid, boolean, jsonb)',
    'public.chat_call_sweep_finish(uuid, boolean)', 'public.chat_call_sweep_running(uuid, uuid[])',
    'public.chat_call_sweep_tick()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1711 r3: a client role may execute %', f;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.chat_call_offered(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.chat_call_offered(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1711 r3: chat_call_offered grants are not as written';
  END IF;
  SELECT c.confdeltype, a.attnotnull INTO r
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
   WHERE c.conrelid = 'public.chat_calls'::regclass AND c.contype = 'f' AND a.attname = 'conversation_id';
  IF r.confdeltype IS DISTINCT FROM 'n' OR r.attnotnull THEN
    RAISE EXCEPTION 'P1711 r3: chat_calls.conversation_id is not nullable ON DELETE SET NULL';
  END IF;
END;
$assert$;
