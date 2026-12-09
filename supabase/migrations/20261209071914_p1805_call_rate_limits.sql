-- P1805: the "too many" call limits fit normal use, and a refused ring says when it clears.
-- Spec: features/p1805_call_too_many_tries_dead_end.md (S1 to S3).
--
-- diffed against: 20261125162601_p1711_call_round4.sql (chat_call_ring, its latest definition)
--                 20261202163238_p1746_fix_call_pass_unassigned_event.sql (chat_call_issue_pass, its latest definition)
-- client-safe: both functions keep their signatures, grants and return shapes; only the CC007 refusal changes (when it
--   fires, and a DETAIL carrying whole seconds). A deployed client reads only the error code, so it is unaffected.
--
-- What changes (every other line of both bodies is the committed one):
--   S1  The ring's unanswered rule counts the caller's unanswered rings in this chat (any end without an answer:
--       missed, declined, cancelled, busy; each shows the person called a "Missed call") since the later of 15 minutes
--       ago and the latest answered call in the chat, whoever started it. 5 are let through, the 6th is refused (was 3,
--       and it never reset).
--   S2  The per-person rate counts DIFFERENT calls (call ids this person started or got a pass for in the last 5
--       minutes), so a pass for a call already in that set is free: Rejoin, a reload, a lost connection, a takeover.
--       The ceiling stays _chat_call_limits().passes_per_5min (6). A backstop of 12 passes in 5 minutes counts every
--       pass. The ring applies both before ringing (P1711 D17).
--   S3  The ring's CC007 carries, as DETAIL, the whole seconds until every tripped count is back under its line.
--       The pass function raises CC007 with the same DETAIL; call-pass reads only the code, so nothing reaches a client.
--
-- _chat_call_limits() is NOT changed (its RETURNS TABLE shape would need a DROP); the new numbers live in
-- _chat_call_rate_limits(), and the counting in _chat_call_rate_retry(), both read by the two functions.
-- Revert: re-create chat_call_ring and chat_call_issue_pass from the two files above, then drop the two helpers.

-- ============================================================================
-- 1. The new limits, in one place.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_rate_limits()
RETURNS TABLE (unanswered_rings integer, ring_window interval, passes_all_per_5min integer)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT 5, interval '15 minutes', 12;
$$;
REVOKE ALL ON FUNCTION public._chat_call_rate_limits() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. The counting. NULL when nothing refuses; otherwise the whole seconds (at least 1) until every count that refuses
--    is back under its line. Called with the pass lock held (both callers take it first).
--    p_call:          the running call this request would join (a pass), or NULL (a ring, or a pass that starts a call);
--                     it is left out of the different-calls count, so joining it again is free.
--    p_conversation:  read only for a ring (p_ring), for the unanswered rule.
--    A count of N against ceiling L (refused while N >= L) drops below L when its (N-L+1)-th oldest item leaves its
--    window: OFFSET N-L in ascending order.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_rate_retry(p_uid uuid, p_conversation uuid, p_call uuid, p_ring boolean)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  l       record;
  r       record;
  v_n     integer;
  v_at    timestamptz;
  v_clear timestamptz;
  v_since timestamptz;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT * INTO r FROM public._chat_call_rate_limits();

  -- S2: different calls in the last 5 minutes, each dated by its latest start or pass, the call being joined left out.
  SELECT count(*) INTO v_n
    FROM (SELECT t.id FROM (
            SELECT p.call_id AS id FROM public.chat_call_passes p
             WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
            UNION
            SELECT c.id FROM public.chat_calls c
             WHERE c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
           WHERE t.id IS DISTINCT FROM p_call) d;
  IF v_n >= l.passes_per_5min THEN
    SELECT d.at INTO v_at
      FROM (SELECT t.id, max(t.at) AS at FROM (
              SELECT p.call_id AS id, p.issued_at AS at FROM public.chat_call_passes p
               WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
              UNION ALL
              SELECT c.id, c.started_at FROM public.chat_calls c
               WHERE c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
             WHERE t.id IS DISTINCT FROM p_call
             GROUP BY t.id) d
     ORDER BY d.at
     OFFSET v_n - l.passes_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S2 backstop: every pass in the last 5 minutes, rejoins included.
  SELECT count(*) INTO v_n FROM public.chat_call_passes p
   WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes';
  IF v_n >= r.passes_all_per_5min THEN
    SELECT p.issued_at INTO v_at FROM public.chat_call_passes p
     WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
     ORDER BY p.issued_at
     OFFSET v_n - r.passes_all_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S1 (ring only): this caller's unanswered rings in this chat since the later of the window's start and the chat's
  -- latest answered call. Only an answer resets it; a call-back that is missed, declined or busy does not.
  IF p_ring THEN
    v_since := GREATEST(now() - r.ring_window,
                        COALESCE((SELECT max(c.answered_at) FROM public.chat_calls c
                                   WHERE c.conversation_id = p_conversation AND c.answered_at IS NOT NULL),
                                 '-infinity'::timestamptz));
    SELECT count(*) INTO v_n FROM public.chat_calls c
     WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
       AND c.started_at > v_since;
    IF v_n >= r.unanswered_rings THEN
      SELECT c.started_at INTO v_at FROM public.chat_calls c
       WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
         AND c.started_at > v_since
       ORDER BY c.started_at
       OFFSET v_n - r.unanswered_rings LIMIT 1;
      v_clear := GREATEST(v_clear, v_at + r.ring_window);
    END IF;
  END IF;

  IF v_clear IS NULL THEN
    RETURN NULL;
  END IF;
  -- Rounded up, plus one second, never below 1: a press at the end of the wait is let through.
  RETURN GREATEST(1, ceil(extract(epoch FROM (v_clear - now())))::integer + 1);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_rate_retry(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. chat_call_ring: the three CC007 counts become one call to the helper (S1, S2, S3).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.chat_call_ring(p_conversation uuid, p_video boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := (SELECT auth.uid());
  v_sess  uuid;
  l       record;
  cv      record;
  v_other uuid;
  c       record;
  v_meter record;
  v_call  uuid;
  v_busy  boolean;
  v_retry integer;
BEGIN
  v_sess := public._chat_call_my_session();
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT x.id, x.kind, x.dm_user_a, x.dm_user_b INTO cv FROM public.chat_conversations x WHERE x.id = p_conversation;
  -- Review round 3 (Opus 9): NOT IN is NULL, not true, when one side of the chat was erased; the check is written
  -- NULL-safe, so only the two people of the chat pass it.
  IF cv.id IS NULL OR cv.kind <> 'dm'
     OR NOT (COALESCE(v_uid = cv.dm_user_a, false) OR COALESCE(v_uid = cv.dm_user_b, false)) THEN
    RAISE EXCEPTION 'calls: not a direct chat' USING ERRCODE = 'CC010';
  END IF;
  v_other := CASE WHEN cv.dm_user_a = v_uid THEN cv.dm_user_b ELSE cv.dm_user_a END;

  -- The caller's own refusals keep their existing codes (raises 42501 or 55000, then CC001).
  PERFORM public.chat_call_check_join(v_uid, p_conversation);
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
    RAISE EXCEPTION 'calls: not open' USING ERRCODE = 'CC001';
  END IF;
  -- A person not offered calls is never rung: no row, so no event reaches them.
  IF NOT public._chat_call_may(v_other, p_conversation) THEN
    RAISE EXCEPTION 'calls: callee unavailable' USING ERRCODE = 'CC011';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));

  -- The pass function's refusals that apply before any media.
  -- The pass function's two sweep checks, unchanged: the sweep is what ends a ringing call at its deadline.
  IF EXISTS (SELECT 1 FROM public.chat_calls x WHERE x.ended_at IS NULL AND x.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  IF COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.idle_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  SELECT m.minutes, m.mb INTO v_meter FROM public.chat_call_meter m WHERE m.month = public._chat_call_month();
  IF COALESCE(v_meter.minutes, 0) >= l.month_minutes OR COALESCE(v_meter.mb, 0) >= l.month_mb THEN
    RAISE EXCEPTION 'calls: month used' USING ERRCODE = 'CC002';
  END IF;
  IF (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = v_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_minutes
     OR (SELECT COALESCE(sum(s.mb_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = v_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_mb THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;

  -- This chat's unended call, if any.
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.conversation_id = p_conversation AND x.ended_at IS NULL FOR UPDATE;
  IF c.id IS NOT NULL THEN
    IF c.answered_at IS NOT NULL THEN
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'answered');
    ELSIF now() < c.ring_until AND c.started_by = v_other THEN
      -- Both pressed Call: the second press answers the first call.
      UPDATE public.chat_calls x SET answered_at = now(), ends_at = now() + make_interval(mins => l.call_minutes)
       WHERE x.id = c.id;
      UPDATE public.chat_call_watch w SET answered_session = v_sess WHERE w.call_id = c.id;
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'answered');
    ELSIF now() < c.ring_until THEN
      -- The caller pressed again while it rings: the same call.
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'ringing');
    ELSE
      PERFORM public._chat_call_end(c.id, 'missed');
    END IF;
  END IF;

  -- P1805: the per-person rate (different calls, and every pass) and the unanswered rule in this chat, with the wait
  -- until all of them clear as DETAIL in whole seconds (S3). Review round 2 (Codex 9) of P1711 still holds: the pass
  -- function's own rate is applied before ringing, so a caller out of passes is refused here, not after the answer.
  v_retry := public._chat_call_rate_retry(v_uid, p_conversation, NULL, true);
  IF v_retry IS NOT NULL THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007', DETAIL = v_retry::text;
  END IF;

  -- The person called is being rung in another direct chat, or is ringing someone: busy. L1: decided before the row is
  -- written, and the row is written already ended, so no ringing call is ever published for it.
  v_busy := EXISTS (SELECT 1 FROM public.chat_calls x
                      JOIN public.chat_conversations y ON y.id = x.conversation_id AND y.kind = 'dm'
                     WHERE x.ended_at IS NULL AND x.answered_at IS NULL AND x.ring_until > now()
                       AND v_other IN (y.dm_user_a, y.dm_user_b));

  INSERT INTO public.chat_calls (conversation_id, ends_at, started_by, video, ring_until, ended_at, end_reason)
  VALUES (p_conversation, now() + make_interval(mins => l.call_minutes), v_uid, COALESCE(p_video, false),
          now() + interval '45 seconds',
          CASE WHEN v_busy THEN now() END, CASE WHEN v_busy THEN 'busy' END)
  RETURNING id INTO v_call;

  IF v_busy THEN
    PERFORM public._chat_call_write_line(v_call);
    RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'busy');
  END IF;

  INSERT INTO public.chat_call_watch (call_id) VALUES (v_call);
  RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'ringing');
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_ring(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_ring(uuid, boolean) TO authenticated;

-- ============================================================================
-- 4. chat_call_issue_pass: the CC007 check moves after the running-call lookup (it needs the call id to tell a rejoin)
--    and before every write (the event meeting's ends_at sync below it).
-- ============================================================================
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
  v_is_event_meeting boolean := false;
  v_open_at          timestamptz;
  v_close_at         timestamptz;
  v_cap              integer;
  v_new_ends         timestamptz;
  v_dm               record;
  v_retry            integer;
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

  IF (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_minutes THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;
  -- The data share too (10% of the month's data), counted as the data this person received.
  IF (SELECT COALESCE(sum(s.mb_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_mb THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;

  SELECT cv.kind, cv.event_id INTO v_kind, v_event_id
    FROM public.chat_conversations cv WHERE cv.id = p_conversation;
  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;

  -- P1805 S2: the per-person rate counts different calls, so a pass for the running call this person already started
  -- or joined in the last 5 minutes is free against it; the 12-pass backstop still counts it. Before any write below.
  v_retry := public._chat_call_rate_retry(p_uid, p_conversation, v_call, false);
  IF v_retry IS NOT NULL THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007', DETAIL = v_retry::text;
  END IF;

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
      v_close_at := CASE
        WHEN v_event.duration_minutes IS NOT NULL AND v_event.duration_minutes > 0 THEN
          LEAST(
            v_event.datetime + make_interval(mins => v_event.duration_minutes) + l.event_grace_after,
            v_event.datetime + l.event_max_duration
          )
        ELSE
          v_event.datetime + l.event_max_duration
      END;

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
      ELSE now() + make_interval(mins => l.call_minutes)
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
    'room_cap', v_cap
  );
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) TO service_role;

-- Grants are as written (the P1711 pattern): helpers reachable by no client role, the ring by authenticated, the pass
-- by service_role only.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public._chat_call_rate_retry(uuid, uuid, uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._chat_call_rate_retry(uuid, uuid, uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._chat_call_rate_limits()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._chat_call_rate_limits()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.chat_call_issue_pass(uuid, uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.chat_call_issue_pass(uuid, uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.chat_call_ring(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.chat_call_ring(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.chat_call_issue_pass(uuid, uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1805: call function grants are not as written';
  END IF;
END;
$$;
