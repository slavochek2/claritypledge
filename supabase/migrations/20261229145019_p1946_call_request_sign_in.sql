-- P1946, fifth round: the email that asks somebody to call back signs them in with one press, as event emails do (P1380).
--
-- client-safe: one new table and three new functions, all for the server role only; nothing existing changes.
-- new function: chat_call_request_link_add, chat_call_request_link_read, chat_call_request_link_spend
-- KILL SWITCH: `UPDATE public.chat_call_request_links SET used_at = now() WHERE used_at IS NULL` ends every open link; the
--   email's button then leads to the normal login and on to the same page.
--
-- The email carries 32 random bytes; only their SHA-256 is stored, so reading this table signs nobody in. A link names no
-- person and no page: both come from the email it was made for.

CREATE TABLE IF NOT EXISTS public.chat_call_request_links (
  token_hash   text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  -- one link per email: a send that is tried again replaces it
  email_id     uuid NOT NULL UNIQUE REFERENCES public.message_alert_emails (id) ON DELETE CASCADE,
  request_id   uuid NOT NULL REFERENCES public.chat_messages (id) ON DELETE CASCADE,
  profile_id   uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  -- SHA-256 of the address it was mailed to: somebody who moved to another address is not signed in from the old mailbox
  sent_to_hash text NOT NULL CHECK (sent_to_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz
);
CREATE INDEX IF NOT EXISTS chat_call_request_links_request_idx ON public.chat_call_request_links (request_id);
CREATE INDEX IF NOT EXISTS chat_call_request_links_profile_idx ON public.chat_call_request_links (profile_id);

COMMENT ON TABLE public.chat_call_request_links IS
  'P1946: hashed single-use sign-in links behind the button of a call-request email. Server role only, through its three functions.';

ALTER TABLE public.chat_call_request_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_call_request_links FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS p1809_no_held_accounts ON public.chat_call_request_links;
CREATE POLICY p1809_no_held_accounts ON public.chat_call_request_links AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()));

-- Files the link of a call-request email that is being sent now. Whose it is comes from the email, never from the caller. `p_to` is
-- the address it goes to: when the person has another one by now, nothing is filed.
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
  ON CONFLICT (email_id) DO UPDATE
    SET token_hash = EXCLUDED.token_hash, sent_to_hash = EXCLUDED.sent_to_hash, created_at = now(), expires_at = EXCLUDED.expires_at
    WHERE public.chat_call_request_links.used_at IS NULL;
  RETURN FOUND;
END;
$$;

-- What a link can do now. Spends nothing. No row: no such link.
--   ok          signs its person in
--   used, expired
--   gone        withdrawn, asked again since, one of the two is gone or blocked the other
--   restricted  an account that never signs in from an email button: an admin, a guest, or one whose address changed since
CREATE OR REPLACE FUNCTION public.chat_call_request_link_read(p_token_hash text)
RETURNS TABLE (state text, conversation_id uuid, profile_id uuid, name text, avatar_url text, avatar_color text, has_pledged boolean, asker_name text)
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
         m.conversation_id, l.profile_id, me.name, me.avatar_url, me.avatar_color, COALESCE(me.has_pledged, false), ask.name
    FROM public.chat_call_request_links l
    JOIN public.chat_messages m ON m.id = l.request_id
    JOIN public.chat_conversations cv ON cv.id = m.conversation_id
    JOIN public.profiles me ON me.id = l.profile_id
    JOIN auth.users u ON u.id = l.profile_id
    LEFT JOIN public.profiles ask ON ask.id = m.author_id
   WHERE l.token_hash = p_token_hash;
$$;

-- Uses the link up and says who may be signed in; NULL when it cannot be used. Of two presses at once one gets the answer: the
-- second waits for the row and finds used_at set.
CREATE OR REPLACE FUNCTION public.chat_call_request_link_spend(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile uuid;
BEGIN
  PERFORM 1 FROM public.chat_call_request_links l WHERE l.token_hash = p_token_hash AND l.used_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.profile_id INTO v_profile FROM public.chat_call_request_link_read(p_token_hash) r WHERE r.state = 'ok';
  IF v_profile IS NULL THEN RETURN NULL; END IF;
  UPDATE public.chat_call_request_links l SET used_at = now() WHERE l.token_hash = p_token_hash;
  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION public.chat_call_request_link_add(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_call_request_link_read(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_call_request_link_spend(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_request_link_add(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_call_request_link_read(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_call_request_link_spend(text) TO service_role;

DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.chat_call_request_link_add(uuid,text,text)', 'public.chat_call_request_link_read(text)', 'public.chat_call_request_link_spend(text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1946 grant check: a client role can execute %', f;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.chat_call_request_links', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('anon', 'public.chat_call_request_links', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'P1946 grant check: a client role can reach the sign-in links';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';
