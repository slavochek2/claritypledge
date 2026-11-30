-- Migration: P1711 — a call stops for everyone only on a Stop someone pressed
-- Spec: features/p1711_in_app_calls_in_rooms_step_two.md (review round 122)
-- Guaranteed by: e2e/integration/20261103090000_p1604_transcription_belongs_to_a_chat.spec.ts (who the read lists as stopped),
--   src/tests/p1711-stop-by-hand.test.tsx (the service sends the flag, the automatic stop does not),
--   src/tests/p1604-provider-session-rules.test.tsx and src/tests/p1604-room-page.test.tsx (the provider and the room page
--   pass a Stop on), and the Stop-button tests in p1307, p1369, p1388, p1604-chat-banner and p1711-founder-1126
--
-- diffed against: 20261103090100_p1604_transcription_belongs_to_a_chat_rooms.sql (end_transcribe_room_capture: same lock,
--   first-wins end, membership check, room close and grants) and 20261127114554_p1711_live_read_recorder_seen.sql
--   (get_chat_live_transcription: same argument, access check, room choice, ordering and grants). Changes:
--   1. transcribe_room_members.capture_stopped_at: set to the seat's end time only when its owner ended it by pressing Stop.
--      A seat ended any other way (the server's sweep, End call, a closed tab, a microphone that would not open) never gets
--      it, and a re-join clears capture_ended_at, so "capture_stopped_at = capture_ended_at" holds exactly for a seat whose
--      current end is its owner's Stop. Writable only through end_transcribe_room_capture (P1315 revoked direct writes).
--   2. end_transcribe_room_capture gains p_stop boolean DEFAULT false. A caller that does not say it is a Stop records a
--      plain end, so a missed flag keeps the others recording and never stops them. Only the first end of a seat is
--      stamped, as for capture_ended_at.
--   3. get_chat_live_transcription: stopped_ids lists only seats ended by their owner's Stop. Until now it listed every
--      ended seat, and a call had to guess from who was in it whether an end was a Stop; rounds 118 to 121 kept finding
--      ends that read as one (the sweep, a failed microphone, an End call seen by a device that began recording later). The
--      round 121 recording_seen_at column, added only for that guess, is dropped again; it never reached prod.
--   Both functions are dropped and recreated (a new argument, a changed return type); grants and COMMENTs are set again.
--
-- client-safe: the client before this change calls end_transcribe_room_capture with p_room_id only, which the default
--   keeps working, and reads stopped_ids as before (it then sees fewer ids: fewer automatic stops, the safe direction).
--   Apply before the frontend that sends p_stop.

ALTER TABLE public.transcribe_room_members ADD COLUMN IF NOT EXISTS capture_stopped_at timestamptz;

COMMENT ON COLUMN public.transcribe_room_members.capture_stopped_at IS
  'P1711: the end time of this seat when its owner ended it by pressing Stop (end_transcribe_room_capture, p_stop). Equal '
  'to capture_ended_at exactly while that end was a Stop; never set by the sweep or any other end.';

DROP FUNCTION IF EXISTS public.end_transcribe_room_capture(uuid);
DROP FUNCTION IF EXISTS public.end_transcribe_room_capture(uuid, boolean);

CREATE FUNCTION public.end_transcribe_room_capture(p_room_id uuid, p_stop boolean DEFAULT false)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_ended_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  -- the lock enter, join, end and the sweep all take: a Stop and a join cannot both win
  PERFORM public._transcribe_lock_rooms(ARRAY[p_room_id]);

  -- First-wins for both: a second end (a Stop after the sweep, or the reverse) changes neither.
  UPDATE public.transcribe_room_members AS m
     SET capture_ended_at   = COALESCE(m.capture_ended_at, now()),
         capture_stopped_at = CASE WHEN m.capture_ended_at IS NULL AND p_stop THEN now() ELSE m.capture_stopped_at END
   WHERE m.room_id = p_room_id AND m.profile_id = v_uid
  RETURNING m.capture_ended_at INTO v_ended_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not a member of this room' USING ERRCODE = '42501';
  END IF;

  PERFORM public._transcribe_close_room_if_idle(p_room_id);
  RETURN v_ended_at;
END;
$$;

COMMENT ON FUNCTION public.end_transcribe_room_capture(uuid, boolean) IS
  'P1307 Decision 1: ends the CALLER''s own capture in a transcribe room (first-wins). Never ends '
  'the room and never touches another member. Derives the member from auth.uid(); do not add a '
  'member id argument. P1711: p_stop true when the person pressed Stop, which a call in their chat '
  'reads as a Stop for everyone (capture_stopped_at).';

REVOKE ALL ON FUNCTION public.end_transcribe_room_capture(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.end_transcribe_room_capture(uuid, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.end_transcribe_room_capture(uuid, boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.get_chat_live_transcription(uuid);

CREATE FUNCTION public.get_chat_live_transcription(p_conversation_id uuid)
 RETURNS TABLE(room_id uuid, room_code text, starter_name text, recording_count integer, i_am_recording boolean,
               recording_ids uuid[], stopped_ids uuid[], room_created_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = ''
AS $function$
  SELECT r.id, r.code,
         (SELECT m.display_name FROM public.transcribe_room_members m
           WHERE m.room_id = r.id AND m.capture_ended_at IS NULL ORDER BY m.joined_at, m.id LIMIT 1),
         (SELECT count(*)::integer FROM public.transcribe_room_members m
           WHERE m.room_id = r.id AND m.capture_ended_at IS NULL),
         EXISTS (SELECT 1 FROM public.transcribe_room_members m
                  WHERE m.room_id = r.id AND m.profile_id = auth.uid() AND m.capture_ended_at IS NULL),
         COALESCE((SELECT array_agg(m.profile_id ORDER BY m.joined_at, m.id) FROM public.transcribe_room_members m
                    WHERE m.room_id = r.id AND m.capture_ended_at IS NULL), '{}'::uuid[]),
         COALESCE((SELECT array_agg(m.profile_id ORDER BY m.profile_id) FROM public.transcribe_room_members m
                    WHERE m.room_id = r.id AND m.capture_ended_at IS NOT NULL
                      AND m.capture_stopped_at = m.capture_ended_at), '{}'::uuid[]),
         r.created_at
    FROM public.chat_conversations c
    JOIN public.transcribe_rooms r
      ON r.ended_at IS NULL AND (r.conversation_id = c.id OR (c.event_id IS NOT NULL AND r.event_id = c.event_id))
   WHERE c.id = p_conversation_id -- P1722: the Mirror is no longer left out (the access check below limits it to its owner)
     AND auth.uid() IS NOT NULL
     AND public._chat_access_since(c.id, auth.uid()) IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.transcribe_room_members m WHERE m.room_id = r.id AND m.capture_ended_at IS NULL)
   ORDER BY r.created_at DESC
   LIMIT 1;
$function$;

COMMENT ON FUNCTION public.get_chat_live_transcription(uuid) IS
  'P1604: the live transcription session of a chat the caller can read, if anyone is recording in it: the room, the earliest '
  'person still recording, how many are, and whether the caller is. P1711: who is recording and who pressed Stop (profile '
  'ids; a seat ended any other way is in neither list), and when the room began. Nothing for a chat the caller cannot read.';

REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_chat_live_transcription(uuid) TO authenticated;
