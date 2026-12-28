-- P1947: a meeting (or a New group) has a useful name from the start.
--
--   1. _chat_circle_title: with no typed name, every member now reads the SAME default, their own name included: the
--      other members' first names in the order they joined, then the host's first name last.
--        only the host            Slava's meeting
--        up to three others       Anna & Slava · Anna, Ben & Slava · Anna, Ben, Chris & Slava
--        more                     Anna, Ben, Chris +24 & Slava
--        no host (guests only)    Ana · Ana & Ben · Ana, Ben, Chris & Dan · Ana, Ben, Chris, Dan +2
--      Members with a blank name are skipped. Nobody with a usable name: "Meeting", as before.
--      The default is worked out on every read and never stored (P1748 review: account erasure could not reach a stored
--      copy). Saved Clarify copies do not call this function and keep saying "Meeting".
--      The default is for members only: a viewer who is not in the chat now (someone who left, reading their old
--      transcription list) gets the typed name or "Meeting".
--   2. circle_invite_prepare: the answer also carries the typed name, for the invitation email.
--
-- diffed against:
--   _chat_circle_title: 20261209141148_p1748_title_trim.sql
--   circle_invite_prepare: 20261209070940_p1748_meeting_review_fixes.sql (one key added to the final answer)
-- client-safe: same signatures and return types. An app or edge function from before this reads a plain name, and
--   ignores the extra key. No table and no row is changed: existing unnamed chats get the default when read.
-- Rollback: re-apply _chat_circle_title and circle_invite_prepare from the two files above.

CREATE OR REPLACE FUNCTION public._chat_circle_title(p_conversation uuid, p_viewer uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT c.title FROM public.chat_conversations c WHERE c.id = p_conversation),
    (WITH host AS MATERIALIZED ( -- once per call: inlined, it runs per member (500 people: 3.3 s, not 11 ms)
       SELECT public._circle_host(p_conversation) AS id -- NULL when only guests are left (P1809)
     ), named AS (
       SELECT split_part(btrim(p.name), ' ', 1) AS first,
              m.profile_id IS NOT DISTINCT FROM h.id AS is_host,
              row_number() OVER (PARTITION BY m.profile_id IS NOT DISTINCT FROM h.id
                                 ORDER BY m.joined_at, m.profile_id) AS n
         FROM public.chat_circle_members m
         JOIN public.profiles p ON p.id = m.profile_id
         CROSS JOIN host h
        WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND NULLIF(btrim(p.name), '') IS NOT NULL
     ), t AS (
       SELECT max(first) FILTER (WHERE is_host) AS host,
              count(*) FILTER (WHERE NOT is_host) AS others,
              array_agg(first ORDER BY n) FILTER (WHERE NOT is_host AND n <= 4) AS firsts
         FROM named
     )
     SELECT CASE
              WHEN t.others = 0 THEN t.host || '''s meeting' -- NULL without a host: falls through to 'Meeting'
              WHEN t.host IS NOT NULL THEN
                array_to_string(t.firsts[1:3], ', ')
                || CASE WHEN t.others > 3 THEN ' +' || (t.others - 3) ELSE '' END
                || ' & ' || t.host
              WHEN t.others = 1 THEN t.firsts[1]
              WHEN t.others <= 4 THEN array_to_string(t.firsts[1:t.others::int - 1], ', ') || ' & ' || t.firsts[t.others::int]
              ELSE array_to_string(t.firsts, ', ') || ' +' || (t.others - 4)
            END
       FROM t
      WHERE EXISTS (SELECT 1 FROM public.chat_circle_members v
                     WHERE v.conversation_id = p_conversation AND v.profile_id = p_viewer AND v.left_at IS NULL)),
    'Meeting');
$$;

REVOKE ALL ON FUNCTION public._chat_circle_title(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.circle_invite_prepare(p_uid uuid, p_conversation uuid, p_email text, p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_email  text := lower(btrim(COALESCE(p_email, '')));
  v_target uuid;
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  -- P1748 review: a closed meeting says so (55000), as the header documents, rather than "only the host".
  IF EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle'
                AND c.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'chat: meeting closed' USING ERRCODE = '55000';
  END IF;
  IF p_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM p_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.account_restrictions r WHERE r.profile_id = p_uid) THEN
    RAISE EXCEPTION 'account restricted' USING ERRCODE = '42501', HINT = 'p1763_restricted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = p_uid) THEN
    RAISE EXCEPTION 'chat: cannot invite' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(v_email) > 254 THEN
    RAISE EXCEPTION 'chat: not an email address' USING ERRCODE = '22023';
  END IF;
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RAISE EXCEPTION 'chat: meeting full' USING ERRCODE = '55000';
  END IF;
  -- P1748 review: third-party addresses are kept only as long as the limits and the ticket need them.
  DELETE FROM public.chat_circle_invites i WHERE i.expires_at < now() - interval '1 day';
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_invite:' || p_uid::text, 0));
  -- P1748 review: the per-address limit spans hosts, so it takes its own lock (after the inviter's, always).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_invite_addr:' || v_email, 0));
  IF (SELECT count(*) FROM public.chat_circle_invites i
       WHERE i.invited_by = p_uid AND i.created_at > now() - interval '24 hours') >= 20
     OR (SELECT count(*) FROM public.chat_circle_invites i
          WHERE i.email = v_email AND i.created_at > now() - interval '1 hour') >= 3 THEN
    RAISE EXCEPTION 'chat: too many invites' USING ERRCODE = '54000';
  END IF;
  SELECT u.id INTO v_target FROM auth.users u WHERE lower(u.email) = v_email LIMIT 1;
  IF v_target IS NOT NULL AND (public._circle_is_member(p_conversation, v_target)
                               OR public._chat_blocked_either(p_uid, v_target)
                               OR public._circle_barred(v_target)) THEN
    -- P1748 review (M1): recorded like a send, so the limits answer the same whether or not there is a block.
    -- Spent at once: never mailed, never redeemable.
    INSERT INTO public.chat_circle_invites (token_hash, conversation_id, email, invited_by, expires_at, used_at)
    VALUES (p_token_hash, p_conversation, v_email, p_uid, now() + interval '7 days', now());
    RETURN jsonb_build_object('outcome', 'skip');
  END IF;
  INSERT INTO public.chat_circle_invites (token_hash, conversation_id, email, invited_by, expires_at, link_code)
  VALUES (p_token_hash, p_conversation, v_email, p_uid, now() + interval '7 days',
          (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = p_conversation)); -- P1748 review (M3)
  RETURN jsonb_build_object('outcome', 'send',
    'host_name', (SELECT p.name FROM public.profiles p WHERE p.id = p_uid),
    -- P1947: the TYPED name only, never the default (it lists members, and this goes to someone who is not one).
    'title', (SELECT NULLIF(btrim(c.title), '') FROM public.chat_conversations c WHERE c.id = p_conversation));
END;
$$;

REVOKE ALL ON FUNCTION public.circle_invite_prepare(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_invite_prepare(uuid, uuid, text, text) TO service_role;
