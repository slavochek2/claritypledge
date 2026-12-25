-- Migration: P1865 — a person the host removed is out of the call's recording too
-- Spec: features/p1865_host_mutes_and_removes_people_in_a_call.md
-- diffed against: 20261208162235_p1799_call_recordings.sql (_call_recording_my_call)
--
-- WHAT CHANGES
--   _call_recording_my_call counts a person as in the call from a pass issued in the last 5 minutes. A person the host
--   removed kept that pass, so for up to 5 minutes they could still start, present in or join the call's recording
--   (call_recording_start and every function behind _call_recording_running_for). One condition added: not removed from
--   that call (chat_call_removals). Nothing else changes; the spec says a removal ends the person's recording as any end does.
-- client-safe: same signature, grants and results.

CREATE OR REPLACE FUNCTION public._call_recording_my_call(p_conversation uuid, p_uid uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL
     AND p_uid IS NOT NULL
     AND public._chat_access_since(p_conversation, p_uid) IS NOT NULL
     AND p_uid IN (SELECT pp.user_id FROM public._chat_call_people(c.id) pp)
     -- P1865: removed by the host from this call
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_removals r WHERE r.call_id = c.id AND r.user_id = p_uid)
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._call_recording_my_call(uuid, uuid) FROM PUBLIC, anon, authenticated;
