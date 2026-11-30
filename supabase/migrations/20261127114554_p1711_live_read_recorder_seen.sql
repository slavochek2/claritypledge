-- Migration: P1711 — the chat's live read says when each recorder's seat was last heard from
-- Spec: features/p1711_in_app_calls_in_rooms_step_two.md (review round 121, Opus 1)
-- Guaranteed by: e2e/integration/20261103090000_p1604_transcription_belongs_to_a_chat.spec.ts (the new column),
--   src/tests/p1711-call-auto-transcribe.test.tsx (how a call uses it)
--
-- diffed against: 20261127081735_p1711_live_read_recorder_ids.sql (get_chat_live_transcription: same argument, access
--   check, room choice, ordering, search_path and grants). Change:
--   1. recording_seen_at: for each profile in recording_ids, in the same order, when its seat was last heard from
--      (last_seen_at, which every slice and the paused heartbeat stamp; joined_at for a seat never stamped). A call can
--      then tell a seat still running after someone's connection blipped (its time moves on) from one left behind by a
--      closed tab or an End that never arrived (its time stands still until the server's sweep ends it). Without this,
--      that sweep ending a dead seat read as the person pressing Stop, and stopped the transcript for everyone (round 121,
--      Opus 1). Who sees it: the same callers who see recording_ids; it says only when a seat they already see was active.
--   The return type changes, so the function is dropped and recreated; its grants and COMMENT are set again.
--
-- client-safe: the client before this change ignores the extra column. The new frontend needs it to end a leave after a
--   blip; without it a returning person's later Stop does not count for the others (the safe direction).

DROP FUNCTION IF EXISTS public.get_chat_live_transcription(uuid);

CREATE FUNCTION public.get_chat_live_transcription(p_conversation_id uuid)
 RETURNS TABLE(room_id uuid, room_code text, starter_name text, recording_count integer, i_am_recording boolean,
               recording_ids uuid[], stopped_ids uuid[], room_created_at timestamptz, recording_seen_at timestamptz[])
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
                    WHERE m.room_id = r.id AND m.capture_ended_at IS NOT NULL), '{}'::uuid[]),
         r.created_at,
         COALESCE((SELECT array_agg(COALESCE(m.last_seen_at, m.joined_at) ORDER BY m.joined_at, m.id)
                     FROM public.transcribe_room_members m
                    WHERE m.room_id = r.id AND m.capture_ended_at IS NULL), '{}'::timestamptz[])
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
  'person still recording, how many are, and whether the caller is. P1711: who is recording and who has stopped (profile '
  'ids) and when the room began, and when each recorder''s seat was last heard from (recording_seen_at, in recording_ids '
  'order). Nothing for a chat the caller cannot read.';

REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_chat_live_transcription(uuid) TO authenticated;
