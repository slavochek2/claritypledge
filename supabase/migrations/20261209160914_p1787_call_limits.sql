-- P1787: calls and event meetings last long enough for a 90 to 180 minute session.
-- diffed against: 20261201120000_p1746_meeting_rooms.sql (_chat_call_limits, chat_call_sweep_call) and
--                 20261202163238_p1746_fix_call_pass_unassigned_event.sql (chat_call_issue_pass)
-- client-safe: same signatures; chat_call_issue_pass adds one key (meeting_latest_end) to its answer, which older
-- clients ignore; grants restated exactly as before (service_role only), plus one new signed-in function.
--
--  1. Every call up to 180 minutes (call_minutes 60 -> 180); event meetings close at most 180 minutes after the start
--     (event_max_duration 150 -> 180) and open 45 minutes before it (event_open_before 30 -> 45).
--  2. chat_call_share_exempt: accounts that skip the per-person share (minutes and data), at pass time and in the
--     sweep. Empty here; the founder's row is inserted on production by hand, never committed (spec Solution 5).
--  3. The alone check for event meetings (spec Solution 6, founder decision 2026-12-09: event meetings only):
--     chat_call_watch.alone_ack_at, set by chat_call_still_here (Stay); the sweep ends a meeting with one person once
--     both the time alone and the last Stay are 21 minutes old. Chat calls keep their 5-minute and 60-second rules.

CREATE TABLE IF NOT EXISTS public.chat_call_share_exempt (
  user_id    uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.chat_call_share_exempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_call_share_exempt FROM PUBLIC, anon, authenticated;

ALTER TABLE public.chat_call_watch ADD COLUMN IF NOT EXISTS alone_ack_at timestamptz;

CREATE OR REPLACE FUNCTION public._chat_call_limits()
RETURNS TABLE (
  people_per_call integer,
  people_account integer,
  month_minutes integer,
  month_mb numeric,
  person_minutes integer,
  passes_per_5min integer,
  call_minutes integer,
  sweep_stale interval,
  person_mb numeric,
  idle_stale interval,
  event_people_per_call integer,
  event_open_before interval,
  event_grace_after interval,
  event_max_duration interval
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT 8, 90, 4500, 45000::numeric, 450, 6, 180, interval '3 minutes', 4500::numeric, interval '20 minutes',
         90, interval '45 minutes', interval '15 minutes', interval '180 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_limits() FROM PUBLIC, anon, authenticated;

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
    'room_cap', v_cap,
    -- P1787: an event meeting's latest possible end (start + event_max_duration; null for any other call). The browser's
    -- own time limit never fires before it, and its presence turns on the alone check (20 minutes, Stay). A scalar set
    -- inside the event branch, never v_event read here: an unassigned record cannot be read (P1746 fix).
    'meeting_latest_end', v_latest_end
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
      IF v_ends IS DISTINCT FROM v_close_at THEN
        UPDATE public.chat_calls x SET ends_at = v_close_at WHERE x.id = p_call;
        v_ends := v_close_at;
      END IF;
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
  -- P1711 D23: in an answered direct call, the other person gone from the engine for a minute is a hang-up; D4's
  -- 5-minute alone rule stays for groups.
  -- P1787 (replaces P1746's exemption): a person alone in an online_cp event meeting is asked after 20 minutes whether
  -- they are still there and has 60 seconds to press Stay (chat_call_still_here sets alone_ack_at). The meeting ends
  -- once both the time alone and the last Stay are 21 minutes old, so a closed laptop is ended too.
  ELSIF v_alone IS NOT NULL
        AND v_alone <= now() - (CASE WHEN v_is_event_meeting THEN interval '21 minutes'
                                     WHEN v_dm THEN interval '60 seconds' ELSE interval '5 minutes' END)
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

-- Stay: the signed-in person says they are still in their running call in this chat. Only someone who holds a pass for
-- that call may; anyone else, or no running call, is a quiet false (nothing is learned about other chats).
CREATE OR REPLACE FUNCTION public.chat_call_still_here(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := (SELECT auth.uid());
  v_call uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;
  SELECT c.id INTO v_call
    FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
     AND EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = c.id AND pa.user_id = v_uid)
     -- Only someone in the meeting now: connected per the sweep, or a pass issued in the last 3 minutes
     -- (a fresh join the sweep has not seen yet). A person who left cannot keep a forgotten meeting alive.
     AND (EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id AND s.user_id = v_uid AND s.gone_at IS NULL)
          OR EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = c.id AND pa.user_id = v_uid
                      AND pa.issued_at > now() - interval '3 minutes'));
  IF v_call IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.chat_call_watch w SET alone_ack_at = now() WHERE w.call_id = v_call;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_still_here(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_still_here(uuid) TO authenticated;
