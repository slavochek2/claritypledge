-- Migration: P1961 — a guest's words reach the meeting's transcript
-- Spec: features/p1961_guest_words_missing_from_meeting_transcript.md
-- Guaranteed by: e2e/integration/p1961-guest-words-posted.spec.ts
-- diffed against: 20261226162135_p1908_breakout_actions.sql (_post_clean_round_item), 20261214163515_p1809_guests_held_accounts.sql
--   (_held_only_in_meeting, _held_left_stops_recording). Every changed line carries "P1961".
--
-- Words are posted minutes after the call, and two rules asked whether the speaker is in the meeting NOW:
--   1. _post_clean_round_item dropped the line of anyone who had left, without an error.
--   2. the trigger on chat_messages refuses a message by a guest who is in no meeting. With 1 alone fixed it would raise and undo the
--      whole posting, the host's words included, so both change here together.
-- And what they say after leaving is not the meeting's: _held_left_stops_recording ended a guest's recording as they left, and now
-- ends anyone's. A registered person who left while still recording had the time outside posted once they came back.
-- Nobody gains access: who may read or write the chat is unchanged.
--
-- client-safe: function bodies only; same signatures, grants and results.
-- Rollback: re-apply the three functions from the files above.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public._post_clean_round_item(
  p_job_id uuid, p_member_id uuid, p_chunk_ms bigint, p_text text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_max CONSTANT integer := 4000;
  v_job     public.transcribe_round_clean_jobs;
  v_prior   uuid;
  v_speaker uuid;
  v_consent timestamptz;
  v_line    text;
  v_conv    uuid;
  v_since   timestamptz;
  v_round   public.event_rounds;
  v_thread  public.chat_round_threads;
  v_root    uuid;
  v_root_at timestamptz;
  v_root_del timestamptz;
  v_root_id uuid;
  v_msg     uuid;
  v_first   timestamptz;
  v_n_rounds integer;
  v_place   text;
  v_room    public.transcribe_rooms;
BEGIN
  -- The caller (post_clean_round) holds the job row FOR UPDATE and has checked the claim and the switch.
  SELECT j.* INTO v_job FROM public.transcribe_round_clean_jobs j WHERE j.id = p_job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clean post: job is gone' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_job.seats) s WHERE s ->> 'member_id' = p_member_id::text) THEN
    RAISE EXCEPTION 'clean post: member is not in the job snapshot' USING ERRCODE = '22023';
  END IF;

  SELECT p.chat_message_id INTO v_prior FROM public.transcribe_round_clean_posts p
   WHERE p.job_id = p_job_id AND p.member_id = p_member_id AND p.chunk_ms = p_chunk_ms;
  IF FOUND THEN
    RETURN v_prior;                              -- idempotent: never posted twice
  END IF;

  v_line := btrim(COALESCE(p_text, ''));
  IF v_line = '' THEN
    RETURN NULL;
  END IF;
  IF char_length(v_line) > c_max THEN
    v_line := regexp_replace(left(v_line, c_max), '\s+\S*$', '');
    IF v_line = '' THEN
      v_line := left(btrim(p_text), c_max);
    END IF;
  END IF;

  SELECT m.profile_id, m.consent_given_at INTO v_speaker, v_consent
    FROM public.transcribe_room_members m WHERE m.id = p_member_id;
  IF v_speaker IS NULL OR v_consent IS NULL THEN
    RETURN NULL;                                 -- no consent, or the account is gone
  END IF;
  -- Erasure of this speaker takes the same lock first (P1592): either we finish before it, or we find the account gone.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1592:speaker:' || v_speaker::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_speaker) THEN
    RETURN NULL;
  END IF;

  IF v_job.event_id IS NOT NULL THEN
    SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = v_job.event_id;
    IF v_conv IS NULL THEN
      INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', v_job.event_id)
      ON CONFLICT (event_id) WHERE kind = 'event' DO NOTHING;
      SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = v_job.event_id;
    END IF;
    IF v_conv IS NULL THEN
      RAISE EXCEPTION 'clean post: event channel unavailable' USING ERRCODE = '42501';
    END IF;
  ELSE
    -- P1604: a chat's room has its chat; a plain room has none, and its words go to the history table only
    -- (post_clean_round has already written them there).
    v_conv := v_job.conversation_id;
    IF v_conv IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  v_since := public._chat_access_since(v_conv, v_speaker);
  IF v_since IS NULL THEN
    -- P1961: a meeting's words count by who was in it when they were SPOKEN. A guest's seat ends with the call (P1809 D10), minutes
    -- before this runs. A line holds up to a minute of speech and p_chunk_ms is its start, so it counts when the whole minute was
    -- before they left, or when their recording stopped as they left (within 10 seconds: the two are written separately, and
    -- sound may be placed a few seconds late). Someone still recording after leaving gets no line that runs past it.
    -- left_at IS NULL: they came back since the check above. Nobody in the meeting now, or a closed one: no readers, so nothing.
    SELECT '-infinity'::timestamptz INTO v_since
      FROM public.chat_circle_members m
      JOIN public.chat_conversations c ON c.id = m.conversation_id AND c.kind = 'circle' AND c.closed_at IS NULL
     WHERE m.conversation_id = v_conv AND m.profile_id = v_speaker
       AND EXISTS (SELECT 1 FROM public.chat_circle_members a WHERE a.conversation_id = v_conv AND a.left_at IS NULL)
       AND (m.left_at IS NULL
         OR m.left_at >= to_timestamp((p_chunk_ms + 60000) / 1000.0)
         OR (m.left_at + interval '10 seconds' > to_timestamp(p_chunk_ms / 1000.0)
             AND EXISTS (SELECT 1 FROM public.transcribe_room_members r
                          WHERE r.id = p_member_id AND r.capture_ended_at <= m.left_at + interval '10 seconds')));
  END IF;
  IF v_since IS NULL THEN
    RETURN NULL;                                 -- words reach only readers of this channel
  END IF;

  -- P1908: words said in a breakout room go to that room's thread, whatever kind of job cleaned them.
  v_root := public._chat_breakout_root_at(v_conv, v_speaker, to_timestamp(p_chunk_ms / 1000.0));
  v_n_rounds := 0;
  IF v_job.event_id IS NOT NULL THEN
    SELECT s.first_start, s.n INTO v_first, v_n_rounds FROM public._transcribe_event_round_span(v_job.event_id) s;
  END IF;
  IF v_root IS NOT NULL THEN
    NULL;
  ELSIF v_job.kind = 'round' THEN
    SELECT er.* INTO v_round FROM public.event_rounds er WHERE er.id = v_job.round_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'clean post: round is gone' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(
      hashtextextended('p1592:thread:' || v_job.round_id::text || ':' || v_job.table_no::text, 0));
    SELECT t.* INTO v_thread FROM public.chat_round_threads t
     WHERE t.round_id = v_job.round_id AND t.table_no = v_job.table_no;
    IF NOT FOUND THEN
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL, 'Round ' || v_round.round_no, 'message', 'round_thread',
              public._transcribe_root_time(v_job.event_id, v_round.started_at, v_round.round_no))
      RETURNING id INTO v_root_id;
      INSERT INTO public.chat_round_threads (event_id, round_id, table_no, conversation_id, root_message_id)
      VALUES (v_job.event_id, v_job.round_id, v_job.table_no, v_conv, v_root_id)
      ON CONFLICT (round_id, table_no) DO NOTHING
      RETURNING * INTO v_thread;
      IF NOT FOUND THEN
        DELETE FROM public.chat_messages WHERE id = v_root_id;
        SELECT t.* INTO v_thread FROM public.chat_round_threads t
         WHERE t.round_id = v_job.round_id AND t.table_no = v_job.table_no;
      ELSE
        UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
      END IF;
    END IF;
    IF v_thread.conversation_id <> v_conv THEN
      RAISE EXCEPTION 'clean post: thread belongs to another conversation' USING ERRCODE = '22023';
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del
      FROM public.chat_messages m WHERE m.id = v_thread.root_message_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: round thread root is not available' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.chat_round_thread_members (thread_id, profile_id, display_name)
    SELECT v_thread.id, r.profile_id, r.display_name
      FROM public._transcribe_job_roster_locked(v_job.roster, v_job.event_id, v_thread.id, v_speaker) r
    ON CONFLICT (thread_id, profile_id) DO UPDATE SET display_name = EXCLUDED.display_name;
    PERFORM public._transcribe_retitle_thread(v_thread.id);
    IF v_since <= v_root_at THEN
      v_root := v_thread.root_message_id;
    END IF;
  ELSIF v_n_rounds = 0 THEN
    -- P1604 rule 6: a session outside rounds (a chat's room, or an event with no round at all) is ONE thread of its own,
    -- titled by the session's start. The root is made at the first post, i.e. after the session, so every reader who
    -- could read the chat then can read it and the chat shows it as new. Its body is "session|<start ISO>|<part_no>"; the
    -- client shows it as a date and time in the reader's time zone.
    PERFORM pg_advisory_xact_lock(hashtextextended('p1604:session:' || v_job.room_id::text, 0));
    SELECT t.root_message_id INTO v_root_id FROM public.transcribe_session_threads t WHERE t.room_id = v_job.room_id;
    IF v_root_id IS NULL THEN
      SELECT r.* INTO v_room FROM public.transcribe_rooms r WHERE r.id = v_job.room_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'clean post: room is gone' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL,
              'session|' || to_char(v_room.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '|' || v_room.part_no
                || CASE WHEN cardinality(v_job.incomplete_member_ids) > 0 THEN '|i' ELSE '' END,
              'message', 'outside_rounds', clock_timestamp())
      RETURNING id INTO v_root_id;
      INSERT INTO public.transcribe_session_threads (room_id, conversation_id, root_message_id)
      VALUES (v_job.room_id, v_conv, v_root_id);
      UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del FROM public.chat_messages m WHERE m.id = v_root_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: session thread root is not available' USING ERRCODE = '42501';
    END IF;
    IF v_since <= v_root_at THEN
      v_root := v_root_id;
    END IF;
  ELSE
    -- room job (P1596 founder, solo test 2026-11-02): the words land in the thread of the TIME they were said, one thread
    -- per event and place, shared by every room of the event. before: said before round 1 (the "before" job, or a
    -- stretch of a room that ended before round 1); after: said once rounds had begun and not at a table (between rounds,
    -- after the last, or while sitting a round out); conversation: the event has no round at all.
    SELECT s.first_start, s.n INTO v_first, v_n_rounds FROM public._transcribe_event_round_span(v_job.event_id) s;
    v_place := CASE WHEN v_job.place = 'before' THEN 'before'
                    WHEN v_n_rounds = 0 THEN 'conversation'
                    WHEN to_timestamp(p_chunk_ms / 1000.0) < v_first THEN 'before'
                    ELSE 'after' END;
    PERFORM pg_advisory_xact_lock(hashtextextended('p1596:place:' || v_conv::text || ':' || v_place, 0));
    SELECT o.root_message_id INTO v_root_id FROM public.chat_outside_round_threads o
     WHERE o.conversation_id = v_conv AND o.place = v_place;
    IF v_root_id IS NULL THEN
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL, public._transcribe_place_title(v_place), 'message', 'outside_rounds',
              public._transcribe_root_time(v_job.event_id,
                CASE v_place
                  WHEN 'before' THEN v_first - interval '1 second'
                  WHEN 'after' THEN COALESCE((SELECT greatest(max(er.started_at), max(er.ended_at))
                                                FROM public.event_rounds er WHERE er.event_id = v_job.event_id),
                                             clock_timestamp()) + interval '1 second'
                  ELSE clock_timestamp() END,
                CASE v_place WHEN 'before' THEN 0 WHEN 'after' THEN 100000 ELSE 0 END))
      RETURNING id INTO v_root_id;
      INSERT INTO public.chat_outside_round_threads (conversation_id, root_message_id, place)
      VALUES (v_conv, v_root_id, v_place);
      UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del FROM public.chat_messages m WHERE m.id = v_root_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: outside-rounds root is not available' USING ERRCODE = '42501';
    END IF;
    IF v_since <= v_root_at THEN
      v_root := v_root_id;
    END IF;
  END IF;

  -- Never the channel's top level: a speaker who cannot read this thread's root gets no post (founder, P1592 D1).
  IF v_root IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM public._transcribe_lock_place(v_conv, v_root);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, thread_root_id, is_transcription, created_at)
  VALUES (v_conv, v_speaker, v_line, 'message', v_root, true, clock_timestamp())
  RETURNING id INTO v_msg;
  INSERT INTO public.transcribe_round_clean_posts (job_id, member_id, chunk_ms, chat_message_id)
  VALUES (p_job_id, p_member_id, p_chunk_ms, v_msg);
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public._post_clean_round_item(uuid, uuid, bigint, text) FROM PUBLIC, anon, authenticated;

-- Also on mirror_ai_spend, where nothing changes.
CREATE OR REPLACE FUNCTION public._held_only_in_meeting()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_who uuid := CASE WHEN TG_TABLE_NAME = 'chat_messages' THEN (to_jsonb(NEW) ->> 'author_id')::uuid
                           ELSE (to_jsonb(NEW) ->> 'owner_id')::uuid END;
BEGIN
  -- P1961: a transcript line the server writes (no signed-in caller) is what a guest said while in the meeting; the function that
  -- writes it has checked that. The same exemption as _restrict_guard. A guest's own session never passes here.
  IF TG_TABLE_NAME = 'chat_messages' AND auth.uid() IS NULL AND COALESCE((to_jsonb(NEW) ->> 'is_transcription')::boolean, false) THEN
    RETURN NEW;
  END IF;
  IF public._is_held_account(v_who) AND NOT public._held_in_meeting(v_who) THEN
    RAISE EXCEPTION 'guest: sign up to continue' USING ERRCODE = '42501', HINT = 'p1809_guest';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_only_in_meeting() FROM PUBLIC, anon, authenticated;

-- P1961: whoever leaves or is removed stops recording into that chat at once (was: guests only, P1809). The trigger is unchanged; so
-- is the name, which the trigger holds. transcribe-slice and the upload refuse an ended capture, and starting again needs the chat.
CREATE OR REPLACE FUNCTION public._held_left_stops_recording()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.transcribe_room_members m SET capture_ended_at = now()
    FROM public.transcribe_rooms r
   WHERE r.id = m.room_id AND r.conversation_id = NEW.conversation_id AND m.profile_id = NEW.profile_id AND m.capture_ended_at IS NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_left_stops_recording() FROM PUBLIC, anon, authenticated;
