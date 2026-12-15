-- new function (circle_door)
-- P1809 (founder, 2026-12-15): the door of a meeting link says who invited the person, before they have an account.
-- The code is the secret (16 random bytes). Whoever holds it learns the host's display name and nothing else: no id, no
-- meeting, no members. A dead link, or a code that is no code, answers 'gone', as circle_peek does for a signed-in person.
-- client-safe: a new function; an older client never calls it.
-- Rollback: DROP FUNCTION public.circle_door(text); the door then says "Join the meeting".
CREATE OR REPLACE FUNCTION public.circle_door(p_code text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT jsonb_build_object('state', 'open', 'host_name', p.name)
       FROM public.chat_circle_links l
       JOIN public.profiles p ON p.id = public._circle_host(l.conversation_id)
      WHERE l.code = btrim(COALESCE(p_code, ''))),
    jsonb_build_object('state', 'gone'));
$$;
REVOKE ALL ON FUNCTION public.circle_door(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_door(text) TO anon, authenticated;
