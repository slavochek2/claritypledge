-- P1748 /finish round 11 (Gemini, verified): a profile name with a leading space passed the non-blank filter, but
-- split_part on the untrimmed name gave an empty first name, so the derived title read ", Grace". The first name is
-- now taken from the trimmed name.
--
-- diffed against: 20261208135956_p1748_meeting_chats.sql (_chat_circle_title): split_part(p.name, ...) becomes
-- split_part(btrim(p.name), ...); nothing else changes.
-- client-safe: same signature and return type.
-- Rollback: re-apply _chat_circle_title from 20261208135956_p1748_meeting_chats.sql.

CREATE OR REPLACE FUNCTION public._chat_circle_title(p_conversation uuid, p_viewer uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT c.title FROM public.chat_conversations c WHERE c.id = p_conversation),
    (SELECT string_agg(split_part(btrim(p.name), ' ', 1), ', ' ORDER BY m.joined_at, m.profile_id)
       FROM public.chat_circle_members m JOIN public.profiles p ON p.id = m.profile_id
      WHERE m.conversation_id = p_conversation AND m.left_at IS NULL
        AND m.profile_id IS DISTINCT FROM p_viewer AND NULLIF(btrim(p.name), '') IS NOT NULL), -- P1748 review round 11: first name of the trimmed name
    'Meeting');
$$;

REVOKE ALL ON FUNCTION public._chat_circle_title(uuid, uuid) FROM PUBLIC, anon, authenticated;
