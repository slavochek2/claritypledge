-- P1908, after the founder's first try: people may choose their own breakout room, and the host has a switch to turn that off
-- (on by default).
-- The switch is a column of the opening. _chat_breakout_may_enter stays the strict rule (the host, the person's assignment, the
-- room they are in): the sweep removes people by it, so the switch itself moves nobody. Only the pass asks _may_choose too.
-- chat_call_breakout_open gets a second form with the switch, WITHOUT a default, so a call that names four arguments still
-- finds the first one. Nothing is dropped. A room refused while the rooms are open now answers CC042, not CC040, so the page can
-- tell it from rooms that closed.
-- Diffed against: 20261226165127 (_chat_breakout_publish), 20261227022315 (chat_call_issue_pass).
-- existing function redefined: _chat_breakout_publish, chat_call_issue_pass
-- Rollback: re-run those two definitions; the column and the new functions can stay.
-- client-safe: the copy gains one field; no deployed client reads the rooms yet.

ALTER TABLE public.chat_breakout_sessions ADD COLUMN people_choose boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.chat_breakout_sessions.people_choose IS
  'P1908: people in the call may join any open room. False: only the host, the people assigned to a room and those in it.';

-- The host's switch is on, the room is open, and the person is in this call since the rooms opened: _chat_breakout_arrive (any
-- pass) or the opening itself gave them a row. A member of the chat who is not in the call joins it first.
CREATE FUNCTION public._chat_breakout_may_choose(p_call uuid, p_uid uuid, p_room uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public._chat_breakout_open_session(p_call) s
      JOIN public.chat_breakout_rooms r ON r.session_id = s.id AND r.id = p_room AND r.deleted_at IS NULL
      JOIN public.chat_breakout_people p ON p.session_id = s.id AND p.user_id = p_uid
     WHERE s.people_choose);
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_may_choose(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_breakout_publish(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.chat_breakout_sessions;
BEGIN
  UPDATE public.chat_breakout_sessions x SET rev = x.rev + 1
   WHERE x.id = (SELECT y.id FROM public.chat_breakout_sessions y WHERE y.call_id = p_call ORDER BY y.opened_at DESC, y.id LIMIT 1)
  RETURNING x.* INTO s;
  IF s.id IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.chat_calls c SET breakout = jsonb_build_object(
      'session', s.id, 'rev', s.rev, 'open', s.closed_at IS NULL, 'at', clock_timestamp(), 'opened_at', s.opened_at,
      'timer_ends_at', s.timer_ends_at, 'close_at', s.close_at, 'host_gone_at', s.host_gone_at, 'closed_at', s.closed_at,
      'host', public._chat_call_host_of(p_call), 'choose', s.people_choose,
      'rooms', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'root', r.root_message_id,
                                   'help_by', r.help_by, 'help_at', r.help_at) ORDER BY r.position)
                           FROM public.chat_breakout_rooms r WHERE r.session_id = s.id AND r.deleted_at IS NULL), '[]'::jsonb),
      'people', COALESCE((SELECT jsonb_object_agg(p.user_id, jsonb_build_object('assigned', p.assigned_room,
                                    'current', p.current_room, 'prompt', p.prompt, 'present', p.present, 'seat', p.passes))
                            FROM public.chat_breakout_people p WHERE p.session_id = s.id), '{}'::jsonb))
   WHERE c.id = p_call AND c.ended_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_publish(uuid) FROM PUBLIC, anon, authenticated;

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
  -- Only while there is a way back: rooms open, or closed within the last two minutes.
  PERFORM public._chat_breakout_settle(v_call);
  v_return := COALESCE(p_room = v_call, false) AND public._chat_breakout_is_move(v_call, p_uid);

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
  IF p_room IS NOT NULL AND NOT public._chat_breakout_may_enter(v_call, p_uid, p_room)
     AND NOT public._chat_breakout_may_choose(v_call, p_uid, p_room) THEN
    -- CC042: the rooms are open, this one is not for them (the switch was turned off, the room deleted). They stay where they are.
    IF EXISTS (SELECT 1 FROM public._chat_breakout_open_session(v_call)) AND EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = v_call AND pa.user_id = p_uid) THEN
      RAISE EXCEPTION 'calls: room not for you' USING ERRCODE = 'CC042';
    END IF;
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

-- The host turns choosing on or off while the rooms are open. Nobody is moved.
CREATE FUNCTION public.chat_call_breakout_choose(p_call uuid, p_on boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_breakout_host_begin(p_call);
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'breakout: on or off' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._chat_breakout_open_session(p_call)) THEN
    RAISE EXCEPTION 'breakout: rooms are closed' USING ERRCODE = 'CC040';
  END IF;
  UPDATE public.chat_breakout_sessions x SET people_choose = p_on
   WHERE x.id = (SELECT s.id FROM public._chat_breakout_open_session(p_call) s) AND x.people_choose IS DISTINCT FROM p_on;
  IF FOUND THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
  RETURN (SELECT c.breakout FROM public.chat_calls c WHERE c.id = p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_choose(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_choose(uuid, boolean) TO authenticated;

-- The rooms open with the host's choice already made: one transaction, so no page ever sees them open with the other one.
CREATE FUNCTION public.chat_call_breakout_open(p_call uuid, p_rooms jsonb, p_people jsonb, p_seconds integer, p_choose boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.chat_call_breakout_open(p_call, p_rooms, p_people, p_seconds);
  RETURN public.chat_call_breakout_choose(p_call, p_choose);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_open(uuid, jsonb, jsonb, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_open(uuid, jsonb, jsonb, integer, boolean) TO authenticated;
