-- P1964: the Members list of a group or meeting says who was in it and is not now.
--
-- client-safe: one new read-only function. No existing signature, grant, policy or answer changes: circle_members and
-- circle_guests keep answering with current members only (Add people and the counts read them).
-- Rollback: DROP FUNCTION public.circle_left(uuid). The list then shows its current members only.
--
-- Not in _held_functions(): a guest in the meeting has no members list, and the gate refuses them (P1809).

SET LOCAL lock_timeout = '3s';

-- new function
-- Everyone out of the group, most recent first: they left, their call ended or the host removed them. The answer does not say
-- which, nor when.
-- Only for someone in it now; empty for anyone else, as circle_members. profile_id settles guests whom one call's end took out
-- in the same instant.
CREATE OR REPLACE FUNCTION public.circle_left(p_conversation uuid)
RETURNS TABLE (profile_id uuid, is_guest boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.profile_id, public._is_held_account(m.profile_id)
    FROM public.chat_circle_members m
   WHERE m.conversation_id = p_conversation AND m.left_at IS NOT NULL
     AND public._circle_is_member(p_conversation, auth.uid())
   ORDER BY m.left_at DESC, m.profile_id
   LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.circle_left(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_left(uuid) TO authenticated;
COMMENT ON FUNCTION public.circle_left(uuid) IS
  'P1964: who was in a group or meeting and is not now, the 100 most recent, for its current members only.';
