-- P1711 call ringing, review round 1 (server findings).
--
-- client-safe: every REVOKE is on a function this file re-creates, followed by the same grants it had before (internal
-- helpers stay ungranted); no signature or return type changes. Call lines exist only once calls ship, with this client.
--
-- diffed against:
--   20261125112703_p1711_call_ringing.sql   (_chat_call_end, chat_call_ring, chat_call_respond, chat_call_sweep_begin,
--                                            chat_call_sweep_call)
--   20261019203000_p1512_clarity_chat.sql   (edit_chat_message, delete_chat_message)
--
-- What changes:
--   * M1: a call line cannot be edited or deleted. The caller is the author of every direct call line, so an edit could
--     turn "Missed call" into "Incoming call · 59 min"; a group starter's edit or delete kept a "started a call" line
--     that _chat_call_end can no longer find.
--   * M2: in an answered direct call, the alone rule waits until 2 minutes after the answer, as the empty rule does, so
--     a caller whose tab is hidden when the other person answers is not hung up before connecting.
--   * M3: chat_call_respond refuses a person who is not in the call before taking the account-wide call lock.
--   * M4: chat_call_sweep_begin ends rings past their deadline itself (no call engine is involved in a ringing call),
--     and leaves ringing calls out of the list the sweep sends to the engine.
--   * L1: a busy call is decided before its row is written, and the row is written already ended, so the person called
--     never receives a ringing call that ends at once.
--   * L2: the caller's cancel that crosses the answer hangs the call up instead of being refused.
--   * L3: a call line takes the clock time it is written, not its transaction's start.
--   * Codex 16 / L8: removing a group call's unjoined start line moves the chat's last_message_at back to its latest
--     remaining message.

-- ============================================================================
-- 1. The call line, written for an ended call (split out of _chat_call_end so a busy call can be written ended)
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
        UPDATE public.chat_conversations cv
           SET last_message_at = COALESCE((SELECT max(m.created_at) FROM public.chat_messages m
                                            WHERE m.conversation_id = c.conversation_id), cv.last_message_at)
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
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
  VALUES (c.conversation_id, v_author,
          jsonb_build_object('o', v_out, 's', v_secs, 'v', c.video, 'c', c.id)::text, 'message', v_skind,
          clock_timestamp());
  UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_write_line(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_call_end(p_call uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_calls SET ended_at = now(), end_reason = p_reason
   WHERE id = p_call AND ended_at IS NULL;
  IF FOUND THEN
    PERFORM public._chat_call_write_line(p_call);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_end(uuid, text) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. M1: call lines cannot be edited or deleted (bodies copied from p1512; only the system_kind check is new)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.edit_chat_message(p_message uuid, p_body text)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_msg  public.chat_messages;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = p_message AND m.author_id = v_uid AND m.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread') THEN
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_assert_can_post(v_msg.conversation_id, v_uid);
  IF v_msg.created_at < public._chat_access_since(v_msg.conversation_id, v_uid) THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;

  v_body := NULLIF(btrim(COALESCE(p_body, '')), '');
  IF v_body IS NULL AND v_msg.attachment_id IS NULL AND v_msg.forward_snapshot IS NULL THEN
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_messages m SET body = v_body, edited_at = now()
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_chat_message(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_chat_message(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_chat_message(p_message uuid)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.chat_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = p_message AND m.author_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread') THEN
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  IF v_msg.deleted_at IS NOT NULL THEN
    RETURN v_msg;
  END IF;
  UPDATE public.chat_messages m
     SET body = NULL, deleted_at = now(),
         attachment_kind = NULL, attachment_id = NULL,
         forward_snapshot = NULL, forward_author_id = NULL
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_chat_message(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_chat_message(uuid) TO authenticated;

-- ============================================================================
-- 3. Ringing: L1, busy decided before the row is written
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
BEGIN
  v_sess := public._chat_call_my_session();
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT x.id, x.kind, x.dm_user_a, x.dm_user_b INTO cv FROM public.chat_conversations x WHERE x.id = p_conversation;
  IF cv.id IS NULL OR cv.kind <> 'dm' OR v_uid NOT IN (cv.dm_user_a, cv.dm_user_b) THEN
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

-- ============================================================================
-- 4. Responding: M3, refused before the lock; L2, the caller's cancel after the answer hangs up
-- ============================================================================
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
  IF c.id IS NULL OR cv.id IS NULL OR cv.kind <> 'dm' OR v_uid NOT IN (cv.dm_user_a, cv.dm_user_b) THEN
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

-- ============================================================================
-- 5. The sweep's start step: M4, rings past their deadline end here, and ringing calls are not sent to the engine
-- ============================================================================
CREATE OR REPLACE FUNCTION public.chat_call_sweep_begin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease uuid;
  v_work  boolean;
  r       record;
BEGIN
  v_work := public._chat_call_has_work();
  UPDATE public.chat_call_sweep_state
     SET lease_id = gen_random_uuid(), lease_until = now() + interval '55 seconds', last_run_at = now()
   WHERE id AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lease_id INTO v_lease;
  IF v_lease IS NULL THEN
    RETURN jsonb_build_object('lease', NULL);
  END IF;
  FOR r IN SELECT c.id FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes' LOOP
    PERFORM public._chat_call_end(r.id, 'hour');
  END LOOP;
  -- M4: a ring past its deadline ends as missed here, with no engine call; the pass lock first, so an answer that
  -- committed while this run waited is seen by the next statement and its call is left alone.
  IF EXISTS (SELECT 1 FROM public.chat_calls c
              WHERE c.ended_at IS NULL AND c.answered_at IS NULL AND c.ring_until <= now()) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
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

-- ============================================================================
-- 6. The sweep, per call: M2 (copied from the ringing migration; only the alone rule's answer wait is new)
-- ============================================================================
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
  v_dm       boolean;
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
    IF v_ok AND EXISTS (SELECT 1 FROM public.chat_call_seen s
                         WHERE s.user_id = v_uid
                           AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')
                         HAVING COALESCE(sum(s.minutes_credited), 0) >= l.person_minutes
                             OR COALESCE(sum(s.mb_credited), 0) >= l.person_mb) THEN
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
  -- P1711 D25: the people count for the Join bar, written only when it changed.
  UPDATE public.chat_calls x SET people = v_people WHERE x.id = p_call AND x.people IS DISTINCT FROM v_people;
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
        AND COALESCE(c.answered_at, c.started_at) < now() - interval '2 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes') THEN
    v_end := CASE WHEN v_dm THEN 'hung_up' ELSE 'empty' END;
  -- P1711 D23: in an answered direct call, the other person gone from the engine for a minute is a hang-up; D4's
  -- 5-minute alone rule stays for groups.
  ELSIF v_alone IS NOT NULL
        AND v_alone <= now() - (CASE WHEN v_dm THEN interval '60 seconds' ELSE interval '5 minutes' END)
        -- round 1 (M2): never within 2 minutes of the answer, as the empty rule; a caller whose tab was hidden when the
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
