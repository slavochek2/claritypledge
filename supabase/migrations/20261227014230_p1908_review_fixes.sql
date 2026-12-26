-- P1908 review round 1: fixes in the breakout functions.
--   1. The way back to the main room is not refused for a late sweep, and its limit is 120 passes in 5 minutes, not 60.
--   2. A join that names no room (this page did not know of one) keeps the person's room and invites them to it.
--   3. Leave names the pass it belongs to; one overtaken by a later pass changes nothing.
--   4. The host's actions lock the chat's row before the host check, as chat_call_host_act does.
--   5. The sweep republishes the rooms when the host has changed.
--   6. A room index that is not a number is refused by name.
-- diffed against: 20261226164244 (chat_call_issue_pass), 20261226165127 (_chat_breakout_arrive), 20261226162135 (the others).
-- Rollback: re-create each function from the file named above; chat_call_leave(uuid, integer) is new and may stay, unused.
-- client-safe: chat_call_leave(p_call) still answers; the form with p_seat is added beside it. No other browser-callable signature changes.

CREATE OR REPLACE FUNCTION public._chat_breakout_arrive(p_call uuid, p_uid uuid, p_room uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s         public.chat_breakout_sessions;
  o         public.chat_breakout_people;
  v_until   timestamptz;
  v_chosen  boolean := p_room IS NOT NULL;  -- the call's own id: its main room, by choice; NULL: a join that named no place
BEGIN
  p_room := NULLIF(p_room, p_call);
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO o FROM public.chat_breakout_people p WHERE p.session_id = s.id AND p.user_id = p_uid;
  IF o.user_id IS NULL THEN
    INSERT INTO public.chat_breakout_people (session_id, user_id, assigned_room, current_room, moved_at, passes)
    VALUES (s.id, p_uid, p_room, p_room, now(), 1);
  ELSIF o.current_room IS DISTINCT FROM p_room THEN
    UPDATE public.chat_breakout_people p
       SET assigned_room = CASE WHEN v_chosen THEN p_room ELSE p.assigned_room END, current_room = p_room,
           prompt = NOT v_chosen AND p.assigned_room IS NOT NULL, present = true, moved_at = now(), passes = p.passes + 1
     WHERE p.session_id = s.id AND p.user_id = p_uid;
  ELSE
    UPDATE public.chat_breakout_people p SET present = true, moved_at = now(), passes = p.passes + 1 WHERE p.session_id = s.id AND p.user_id = p_uid;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.chat_breakout_stays t
                  WHERE t.call_id = p_call AND t.user_id = p_uid AND t.ended_at IS NULL AND t.room_id = p_room) THEN
    PERFORM public._chat_breakout_end_stay(p_call, p_uid, now());
    IF p_room IS NOT NULL THEN
      INSERT INTO public.chat_breakout_stays (call_id, room_id, user_id) VALUES (p_call, p_room, p_uid);
    END IF;
  END IF;

  IF public._chat_call_host_of(p_call) = p_uid THEN
    -- The host is back: only the deadline their absence set is lifted; a timer or a pressed close stands.
    UPDATE public.chat_breakout_sessions x SET host_gone_at = NULL, host_missed_at = NULL WHERE x.id = s.id;
    UPDATE public.chat_breakout_rooms r SET help_by = NULL, help_at = NULL WHERE r.id = p_room AND r.help_at IS NOT NULL;
  END IF;
  -- Always: a pass into the same room changes the number too, and an older device learns from it that it was replaced.
  PERFORM public._chat_breakout_publish(p_call);
  SELECT NULLIF(public._chat_breakout_deadline(x), 'infinity') INTO v_until FROM public.chat_breakout_sessions x WHERE x.id = s.id;
  RETURN jsonb_build_object(
    'room', p_room, 'session', s.id, 'seat', COALESCE(o.passes, 0) + 1,
    -- A mute pressed while they were between rooms found no microphone to mute; the browser arrives muted instead.
    'muted', COALESCE(o.muted_at > now() - interval '20 seconds', false),
    'until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_arrive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_issue_pass(p_uid uuid, p_conversation uuid, p_session uuid, p_room uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l                  record;
  v_call             uuid;
  v_start            timestamptz;
  v_ends             timestamptz;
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
  v_retry            integer;
  v_grace_until      timestamptz;  -- P1822
  v_others           integer;      -- P1822
  v_starter          uuid;         -- P1809: whose call a new one is
  v_payer            uuid;         -- P1892: whose hours the call uses
  v_resume           timestamptz;  -- P1892
  v_left             integer;      -- P1892
  v_move             boolean;      -- P1908
  v_breakout         jsonb;        -- P1908
  v_return           boolean;      -- P1908: back to the main room of the call they are in
  v_back_to          uuid;         -- P1908: the call whose main room was asked for by name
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

  SELECT cv.kind, cv.event_id INTO v_kind, v_event_id
    FROM public.chat_conversations cv WHERE cv.id = p_conversation;
  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;
  -- The way back from a room to the running call's main room, for a person already in the call: it adds nobody, so a late
  -- sweep and the move limit do not refuse it. A refusal here would end the call for them.
  v_return := COALESCE(p_room = v_call, false)
    AND EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = v_call AND pa.user_id = p_uid);

  -- Fail closed when the sweep (the only enforcement of removal, the hour and the counters) has stopped. Only a call
  -- running for longer than the stale window counts, so the first minutes of a new call after an idle stretch pass.
  IF NOT v_return AND EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  -- Idle too: the sweep proves itself at least every 15 minutes (_chat_call_has_work), so a success older than 20 means
  -- the scheduler or the function path is down, and a first call would run with nothing to end it.
  IF NOT v_return AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.idle_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;


  -- P1805 S2: the per-person rate counts different calls, so a pass for the running call this person already started
  -- or joined in the last 5 minutes is free against it; the 12-pass backstop still counts it. Before any write below.
  -- P1908: a room is only ever a room of the running call, so a request for one never starts a call.
  -- The call's own id names its main room: the way back from a room. Without it a person coming back from a call that
  -- has just ended would start a new one.
  SELECT c.id INTO v_back_to FROM public.chat_calls c WHERE c.id = p_room AND c.conversation_id = p_conversation;
  IF v_back_to IS NOT NULL AND v_call IS DISTINCT FROM v_back_to THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  ELSIF v_back_to IS NOT NULL THEN
    p_room := NULL;
  END IF;
  IF p_room IS NOT NULL AND v_call IS NULL THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  END IF;
  PERFORM public._chat_breakout_settle(v_call);
  IF p_room IS NOT NULL AND NOT public._chat_breakout_may_enter(v_call, p_uid, p_room) THEN
    RAISE EXCEPTION 'calls: room not open' USING ERRCODE = 'CC040';
  END IF;
  v_move := public._chat_breakout_is_move(v_call, p_uid);
  IF v_move AND v_return THEN
    -- Twice the move limit: every counted move can be undone, and a page that loops is still stopped.
    SELECT CASE WHEN count(*) >= 120 THEN 60 END INTO v_retry FROM public.chat_call_passes pa
     WHERE pa.call_id = v_call AND pa.user_id = p_uid AND pa.room_move AND pa.issued_at > now() - interval '5 minutes';
  ELSIF v_move THEN
    v_retry := public._chat_breakout_move_retry(v_call, p_uid);
  ELSE
    v_retry := public._chat_call_rate_retry(p_uid, p_conversation, v_call, false);
  END IF;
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
      -- A meeting whose host account was erased (host_id NULL) follows whoever started the call, as the sweep does.
      v_close_at := LEAST(v_close_at, public._plan_call_end_cap(
        CASE WHEN v_call IS NULL THEN COALESCE(v_host, p_uid)  -- this person starts the call
             ELSE COALESCE(v_host, (SELECT x.started_by FROM public.chat_calls x WHERE x.id = v_call)) END,  -- never the joiner's plan
        COALESCE(v_start, now()), v_event.datetime));
      -- P1892: a call restarted after the month's hours ran out keeps the ended call's deadline.
      v_close_at := LEAST(v_close_at, public._plan_resumed_until(v_call));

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
    -- P1809 D5: a call a guest opens in the meeting is the meeting host's call, with the host's limits; with no host
    -- left there is no one to carry it. (A circle only: a guest is a member of nothing else.)
    v_starter := p_uid;
    IF public._is_held_account(p_uid) THEN
      v_starter := public._circle_host(p_conversation);
      IF v_starter IS NULL THEN
        RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
      END IF;
    END IF;
    -- P1892: the two monthly limits are asked only here, where a new call starts; a running call is always joined.
    PERFORM public._chat_call_assert_month();
    v_payer := COALESCE(v_host, v_starter);
    v_resume := public._plan_assert_can_start(p_uid, v_payer, p_conversation);
    v_new_ends := CASE
      WHEN v_is_event_meeting THEN v_close_at
      -- P1822: a limited host's new call ends at the Free call length.
      ELSE LEAST(now() + make_interval(mins => l.call_minutes), public._plan_call_end_cap(v_starter, now(), NULL))
    END;
    v_new_ends := LEAST(v_new_ends, COALESCE(v_resume, 'infinity'));
    INSERT INTO public.chat_calls (conversation_id, ends_at, started_by)
    VALUES (p_conversation, v_new_ends, v_starter)
    RETURNING id, started_at, ends_at INTO v_call, v_start, v_ends;
    INSERT INTO public.chat_call_watch (call_id, resumed_until) VALUES (v_call, v_resume);
    -- P1711 D26: a group or event call's start line, unread for the others. _chat_call_end removes it again if nobody
    -- ever connects (a failed engine step, a press and leave).
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
    VALUES (p_conversation, p_uid, jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', v_call)::text,
            'message', 'call_unread');
    UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = p_conversation;
  END IF;

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id, room_move) VALUES (v_call, p_uid, p_session, v_move)
  RETURNING id INTO v_pass;
  v_breakout := public._chat_breakout_arrive(v_call, p_uid, COALESCE(p_room, v_back_to));  -- P1908: where they are now

  -- P1892: the host's own hours, when less is left than this call can still last. From now on, also in an event opened
  -- early: the hours count from the host's own join, and this is it. Only the host is ever told; null for everyone else.
  v_payer := public._plan_call_host(v_call);
  IF v_payer = p_uid THEN
    v_left := public._plan_meeting_seconds_left(p_uid);
    IF v_left >= extract(epoch FROM v_ends - now()) THEN
      v_left := NULL;
    END IF;
  END IF;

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
    'grace_until', v_grace_until,
    -- P1892: whole minutes of the host's month left, only when the call can outlast them.
    'host_minutes_left', ceil(v_left / 60.0)::integer,
    -- P1908: {room, muted, until}, null when no rooms are open.
    'breakout', v_breakout
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_leave(p_call uuid, p_seat integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  s     public.chat_breakout_sessions;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public._chat_breakout_open_session(p_call)) THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  UPDATE public.chat_breakout_people p SET present = false, current_room = NULL, prompt = false, moved_at = NULL
   WHERE p.session_id = s.id AND p.user_id = v_uid AND (p_seat IS NULL OR p.passes <= p_seat);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM public._chat_breakout_end_stay(p_call, v_uid, now());
  IF public._chat_call_host_of(p_call) = v_uid THEN
    UPDATE public.chat_breakout_sessions x SET host_gone_at = COALESCE(x.host_gone_at, now() + interval '30 seconds') WHERE x.id = s.id;
  END IF;
  PERFORM public._chat_breakout_publish(p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_leave(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_leave(uuid, integer) TO authenticated;
-- Without a pass number: as before, whatever pass the person is on.
CREATE OR REPLACE FUNCTION public.chat_call_leave(p_call uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT public.chat_call_leave(p_call, NULL::integer) $$;
REVOKE ALL ON FUNCTION public.chat_call_leave(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_leave(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public._chat_breakout_host_begin(p_call uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  -- The chat's row before the check, as chat_call_host_act takes it: a hand-over cannot pass in between.
  PERFORM 1 FROM public.chat_conversations cv
   WHERE cv.id = (SELECT c.conversation_id FROM public.chat_calls c WHERE c.id = p_call) FOR UPDATE;
  IF NOT public._chat_call_host_check(p_call, v_uid) THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  -- The call's row before a recording's, as call_recording_start takes them.
  PERFORM 1 FROM public.chat_calls c WHERE c.id = p_call FOR UPDATE;
  PERFORM public._chat_breakout_settle(p_call);
  RETURN v_uid;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_host_begin(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_breakout_check(p_rooms jsonb, p_people jsonb, p_seconds integer)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF jsonb_typeof(p_rooms) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rooms) NOT BETWEEN 2 AND 15 THEN
    RAISE EXCEPTION 'breakout: 2 to 15 rooms' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_people, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'breakout: people must be an object' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(COALESCE(p_people, '{}'::jsonb)) e WHERE e.value !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'breakout: a room is its place in the list' USING ERRCODE = '22023';
  END IF;
  IF p_seconds IS NOT NULL AND p_seconds NOT BETWEEN 60 AND 10800 THEN
    RAISE EXCEPTION 'breakout: a timer is 1 to 180 minutes' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_check(jsonb, jsonb, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_breakout_sweep(p_call uuid, p_kept jsonb)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s         public.chat_breakout_sessions;
  r         record;
  o         public.chat_breakout_people;
  v_room    uuid;
  v_host    uuid := public._chat_call_host_of(p_call);
  v_remove  text[] := '{}';
  v_changed boolean := false;
BEGIN
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RETURN v_remove;
  END IF;

  FOR r IN SELECT (k ->> 'uid')::uuid AS uid, array_agg((k ->> 'room')::uuid ORDER BY (k ->> 'joined_at')::double precision DESC NULLS LAST) AS rooms
             FROM jsonb_array_elements(p_kept) k GROUP BY 1 LOOP
    SELECT p.* INTO o FROM public.chat_breakout_people p WHERE p.session_id = s.id AND p.user_id = r.uid;
    -- A pass granted in the last minute is newer than this list.
    IF o.moved_at > now() - interval '1 minute' THEN
      CONTINUE;
    END IF;
    IF o.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(r.rooms) q(x) WHERE q.x IS NOT DISTINCT FROM o.current_room) THEN
      v_room := o.current_room;
    ELSE
      -- Not where the record says. The newest connection to a place they may be in counts; if there is none, all go.
      SELECT q.x INTO v_room FROM unnest(r.rooms) WITH ORDINALITY q(x, n)
       WHERE q.x IS NULL OR public._chat_breakout_may_enter(p_call, r.uid, q.x) ORDER BY q.n LIMIT 1;
      IF NOT FOUND THEN
        v_remove := v_remove || ARRAY(SELECT k ->> 'sid' FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = r.uid);
        CONTINUE;
      END IF;
    END IF;
    -- Any other connection of theirs is one left behind by a move or a second device.
    v_remove := v_remove || ARRAY(SELECT k ->> 'sid' FROM jsonb_array_elements(p_kept) k
                                   WHERE (k ->> 'uid')::uuid = r.uid AND (k ->> 'room')::uuid IS DISTINCT FROM v_room);
    IF o.user_id IS NULL OR NOT o.present OR o.current_room IS DISTINCT FROM v_room THEN
      INSERT INTO public.chat_breakout_people AS p (session_id, user_id, assigned_room, current_room)
      VALUES (s.id, r.uid, v_room, v_room)
      ON CONFLICT (session_id, user_id) DO UPDATE SET present = true, current_room = EXCLUDED.current_room;
      v_changed := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.chat_breakout_stays t
                    WHERE t.call_id = p_call AND t.user_id = r.uid AND t.ended_at IS NULL AND t.room_id = v_room) THEN
      PERFORM public._chat_breakout_end_stay(p_call, r.uid, now());
      IF v_room IS NOT NULL THEN
        INSERT INTO public.chat_breakout_stays (call_id, room_id, user_id) VALUES (p_call, v_room, r.uid);
      END IF;
    END IF;
  END LOOP;

  -- Connected nowhere, and no pass in the last minute: gone. Their room is kept for a rejoin.
  FOR r IN SELECT p.user_id FROM public.chat_breakout_people p
            WHERE p.session_id = s.id AND p.present AND COALESCE(p.moved_at, s.opened_at) <= now() - interval '1 minute'
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = p.user_id) LOOP
    UPDATE public.chat_breakout_people p SET present = false WHERE p.session_id = s.id AND p.user_id = r.user_id;
    PERFORM public._chat_breakout_end_stay(p_call, r.user_id, now());
    v_changed := true;
  END LOOP;

  -- Decision 7: a host in no room on two runs in a row. No host at all (they lost the chat) counts the same.
  IF v_host IS NOT NULL AND (
       EXISTS (SELECT 1 FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = v_host)
       OR EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = p_call AND pa.user_id = v_host
                                                             AND pa.issued_at > now() - interval '1 minute')) THEN
    UPDATE public.chat_breakout_sessions x SET host_missed_at = NULL WHERE x.id = s.id AND x.host_missed_at IS NOT NULL;
  ELSIF s.host_missed_at IS NULL THEN
    UPDATE public.chat_breakout_sessions x SET host_missed_at = now() WHERE x.id = s.id;
  ELSIF s.host_gone_at IS NULL AND s.host_missed_at < now() - interval '20 seconds' THEN
    UPDATE public.chat_breakout_sessions x SET host_gone_at = now() + interval '30 seconds' WHERE x.id = s.id;
    v_changed := true;
  END IF;
  -- The role can pass on while rooms are open (P1748): the new host's page learns it here.
  v_changed := v_changed OR (SELECT c.breakout ->> 'host' FROM public.chat_calls c WHERE c.id = p_call) IS DISTINCT FROM v_host::text;
  IF v_changed THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
  RETURN v_remove;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_sweep(uuid, jsonb) FROM PUBLIC, anon, authenticated;

