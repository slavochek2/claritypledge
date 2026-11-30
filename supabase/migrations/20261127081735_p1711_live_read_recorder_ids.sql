-- Migration: P1711 — the chat's live read names who records and who stopped, and when the room began
-- Spec: features/p1711_in_app_calls_in_rooms_step_two.md (founder UAT 2026-11-27; review rounds 116 and 117)
-- Guaranteed by: e2e/integration/20261103090000_p1604_transcription_belongs_to_a_chat.spec.ts (the read's new columns),
--   src/tests/p1711-call-auto-transcribe.test.tsx (how a call uses them), e2e/p1711-chat-calls.spec.ts
--
-- diffed against: 20261125104835_p1722_solo_clarify_in_the_mirror.sql (get_chat_live_transcription: same argument, access
--   check, room choice, ordering and grants). Changes:
--   1. recording_ids: the profiles recording now, earliest-joined first. In a call, anyone stopping stops it for everyone and
--      the others join on their own (founder, 2026-11-27); a device joins only a recording someone in its call is making,
--      never one a chat member outside the call started (review round 117, Codex 3).
--   2. stopped_ids: the profiles in the room whose capture has ended. It only grows while the room lasts (unless someone
--      rejoins), so a stop between two reads still shows (round 116, Codex 1), and it names who stopped, so a call counts
--      only a stop by someone still in it, never someone leaving the call or a seat the server ended later (round 117,
--      Codex 3, Opus 5). The call's identity is the profile id (call-pass sets it to the user id).
--   3. room_created_at: the room's start, so a device that joins automatically keeps the room's own capture deadline
--      rather than starting a new window from its join (round 117, Codex 6; P1604 rule 8).
--   4. SET search_path = '' (read accessors, decisions.md P877 convention; round 117, Codex 5, Gemini 4, GLM 4). Every name
--      in the body is schema-qualified; count, array_agg and COALESCE resolve from pg_catalog.
--   Who sees the ids: only a caller with access to the chat (_chat_access_since), who already sees its members and the
--   starter's name; the ids are of people recording in that chat's room.
--   The return type changes, so the function is dropped and recreated (CREATE OR REPLACE cannot change it); its grants
--   and its COMMENT (P1604's, which the drop removes; round 117, Opus 7) are set again.
--
-- client-safe: the client before this change reads only the columns it always had (an extra column is ignored), so this
--   can deploy before the frontend. The new frontend needs it first: without it a call never joins or stops on its own.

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
                    WHERE m.room_id = r.id AND m.capture_ended_at IS NOT NULL), '{}'::uuid[]),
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
  'person still recording, how many are, and whether the caller is. P1711: who is recording and who has stopped (profile '
  'ids) and when the room began. Nothing for a chat the caller cannot read.';

REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_chat_live_transcription(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_chat_live_transcription(uuid) TO authenticated;
