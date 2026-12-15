-- new function (_held_was_in_call)
-- P1809: a guest learns why the call they were in ended. The call's end also ends their seat (_held_call_ended), so the
-- meeting's own policy no longer shows them the row, and the screen said "You were removed from the call" at the time limit.
-- Only the call's row, only once it has ended, only for a held account a pass was issued to (passes are kept 2 days).
-- client-safe: one more readable row; the app already reads it (use-server-end-reason.ts).
-- Rollback: DROP POLICY p1809_held_reads_own_ended_call ON public.chat_calls; DROP FUNCTION public._held_was_in_call(uuid);
CREATE OR REPLACE FUNCTION public._held_was_in_call(p_call uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public._is_held_caller()
     AND EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = p_call AND p.user_id = auth.uid())
$$;
REVOKE ALL ON FUNCTION public._held_was_in_call(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._held_was_in_call(uuid) TO authenticated;

DROP POLICY IF EXISTS p1809_held_reads_own_ended_call ON public.chat_calls;
CREATE POLICY p1809_held_reads_own_ended_call ON public.chat_calls FOR SELECT TO authenticated
  USING (ended_at IS NOT NULL AND (SELECT public._is_held_caller()) AND public._held_was_in_call(id));
