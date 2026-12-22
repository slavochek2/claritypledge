-- P1892, after the first review (2026-12-22): five corrections to 20261222073413.
--
-- 1. A Free event call's 45 minutes, and the moment an event starts counting, follow the scheduled start only as far as
--    the room could have been opened early (45 minutes after the call began). Before, moving the event's time while its
--    call ran kept the call alive, and uncounted while the host stayed out.
-- 2. Transcription adds to the hours when a line of text is stored, not when a slice arrives: a silent microphone adds
--    nothing. transcribe-slice does not change; it stores a line only for a slice with words in it.
-- 3. Someone seen to leave a call no longer holds one of its 14 places for the rest of their pass's 5 minutes.
-- 4. A transcription that rolls into its next part keeps the order people joined in, so the same person goes on paying.
-- 5. A clock minute is added once per chat or event, also when a room is stopped, restarted or rolled inside it, or a
--    call starts in it. And an old tab's New group picker stops at the 20 people one request takes.
--
-- diffed against: 20261101120000_p1596_clean_round_transcripts.sql (record_transcribe_slice)
-- diffed against: 20261124054233_p1711_room_calls_round3.sql (_chat_call_people)
-- diffed against: 20261211104730_p1800_review_fixes.sql (circle_group_free_places)
-- diffed against: 20261222073413_p1892_meeting_hours.sql (_plan_call_end_cap, _plan_count_call, plan_transcribe_charge, _transcribe_roll_room)
-- client-safe: no signature, return type or grant changes.

-- ── 1. When a Free event call ends, and from when an event counts ───────────
CREATE OR REPLACE FUNCTION public._plan_call_end_cap(p_host uuid, p_started timestamptz, p_scheduled timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN NOT public._plan_limited(p_host) THEN 'infinity'::timestamptz
    WHEN p_started < (SELECT s.free_length_from FROM public.plan_settings s WHERE s.id) THEN p_started + interval '90 minutes'
    -- (LEAST skips a NULL, so a call with no schedule is asked about first)
    ELSE GREATEST(p_started, CASE WHEN p_scheduled IS NOT NULL THEN
           LEAST(p_scheduled, p_started + (SELECT c.event_open_before FROM public._chat_call_limits() c)) END) + make_interval(mins => (SELECT l.free_call_minutes FROM public._plan_limits() l))
  END;
$$;

CREATE OR REPLACE FUNCTION public._plan_count_call(p_call uuid, p_people integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_host  uuid := public._plan_call_host(p_call);
  v_from  timestamptz;
  v_heard timestamptz;
  v_floor timestamptz;
BEGIN
  SELECT COALESCE(w.counted_at, c.answered_at, c.started_at), w.heard_at INTO v_from, v_heard
    FROM public.chat_calls c JOIN public.chat_call_watch w ON w.call_id = c.id WHERE c.id = p_call;
  IF v_from IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.chat_call_watch w SET counted_at = now() WHERE w.call_id = p_call;
  IF v_host IS NULL OR NOT (p_people >= 2 OR COALESCE(v_heard > v_from, false)) THEN
    RETURN;
  END IF;
  SELECT LEAST(e.datetime, c.started_at + (SELECT l.event_open_before FROM public._chat_call_limits() l), (SELECT min(s.joined_at) FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.user_id = v_host))
    INTO v_floor
    FROM public.chat_calls c
    JOIN public.chat_conversations cv ON cv.id = c.conversation_id AND cv.kind = 'event'
    JOIN public.events e ON e.id = cv.event_id AND e.meeting_mode = 'online_cp'
   WHERE c.id = p_call;
  -- Minutes the chat's transcription already added on its own before this call began are not added again.
  v_from := GREATEST(v_from, v_floor, now() - interval '3 minutes',
                     (SELECT max(m.last_minute) + interval '1 minute' FROM public.plan_room_minutes m
                        JOIN public.transcribe_rooms r ON r.id = m.room_id
                        JOIN public.chat_calls c ON c.conversation_id = r.conversation_id
                       WHERE c.id = p_call));
  PERFORM public._plan_add_meeting_seconds(v_host, round(extract(epoch FROM now() - v_from))::integer);
END;
$$;

-- ── 2. The hours follow stored text ─────────────────────────────────────────
-- Seconds per microphone, stored and refusing nothing.
CREATE OR REPLACE FUNCTION public.plan_transcribe_charge(p_room uuid, p_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payer uuid := public._plan_transcribe_payer(p_room);
  v_month date := (public._plan_month_start() AT TIME ZONE 'UTC')::date;
BEGIN
  IF v_payer IS NULL OR p_seconds IS NULL OR p_seconds < 0 OR p_seconds > 60 THEN
    RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1822:transcribe:' || v_payer::text, 0));
  INSERT INTO public.plan_usage AS u (user_id, month, transcription_seconds) VALUES (v_payer, v_month, p_seconds)
  ON CONFLICT (user_id, month) DO UPDATE SET transcription_seconds = u.transcription_seconds + EXCLUDED.transcription_seconds;
  RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
END;
$$;

-- A line of text was stored in this room. While a call runs in the chat only the sweep counts, and is told here that
-- someone spoke; otherwise the clock minute is added once, whatever room of the same chat or event it was heard in.
CREATE OR REPLACE FUNCTION public._plan_transcribe_heard(p_room uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room   record;
  v_payer  uuid;
  v_call   uuid;
  v_minute timestamptz := date_trunc('minute', now());
BEGIN
  SELECT r.conversation_id, r.event_id, r.continues_room_id INTO v_room
    FROM public.transcribe_rooms r WHERE r.id = p_room AND r.ended_at IS NULL;
  IF NOT FOUND THEN
    RETURN;  -- a last slice that lands after the end adds nothing
  END IF;
  v_payer := public._plan_transcribe_payer(p_room);
  IF v_payer IS NULL THEN
    RETURN;
  END IF;
  v_call := public._plan_running_call(v_room.conversation_id);
  IF v_call IS NOT NULL THEN
    -- Never waits for the sweep, which holds this row and then wants plan_usage: waiting here could deadlock. A mark
    -- missed this way is made by the next line, seconds later.
    PERFORM 1 FROM public.chat_call_watch w WHERE w.call_id = v_call FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
      UPDATE public.chat_call_watch w SET heard_at = now() WHERE w.call_id = v_call;
    END IF;
    RETURN;
  END IF;
  -- The minute in which a call in this chat ended was the sweep's; one another room of this chat or event added is done.
  IF EXISTS (SELECT 1 FROM public.chat_calls c JOIN public.chat_call_watch w ON w.call_id = c.id
              WHERE c.conversation_id = v_room.conversation_id AND w.counted_at > v_minute)
     OR EXISTS (SELECT 1 FROM public.plan_room_minutes m JOIN public.transcribe_rooms r ON r.id = m.room_id
                 WHERE m.last_minute >= v_minute AND r.id <> p_room
                   AND (r.conversation_id = v_room.conversation_id OR r.event_id = v_room.event_id OR r.id = v_room.continues_room_id)) THEN
    RETURN;
  END IF;
  INSERT INTO public.plan_room_minutes AS m (room_id, last_minute) VALUES (p_room, v_minute)
  ON CONFLICT (room_id) DO UPDATE SET last_minute = EXCLUDED.last_minute WHERE m.last_minute < EXCLUDED.last_minute;
  IF FOUND THEN
    PERFORM public._plan_add_meeting_seconds(v_payer, 60);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_transcribe_heard(uuid) FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS plan_room_minutes_last_minute_idx ON public.plan_room_minutes (last_minute);

CREATE OR REPLACE FUNCTION public.record_transcribe_slice(
  p_room_id uuid,
  p_member_id uuid,
  p_text text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id    uuid;
  v_kind  text;
  v_event uuid;
  v_round uuid;
  v_table integer;
BEGIN
  -- unchanged from P1236: the counter moves FIRST so a bad pairing aborts before anything is written
  UPDATE public.transcribe_room_members
     SET slice_count = slice_count + 1
   WHERE id = p_member_id
     AND room_id = p_room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'member does not belong to this room' USING ERRCODE = '42501';
  END IF;

  BEGIN
    SELECT d.o_kind, d.o_event_id, d.o_round_id, d.o_table_no
      INTO v_kind, v_event, v_round, v_table
      FROM public._transcribe_decide_destination(p_room_id, p_member_id) d;
  EXCEPTION WHEN OTHERS THEN
    v_kind := 'none'; v_event := NULL; v_round := NULL; v_table := NULL;
    RAISE WARNING 'record_transcribe_slice: destination decision failed (sqlstate %), line kept on the room page only', SQLSTATE;
  END;

  -- spoken_at is deliberately absent: it takes the column DEFAULT now() (P1236).
  INSERT INTO public.transcribe_messages
    (room_id, member_id, text, is_final, dest_kind, dest_event_id, dest_round_id, dest_table_no)
  VALUES (p_room_id, p_member_id, btrim(p_text), true, v_kind, v_event, v_round, v_table)
  RETURNING id INTO v_id;

  -- P1892: only a slice with words in it adds to the hours. A counter that fails never loses the line.
  BEGIN
    PERFORM public._plan_transcribe_heard(p_room_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'record_transcribe_slice: the hours were not counted (sqlstate %)', SQLSTATE;
  END;

  -- P1596: no posting to chat here. The clean, attributed version is posted after the round / the room.
  RETURN v_id;
END;
$$;

COMMENT ON COLUMN public.chat_call_watch.heard_at IS 'P1892: the last time the transcription attached to this call stored a line of text.';
COMMENT ON TABLE public.plan_room_minutes IS
  'P1892: the last clock minute a transcription room without a running call added to its payer''s hours, when a line of text was stored in it. A minute counts once.';

-- ── 3. Who is in a call ─────────────────────────────────────────────────────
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
   WHERE p.call_id = p_call AND p.issued_at > now() - interval '5 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_seen g
                      WHERE g.call_id = p_call AND g.user_id = p.user_id AND g.gone_at >= p.issued_at);
$$;

-- ── 4. The next part of a transcription ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public._transcribe_roll_room(p_room uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old   public.transcribe_rooms%ROWTYPE;
  v_new   public.transcribe_rooms%ROWTYPE;
  v_open  uuid[];
  v_m     public.transcribe_room_members%ROWTYPE;
  v_sess  uuid;
  v_stop  boolean;  -- P1892
  v_n     integer := 0;  -- P1892
BEGIN
  SELECT r.* INTO v_old FROM public.transcribe_rooms r WHERE r.id = p_room AND r.ended_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(array_agg(m.id), '{}') INTO v_open
    FROM public.transcribe_room_members m
   WHERE m.room_id = p_room AND m.capture_ended_at IS NULL AND m.consent_given_at IS NOT NULL;
  IF cardinality(v_open) = 0 THEN
    RETURN NULL;
  END IF;

  -- P1892: Part 2 is a new start. With no hours left and no call running in the chat, the session ends here.
  v_stop := public._plan_running_call(v_old.conversation_id) IS NULL
            AND public._plan_out_of_hours(public._plan_transcribe_payer_in(v_old.event_id, v_old.conversation_id,
                  (SELECT m.profile_id FROM public.transcribe_room_members m WHERE m.id = ANY (v_open) ORDER BY m.joined_at, m.id LIMIT 1)));

  -- End the old room first: the one-open-room-per-chat index would refuse the next while it is open. Everyone who was
  -- recording stops here; their seat in the next room is created below from the saved ids.
  UPDATE public.transcribe_room_members m SET capture_ended_at = now()
   WHERE m.room_id = p_room AND m.capture_ended_at IS NULL;
  UPDATE public.transcribe_rooms r SET ended_at = now() WHERE r.id = p_room;
  IF v_stop THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.transcribe_rooms (code, event_id, conversation_id, part_no, continues_room_id)
  VALUES (public._transcribe_new_room_code(), v_old.event_id, v_old.conversation_id, v_old.part_no + 1, v_old.id)
  RETURNING * INTO v_new;

  FOR v_m IN SELECT m.* FROM public.transcribe_room_members m WHERE m.id = ANY (v_open) ORDER BY m.joined_at, m.id LOOP
    -- a seat that lost access to the chat since it began is not carried into Part 2 (its seat in Part 1 ended above)
    IF v_old.conversation_id IS NOT NULL AND public._chat_access_since(v_old.conversation_id, v_m.profile_id) IS NULL THEN
      CONTINUE;
    END IF;
    -- a session of their own, so Part 2 has its own history entry (same columns createClaritySession writes)
    INSERT INTO public.clarity_sessions
      (creator_name, creator_profile_id, state, demo_status, partnership_status, is_private)
    VALUES (v_m.display_name, v_m.profile_id, '{}'::jsonb, 'waiting', 'pending', false)
    RETURNING id INTO v_sess;

    INSERT INTO public.transcribe_room_members
      (room_id, profile_id, display_name, session_id, consent_given_at, consent_carried_from_room_id,
       last_seen_at, paused_since, joined_at)
    VALUES (v_new.id, v_m.profile_id, v_m.display_name, v_sess, v_m.consent_given_at, v_old.id,
            now(), v_m.paused_since, now() + v_n * interval '1 microsecond');  -- P1892: the order they joined in is kept
    v_n := v_n + 1;
  END LOOP;
  -- nobody could be carried over: Part 2 would be an empty room that nothing ever ends
  UPDATE public.transcribe_rooms r SET ended_at = now()
   WHERE r.id = v_new.id AND NOT EXISTS (SELECT 1 FROM public.transcribe_room_members m WHERE m.room_id = r.id);
  RETURN v_new.id;
END;
$function$
;

-- ── 5. Old tabs ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.circle_group_free_places()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN (SELECT auth.uid()) IS NULL THEN 0 ELSE 20 END;
$$;
