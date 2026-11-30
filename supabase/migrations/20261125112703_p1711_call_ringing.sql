-- P1711 call experience (D15-D26): a direct call rings before anyone connects to the engine, as in Telegram.
--
-- client-safe: get_my_chats keeps its signature, return type and grants (only its unread count skips `call` lines);
-- every REVOKE is on a function this file creates or re-creates, with the same grants as before. Call lines and the
-- new end reasons appear only once a call happens, and calls ship with the client that renders them (this branch).
--
-- diffed against:
--   20261124031404_p1711_room_calls.sql      (chat_calls, _chat_call_end, _chat_call_people)
--   20261124054233_p1711_room_calls_round3.sql (chat_call_sweep_begin, its bare hour-end UPDATE)
--   20261124060810_p1711_room_calls_round4.sql (chat_call_issue_pass, chat_call_sweep_call, chat_call_refund_pass)
--   20261029180000_p1592_event_transcripts_round_threads.sql (get_my_chats, chat_messages.system_kind CHECK)
--   20261116100000_p1688_call_switch.sql      (chat_call_check_join)
--
-- What changes:
--   * chat_calls gains started_by, video, ring_until, rang_at, answered_at, people, and five end reasons.
--     The answering login session is kept in chat_call_watch, which is not in the realtime publication, so the
--     other person never receives it.
--   * chat_call_ring (client): makes a direct call's row, with no engine room and no pass.
--   * chat_call_respond (client): ringing, accept, decline, cancel, expire, hang_up, under the pass lock.
--   * chat_calls_mine (client): every unended call the person may see, for the incoming card and the Join bar.
--   * chat_call_issue_pass: a direct call is never created here, and a pass needs an answered call.
--   * _chat_call_end writes the call line (D26); every end goes through it, the sweep's hour end included.
--   * chat_call_sweep_call: a ringing call past its deadline ends as missed; an answered direct call with one person
--     alone for 60 seconds ends as hung_up; the people count is written when it changes.
--   * get_my_chats: the unread count skips call lines of kind 'call'.

-- ============================================================================
-- 1. Columns and constraints
-- ============================================================================
ALTER TABLE public.chat_calls
  ADD COLUMN IF NOT EXISTS started_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS video       boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ring_until  timestamptz,
  ADD COLUMN IF NOT EXISTS rang_at     timestamptz,
  ADD COLUMN IF NOT EXISTS answered_at timestamptz,
  ADD COLUMN IF NOT EXISTS people      integer;

ALTER TABLE public.chat_calls DROP CONSTRAINT IF EXISTS chat_calls_end_reason_check;
ALTER TABLE public.chat_calls ADD CONSTRAINT chat_calls_end_reason_check
  CHECK (end_reason IN ('hour', 'alone', 'empty', 'budget', 'declined', 'cancelled', 'missed', 'busy', 'hung_up'));

-- Rings per caller (the rate and the per-callee limit read this).
CREATE INDEX IF NOT EXISTS chat_calls_started_by ON public.chat_calls (started_by, started_at) WHERE started_by IS NOT NULL;

ALTER TABLE public.chat_call_watch ADD COLUMN IF NOT EXISTS answered_session uuid;

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_system_kind_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_system_kind_check
  CHECK (system_kind IS NULL OR system_kind IN ('round_thread', 'outside_rounds', 'call', 'call_unread'));

COMMENT ON COLUMN public.chat_calls.ring_until IS
  'P1711 D19: a direct call''s answer deadline (start + 45 s), owned by the server; null for group and event calls.';

-- ============================================================================
-- 2. Helpers
-- ============================================================================
-- The caller's login session, from the sign-in token, if it still exists and has not expired (the sweep's own test).
CREATE OR REPLACE FUNCTION public._chat_call_my_session()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := (SELECT auth.uid());
  v_session uuid;
BEGIN
  BEGIN
    v_session := NULLIF((SELECT auth.jwt()) ->> 'session_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_session := NULL;
  END;
  IF v_uid IS NULL OR v_session IS NULL
     OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid
                                                    AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'calls: signed out' USING ERRCODE = 'CC009';
  END IF;
  RETURN v_session;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_my_session() FROM PUBLIC, anon, authenticated;

-- Whether a person may be in a call in this chat: the join check (access, blocks, the chat's switch) and the
-- founder-only list. Never raises for those refusals.
CREATE OR REPLACE FUNCTION public._chat_call_may(p_uid uuid, p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_uid IS NULL OR p_conversation IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    PERFORM public.chat_call_check_join(p_uid, p_conversation);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
    RETURN false;
  END;
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = p_uid) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_may(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- What a client is told about a call: the row's public columns plus the server's clock, so the client can measure
-- the deadline against it (D19).
CREATE OR REPLACE FUNCTION public._chat_call_state(p_call uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'call_id', c.id, 'conversation_id', c.conversation_id, 'started_at', c.started_at, 'ends_at', c.ends_at,
    'ended_at', c.ended_at, 'end_reason', c.end_reason, 'started_by', c.started_by, 'video', c.video,
    'ring_until', c.ring_until, 'rang_at', c.rang_at, 'answered_at', c.answered_at, 'people', c.people,
    'server_now', now())
  FROM public.chat_calls c WHERE c.id = p_call;
$$;
REVOKE ALL ON FUNCTION public._chat_call_state(uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. The end, and the call line it writes (D26)
-- ============================================================================
-- Was LANGUAGE sql (base migration); every path that ends a call comes here, so every end writes its line.
CREATE OR REPLACE FUNCTION public._chat_call_end(p_call uuid, p_reason text)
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
  UPDATE public.chat_calls SET ended_at = now(), end_reason = p_reason
   WHERE id = p_call AND ended_at IS NULL
  RETURNING * INTO c;
  IF c.id IS NULL OR c.conversation_id IS NULL THEN
    RETURN; -- already ended, or the chat is gone: no line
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
      v_out := CASE WHEN p_reason IN ('declined', 'cancelled', 'busy') THEN p_reason ELSE 'missed' END;
      v_secs := 0;
      v_skind := CASE WHEN v_out = 'declined' THEN 'call' ELSE 'call_unread' END;
    END IF;
  ELSE
    -- A group or event call that nobody ever connected to leaves no trace: no end line, and its start line goes.
    -- The start line was written by the pass function seconds earlier and has no replies or reactions.
    IF NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id) THEN
      DELETE FROM public.chat_messages m
       WHERE m.conversation_id = c.conversation_id AND m.system_kind = 'call_unread'
         AND m.created_at >= c.started_at - interval '1 minute'
         AND m.body = jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', c.id)::text;
      RETURN;
    END IF;
    v_author := NULL;
    v_out := 'ended';
    v_secs := GREATEST(0, floor(extract(epoch FROM c.ended_at - c.started_at))::integer);
    v_skind := 'call';
  END IF;

  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
  VALUES (c.conversation_id, v_author,
          jsonb_build_object('o', v_out, 's', v_secs, 'v', c.video, 'c', c.id)::text, 'message', v_skind);
  UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_end(uuid, text) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. Ringing (D17)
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

  INSERT INTO public.chat_calls (conversation_id, ends_at, started_by, video, ring_until)
  VALUES (p_conversation, now() + make_interval(mins => l.call_minutes), v_uid, COALESCE(p_video, false),
          now() + interval '45 seconds')
  RETURNING id INTO v_call;
  INSERT INTO public.chat_call_watch (call_id) VALUES (v_call);

  -- The person called is being rung in another direct chat, or is ringing someone: busy, recorded at once.
  IF EXISTS (SELECT 1 FROM public.chat_calls x
               JOIN public.chat_conversations y ON y.id = x.conversation_id AND y.kind = 'dm'
              WHERE x.ended_at IS NULL AND x.answered_at IS NULL AND x.ring_until > now()
                AND x.id <> v_call AND v_other IN (y.dm_user_a, y.dm_user_b)) THEN
    PERFORM public._chat_call_end(v_call, 'busy');
    RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'busy');
  END IF;

  RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'ringing');
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_ring(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_ring(uuid, boolean) TO authenticated;

-- ============================================================================
-- 5. Responding (D16)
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

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  SELECT y.id, y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  -- Not found, a group or event call, or not one of its two people: one refusal, so nothing is learned.
  IF c.id IS NULL OR cv.id IS NULL OR cv.kind <> 'dm' OR v_uid NOT IN (cv.dm_user_a, cv.dm_user_b) THEN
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
    IF p_action = 'hang_up' THEN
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
-- 6. Every unended call I may see (D20)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.chat_calls_mine()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  r     record;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN v_out;
  END IF;
  FOR r IN
    SELECT c.id, c.conversation_id, c.started_by, c.answered_at, c.ring_until
      FROM public.chat_calls c
     WHERE c.ended_at IS NULL
       AND c.conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a)
  LOOP
    IF public._chat_call_may(v_uid, r.conversation_id) THEN
      v_out := v_out || jsonb_build_array(public._chat_call_state(r.id) || jsonb_build_object(
        'caller_name', CASE WHEN r.answered_at IS NULL AND r.started_by IS DISTINCT FROM v_uid
                            THEN (SELECT p.name FROM public.profiles p WHERE p.id = r.started_by) END,
        'caller_avatar_url', CASE WHEN r.answered_at IS NULL AND r.started_by IS DISTINCT FROM v_uid
                            THEN (SELECT p.avatar_url FROM public.profiles p WHERE p.id = r.started_by) END));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('calls', v_out, 'server_now', now());
END;
$$;
REVOKE ALL ON FUNCTION public.chat_calls_mine() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_calls_mine() TO authenticated;

-- ============================================================================
-- 7. Passes: a direct call needs an answer, and the pass function never makes one (D18)
-- ============================================================================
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
  v_kind  text;
  v_dm    record;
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

  SELECT cv.kind INTO v_kind FROM public.chat_conversations cv WHERE cv.id = p_conversation;
  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;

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

  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    IF v_n >= l.people_per_call THEN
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
    INSERT INTO public.chat_calls (conversation_id, ends_at, started_by)
    VALUES (p_conversation, now() + make_interval(mins => l.call_minutes), p_uid)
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

  RETURN jsonb_build_object('call_id', v_call, 'started_at', v_start, 'ends_at', v_ends, 'pass_id', v_pass);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid) TO service_role;

-- The refund after a failed engine step never ends a direct call (D18); a group call is ended as before, and its
-- line is withdrawn because nobody was ever seen in it (_chat_call_end).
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
  SELECT p.call_id INTO v_call FROM public.chat_call_passes p
   WHERE p.id = p_pass AND p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes';
  IF v_call IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_calls c JOIN public.chat_conversations cv ON cv.id = c.conversation_id
              WHERE c.id = v_call AND cv.kind = 'dm') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = v_call AND p.id <> p_pass)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = v_call)
     AND EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.id = v_call AND c.ended_at IS NULL) THEN
    PERFORM public._chat_call_end(v_call, 'empty');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_refund_pass(bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_refund_pass(bigint, uuid) TO service_role;

-- ============================================================================
-- 8. The sweep
-- ============================================================================
-- The start step's hour end now goes through _chat_call_end, so it writes the call line (D26).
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
  RETURN jsonb_build_object(
    'lease', v_lease,
    'engine', v_work,
    'calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id))
                         FROM public.chat_calls c WHERE c.ended_at IS NULL), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_begin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_begin() TO service_role;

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

-- ============================================================================
-- 9. get_my_chats: the unread count skips call lines of kind 'call' (D26)
-- ============================================================================
-- Body unchanged from 20261029180000_p1592_event_transcripts_round_threads.sql apart from the marked line.
DROP FUNCTION IF EXISTS public.get_my_chats();
CREATE OR REPLACE FUNCTION public.get_my_chats()
RETURNS TABLE (
  conversation_id      uuid,
  kind                 text,
  title                text,
  other_id             uuid,
  other_name           text,
  other_slug           text,
  other_avatar_url     text,
  other_avatar_color   text,
  other_deleted        boolean,
  org_id               uuid,
  org_slug             text,
  org_name             text,
  event_id             uuid,
  event_slug           text,
  event_title          text,
  event_datetime       timestamptz,
  owner_first_name     text,
  last_message_id      uuid,
  last_author_id       uuid,
  last_author_name     text,
  last_body            text,
  last_message_kind    text,
  last_message_deleted boolean,
  last_message_at      timestamptz,
  unread_count         integer,
  manual_unread        boolean,
  archived             boolean,
  last_read_at         timestamptz,
  is_partner           boolean,
  members_since        timestamptz,
  can_send             boolean,
  blocked_by_me        boolean,
  last_system_kind     text,
  last_is_transcription boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._chat_ensure_for_user(v_uid);

  RETURN QUERY
  SELECT
    c.id,
    c.kind,
    c.title,
    op.id,
    op.name,
    op.slug,
    op.avatar_url,
    op.avatar_color,
    (c.kind = 'dm' AND op.id IS NULL),
    org.id,
    org.slug,
    org.name,
    ev.id,
    ev.slug,
    ev.title,
    ev.datetime,
    split_part(ow.name, ' ', 1),
    lm.id,
    lm.author_id,
    lm.author_name,
    -- A clarify shows the clarifier's note when there is one, else the copied words from the snapshot;
    -- delete and erase clear both.
    CASE WHEN lm.deleted_at IS NOT NULL THEN 'Message deleted'
         WHEN lm.audio_duration_ms IS NOT NULL THEN 'Voice message'
         WHEN lm.kind = 'clarify' THEN COALESCE(lm.body, lm.forward_snapshot ->> 'body')
         ELSE lm.body END,
    lm.kind,
    (lm.deleted_at IS NOT NULL),
    lm.created_at,
    -- P1545: an EMPTY channel the person has never opened counts unread 1 while it is in their Inbox
    -- (a group always; an event from 24 h before it starts until the grace window after). Opening it
    -- (mark_chat_read) sets last_read_at, which ends it. Real unread messages always win.
    CASE
      WHEN COALESCE(un.n, 0) > 0 THEN un.n
      WHEN lm.id IS NULL AND st.last_read_at IS NULL
           AND (c.kind = 'group'
                OR (c.kind = 'event' AND ev.datetime IS NOT NULL
                    AND now() >= ev.datetime - interval '24 hours'
                    AND now() <= ev.datetime + public.event_grace_interval()))
        THEN 1
      ELSE 0
    END,
    COALESCE(st.manual_unread, false),
    COALESCE(st.archived, false),
    st.last_read_at,
    (c.kind = 'dm' AND op.id IS NOT NULL AND public._chat_shared_reason(v_uid, op.id) = 'partner'),
    NULLIF(mine.since, '-infinity'::timestamptz),
    -- false for a 1:1 once either side has blocked the other (or the other account is gone); the
    -- blocked side only learns "cannot send", never who blocked whom
    (c.kind <> 'dm' OR (op.id IS NOT NULL AND NOT public._chat_blocked_either(v_uid, op.id))),
    (c.kind = 'dm' AND op.id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.chat_blocks b WHERE b.blocker_id = v_uid AND b.blocked_id = op.id)),
    -- P1592: lets the list render a round thread's root post as its title alone and mark a transcription
    lm.system_kind,
    lm.is_transcription
  FROM public._chat_my_conversations(v_uid) mine
  JOIN public.chat_conversations c ON c.id = mine.id
  LEFT JOIN public.chat_member_state st ON st.conversation_id = c.id AND st.profile_id = v_uid
  LEFT JOIN public.profiles op
         ON c.kind = 'dm'
        AND op.id = CASE WHEN c.dm_user_a = v_uid THEN c.dm_user_b ELSE c.dm_user_a END
  LEFT JOIN public.events ev ON ev.id = c.event_id
  LEFT JOIN public.organization org ON org.id = COALESCE(c.org_id, ev.org_id)
  LEFT JOIN public.profiles ow ON ow.id = c.owner_id
  LEFT JOIN LATERAL (
    SELECT m.id, m.author_id, ap.name AS author_name, m.body, m.kind, m.forward_snapshot, m.deleted_at, m.created_at,
           m.audio_duration_ms, m.system_kind, m.is_transcription
      FROM public.chat_messages m
      LEFT JOIN public.profiles ap ON ap.id = m.author_id
     WHERE m.conversation_id = c.id
       AND m.thread_root_id IS NULL
       AND m.created_at >= mine.since
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 1
  ) lm ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS n
      FROM public.chat_messages m
     WHERE m.conversation_id = c.id
       AND m.thread_root_id IS NULL
       AND m.deleted_at IS NULL
       AND m.author_id IS DISTINCT FROM v_uid
       AND m.system_kind IS DISTINCT FROM 'call' -- P1711 D26: the one unread rule (src/app/data/chat-unread.ts)
       AND m.created_at >= mine.since
       AND m.created_at > COALESCE(st.last_read_at, '-infinity'::timestamptz)
  ) un ON true
  ORDER BY COALESCE(lm.created_at, c.created_at) DESC, c.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_chats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_chats() TO authenticated;

-- ============================================================================
-- 10. Deploy-time assertions
-- ============================================================================
DO $assert$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.chat_call_ring(uuid, boolean)', 'public.chat_call_respond(uuid, text)',
                           'public.chat_calls_mine()', 'public.get_my_chats()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1711 ringing: % grants are not as written', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public._chat_call_my_session()', 'public._chat_call_may(uuid, uuid)',
                           'public._chat_call_state(uuid)', 'public._chat_call_end(uuid, text)', 'public.chat_call_issue_pass(uuid, uuid, uuid)',
                           'public.chat_call_refund_pass(bigint, uuid)', 'public.chat_call_sweep_begin()',
                           'public.chat_call_sweep_call(uuid, uuid, boolean, jsonb)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1711 ringing: a client role may execute %', f;
    END IF;
  END LOOP;
  -- One end-reason CHECK, holding the new reasons.
  IF (SELECT count(*) FROM pg_constraint c WHERE c.conrelid = 'public.chat_calls'::regclass AND c.contype = 'c'
         AND pg_get_constraintdef(c.oid) LIKE '%end_reason%' AND pg_get_constraintdef(c.oid) NOT LIKE '%IS NULL%') <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = 'chat_calls_end_reason_check'
                     AND pg_get_constraintdef(c.oid) LIKE '%hung_up%') THEN
    RAISE EXCEPTION 'P1711 ringing: the end-reason CHECK is not the one written here';
  END IF;
  -- The answering session is not in the realtime publication's table.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'chat_calls' AND column_name = 'answered_session') THEN
    RAISE EXCEPTION 'P1711 ringing: chat_calls must not carry the answering session';
  END IF;
END;
$assert$;
