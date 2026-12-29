-- P1946, sixth round: the page behind the "call me back" email shows the person who asks, with their photo, before the sign-in.
-- And an admin, whom no email button signs in, gets the email with the plain link instead of a button that promises it.
--
-- client-safe: two server-role functions change, one answers two more columns; no client calls them.
-- diffed against: 20261229145019_p1946_call_request_sign_in.sql
-- replaces: chat_call_request_link_read (a new return type needs DROP and CREATE; chat_call_request_link_spend looks it up by name)
-- The rules about what a link can do are unchanged from 20261229145019.

DROP FUNCTION IF EXISTS public.chat_call_request_link_read(text);
CREATE FUNCTION public.chat_call_request_link_read(p_token_hash text)
RETURNS TABLE (state text, conversation_id uuid, profile_id uuid, name text, avatar_url text, avatar_color text, has_pledged boolean, asker_name text,
               asker_avatar_url text, asker_avatar_color text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
           WHEN l.used_at IS NOT NULL THEN 'used'
           WHEN l.expires_at <= now() THEN 'expired'
           WHEN m.deleted_at IS NOT NULL OR NOT m.call_request OR left(m.body, 16) IS DISTINCT FROM 'Can you call me?'
                OR ask.id IS NULL OR cv.kind <> 'dm' OR l.profile_id NOT IN (cv.dm_user_a, cv.dm_user_b) OR l.profile_id = m.author_id
                OR public._chat_blocked_either(l.profile_id, m.author_id) THEN 'gone'
           WHEN COALESCE(me.is_admin, false) OR u.is_anonymous OR u.email IS NULL
                OR encode(sha256(convert_to(lower(u.email), 'UTF8')), 'hex') <> l.sent_to_hash THEN 'restricted'
           ELSE 'ok'
         END,
         m.conversation_id, l.profile_id, me.name, me.avatar_url, me.avatar_color, COALESCE(me.has_pledged, false), ask.name,
         ask.avatar_url, ask.avatar_color
    FROM public.chat_call_request_links l
    JOIN public.chat_messages m ON m.id = l.request_id
    JOIN public.chat_conversations cv ON cv.id = m.conversation_id
    JOIN public.profiles me ON me.id = l.profile_id
    JOIN auth.users u ON u.id = l.profile_id
    LEFT JOIN public.profiles ask ON ask.id = m.author_id
   WHERE l.token_hash = p_token_hash;
$$;

REVOKE ALL ON FUNCTION public.chat_call_request_link_read(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_request_link_read(text) TO service_role;

DO $grants$
BEGIN
  IF has_function_privilege('anon', 'public.chat_call_request_link_read(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.chat_call_request_link_read(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1946 grant check: a client role can read the sign-in links';
  END IF;
END;
$grants$;

-- As before, but nothing is filed for an account the link would refuse; the email then goes out with the plain link and without the
-- line about signing in. chat_call_request_link_read still refuses one who becomes an admin later.
CREATE OR REPLACE FUNCTION public.chat_call_request_link_add(p_email uuid, p_token_hash text, p_to text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.chat_call_request_links (token_hash, email_id, request_id, profile_id, sent_to_hash, expires_at)
  SELECT p_token_hash, em.id, em.request_id, em.profile_id, encode(sha256(convert_to(lower(pf.email), 'UTF8')), 'hex'), now() + interval '7 days'
    FROM public.message_alert_emails em JOIN public.profiles pf ON pf.id = em.profile_id
   WHERE em.id = p_email AND em.cadence = 'call_request' AND em.request_id IS NOT NULL AND em.status = 'sending' AND lower(pf.email) = lower(p_to)
     AND NOT COALESCE(pf.is_admin, false)
  ON CONFLICT (email_id) DO UPDATE
    SET token_hash = EXCLUDED.token_hash, sent_to_hash = EXCLUDED.sent_to_hash, created_at = now(), expires_at = EXCLUDED.expires_at
    WHERE public.chat_call_request_links.used_at IS NULL;
  RETURN FOUND;
END;
$$;

NOTIFY pgrst, 'reload schema';
