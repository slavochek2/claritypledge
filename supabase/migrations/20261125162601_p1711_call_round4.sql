-- P1711 review round 3 (Gemini 1, Gemini 3, Opus 9). Redefines four functions, each copied from its latest definition
-- (_chat_call_write_line, chat_call_ring and chat_call_sweep_begin from 20261125153606, chat_call_respond from
-- 20261125151453):
--   _chat_call_write_line never moves a chat's last_message_at back past a message sent at the same moment.
--   chat_call_ring and chat_call_respond check membership NULL-safe (a chat with one side erased passes nobody else).
--   chat_call_sweep_begin ends hour-overdue calls only under the pass lock, like overdue rings.

-- diffed against: 20261125153606_p1711_call_round3.sql, 20261125151453_p1711_call_ringing_round1.sql
-- client-safe: every REVOKE is on a function this file re-creates, followed by the same grants it had before (internal
-- helpers stay ungranted); no signature or return type changes. Call lines exist only once calls ship, with this client.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._chat_call_write_line(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c        record;
  v_kind   text;
  v_out    text;
  v_secs   integer;
  v_skind  text;
  v_author uuid;
  v_now    timestamptz;
BEGIN
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NULL OR c.conversation_id IS NULL THEN
    RETURN; -- not ended, or the chat is gone: no line
  END IF;
  SELECT cv.kind INTO v_kind FROM public.chat_conversations cv WHERE cv.id = c.conversation_id;
  IF v_kind IS NULL THEN
    RETURN;
  END IF;

  IF v_kind = 'dm' THEN
    v_author := c.started_by; -- the caller, so the caller's own lines never count as unread for them
    IF c.answered_at IS NOT NULL THEN
      v_out := 'answered';
      v_secs := GREATEST(0, floor(extract(epoch FROM c.ended_at - c.answered_at))::integer);
      v_skind := 'call';
    ELSE
      v_out := CASE WHEN c.end_reason IN ('declined', 'cancelled', 'busy') THEN c.end_reason ELSE 'missed' END;
      v_secs := 0;
      v_skind := CASE WHEN v_out = 'declined' THEN 'call' ELSE 'call_unread' END;
    END IF;
  ELSE
    -- A group or event call that nobody ever connected to leaves no trace: no end line, and its start line goes.
    -- The start line cannot be edited or deleted (round 1, M1), so its body still matches exactly.
    IF NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id) THEN
      DELETE FROM public.chat_messages m
       WHERE m.conversation_id = c.conversation_id AND m.system_kind = 'call_unread'
         AND m.created_at >= c.started_at - interval '1 minute'
         AND m.body = jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', c.id)::text;
      IF FOUND THEN
        -- Codex 16 / L8: the start line had moved the chat up every member's list; move it back.
        -- Review round 2 (Opus 2): the chat row is locked first, so a message being sent at this moment either commits
        -- before the read below (and is counted) or writes its own time after this one.
        PERFORM 1 FROM public.chat_conversations cv WHERE cv.id = c.conversation_id FOR UPDATE;
        UPDATE public.chat_conversations cv
           SET last_message_at = (SELECT max(m.created_at) FROM public.chat_messages m
                                   WHERE m.conversation_id = c.conversation_id) -- NULL when none remain, as a new chat
         WHERE cv.id = c.conversation_id;
      END IF;
      RETURN;
    END IF;
    v_author := NULL;
    v_out := 'ended';
    v_secs := GREATEST(0, floor(extract(epoch FROM c.ended_at - c.started_at))::integer);
    v_skind := 'call';
  END IF;

  -- L3: the clock time, as forward_chat_message does; a sweep batch's transaction can start well before this line.
  -- Review round 2 (Gemini 3): one clock reading, so the chat's last_message_at equals the line's created_at.
  v_now := clock_timestamp();
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
  VALUES (c.conversation_id, v_author,
          jsonb_build_object('o', v_out, 's', v_secs, 'v', c.video, 'c', c.id)::text, 'message', v_skind,
          v_now);
  -- Review round 3 (Gemini 3): a message sent at this moment may already have moved the chat later; never move it back.
  UPDATE public.chat_conversations cv SET last_message_at = GREATEST(COALESCE(cv.last_message_at, v_now), v_now)
   WHERE cv.id = c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_write_line(uuid) FROM PUBLIC, anon, authenticated;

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

  IF (SELECT count(*) FROM public.chat_calls x
       WHERE x.started_by = v_uid AND x.started_at > now() - interval '5 minutes') >= l.passes_per_5min
     -- Review round 2 (Codex 9): D17 applies the pass function's own per-person rate before ringing, so a caller whose
     -- passes are used up is refused here, not after the other person has answered.
     OR (SELECT count(*) FROM public.chat_call_passes p
          WHERE p.user_id = v_uid AND p.issued_at > now() - interval '5 minutes') >= l.passes_per_5min
     OR (SELECT count(*) FROM public.chat_calls x
       WHERE x.started_by = v_uid AND x.conversation_id = p_conversation AND x.answered_at IS NULL
         AND x.started_at > now() - interval '15 minutes') >= 3 THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007';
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

CREATE OR REPLACE FUNCTION public.chat_call_respond(p_call uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := (SELECT auth.uid());
  v_sess   uuid;
  l        record;
  c        record;
  cv       record;
  v_callee boolean;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('ringing', 'accept', 'decline', 'cancel', 'expire', 'hang_up') THEN
    RAISE EXCEPTION 'calls: unknown action' USING ERRCODE = '22023';
  END IF;
  v_sess := public._chat_call_my_session();
  SELECT * INTO l FROM public._chat_call_limits();

  -- M3: who may act is decided without the account-wide lock, so a person in no call never waits on it or holds it up.
  -- A call's chat and its two people never change, so the check stays true once the lock is taken.
  SELECT x.id, x.conversation_id INTO c FROM public.chat_calls x WHERE x.id = p_call;
  SELECT y.id, y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  -- Not found, a group or event call, or not one of its two people: one refusal, so nothing is learned.
  -- Review round 3 (Opus 9): NULL-safe membership (see chat_call_ring).
  IF c.id IS NULL OR cv.id IS NULL OR cv.kind <> 'dm'
     OR NOT (COALESCE(v_uid = cv.dm_user_a, false) OR COALESCE(v_uid = cv.dm_user_b, false)) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  IF c.id IS NULL OR c.conversation_id IS DISTINCT FROM cv.id THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  IF c.ended_at IS NOT NULL THEN
    RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'ended');
  END IF;
  v_callee := c.started_by IS DISTINCT FROM v_uid;

  IF c.answered_at IS NULL THEN
    IF p_action = 'ringing' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      UPDATE public.chat_calls x SET rang_at = now() WHERE x.id = c.id AND x.rang_at IS NULL;
    ELSIF p_action = 'accept' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      ELSE
        UPDATE public.chat_calls x SET answered_at = now(), ends_at = now() + make_interval(mins => l.call_minutes)
         WHERE x.id = c.id;
        UPDATE public.chat_call_watch w SET answered_session = v_sess WHERE w.call_id = c.id;
      END IF;
    ELSIF p_action = 'decline' AND v_callee THEN
      PERFORM public._chat_call_end(c.id, 'declined');
    ELSIF p_action = 'cancel' AND NOT v_callee THEN
      PERFORM public._chat_call_end(c.id, 'cancelled');
    ELSIF p_action = 'expire' THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      END IF;
      -- Before the deadline (a fast client clock), nothing changes and the state says so.
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  ELSE
    -- L2: the caller's cancel that crossed the answer (a closed page sends it and reads no reply) means hang up.
    IF p_action = 'hang_up' OR (p_action = 'cancel' AND NOT v_callee) THEN
      PERFORM public._chat_call_end(c.id, 'hung_up');
    ELSIF p_action IN ('ringing', 'expire') THEN
      NULL; -- a late report on an answered call changes nothing
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  END IF;

  RETURN public._chat_call_state(c.id) || jsonb_build_object(
    'status', CASE WHEN (SELECT x.ended_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'ended'
                   WHEN (SELECT x.answered_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'answered'
                   ELSE 'ringing' END);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_respond(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_respond(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_begin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease uuid;
  v_work  boolean;
  v_lock  boolean;
  r       record;
BEGIN
  v_work := public._chat_call_has_work();
  -- Review round 2 (Opus 1): every other locker takes the pass lock before a call row, so this step does too, before
  -- the lease row and the hour loop's call rows. Only when either loop has work: an idle run never waits on it.
  v_lock := EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes')
         OR EXISTS (SELECT 1 FROM public.chat_calls c
                     WHERE c.ended_at IS NULL AND c.answered_at IS NULL AND c.ring_until <= now());
  IF v_lock THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  END IF;
  UPDATE public.chat_call_sweep_state
     SET lease_id = gen_random_uuid(), lease_until = now() + interval '55 seconds', last_run_at = now()
   WHERE id AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lease_id INTO v_lease;
  IF v_lease IS NULL THEN
    RETURN jsonb_build_object('lease', NULL);
  END IF;
  -- M4: a ring past its deadline ends as missed here, with no engine call. The pass lock was taken above, so an answer
  -- that committed while this run waited is seen by this statement and its call is left alone. A ring that passed its
  -- deadline after that check waits for the next run.
  -- Review round 3 (Gemini 1): the hour loop runs only under the pass lock too. A call that crossed its hour after the
  -- check above waits for the next run, rather than having its row locked here before the pass lock.
  IF v_lock THEN
    FOR r IN SELECT c.id FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes' LOOP
      PERFORM public._chat_call_end(r.id, 'hour');
    END LOOP;
    FOR r IN SELECT c.id FROM public.chat_calls c
              WHERE c.ended_at IS NULL AND c.answered_at IS NULL AND c.ring_until <= now() LOOP
      PERFORM public._chat_call_end(r.id, 'missed');
    END LOOP;
  END IF;
  RETURN jsonb_build_object(
    'lease', v_lease,
    'engine', v_work,
    -- A ringing direct call has no room: the engine is not asked about it.
    'calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id))
                         FROM public.chat_calls c
                        WHERE c.ended_at IS NULL AND NOT (c.ring_until IS NOT NULL AND c.answered_at IS NULL)),
                      '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_begin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_begin() TO service_role;
