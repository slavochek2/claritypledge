-- P1748: New meeting from Chats. A meeting is a group chat made by people (kind 'circle'), with an
-- explicit member list, a link people ask to join through, and email invites (the email invite's edge
-- function is supabase/functions/meeting-invite).
--
-- diffed against: each redefined function's latest definition, extracted verbatim and changed only where
-- marked P1748, in these files:
--   _chat_access_since, _chat_my_conversations: 20261019203000_p1512_clarity_chat.sql
--   _lg_conv_opted_in, _lg_assert_chat_pair, lg_set_chat_optin, lg_get_chat_optins, lg_start_round:
--     20261204060808_p1776_listening_game_in_chat_calls.sql
--   clarify_chat_message: 20261104150000_p1604_mirror_session_transcript.sql
--   clarify_start_chat: 20261204100000_p1775_new_point_without_anchor.sql
--   clarify_start_recording, _transcribe_chat_name: 20261125104835_p1722_solo_clarify_in_the_mirror.sql
--   get_my_chats: 20261203151526_p1774_last_message_skips_removed_rounds.sql
--   mirror_ask: 20261020213000_p1520_mirror_v2.sql; _mirror_begin_job: 20261105233100_p1619_review_fixes.sql
--   the a_restrict trigger on chat_conversations: 20261204015720_p1763_report_restrict.sql
--
-- Who is in: a member row without left_at, of a chat that is not closed, reads from the beginning (decision 8).
-- The host is derived (_circle_host), never stored. Every way in locks the chat row, then the P1751 pair locks
-- between the newcomer and each member in sorted order (the lock block_user takes), then checks cap and blocks.
-- The new tables are read only through these functions: RLS on, no policies, no grants.
--
-- client-safe: every REVOKE is on a function this migration creates (no deployed client calls them); the redefined
-- functions keep their signatures and return shapes; a 'circle' row can only exist after a client that creates one
-- (this release) is deployed, so an older client never receives the new kind.
-- Rollback: the meeting functions can be dropped and the kind removed only after deleting every 'circle'
-- conversation; the redefined functions return to the files above.

-- ============================================================================
-- 1. The kind and its tables
-- ============================================================================
ALTER TABLE public.chat_conversations ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE public.chat_conversations DROP CONSTRAINT IF EXISTS chat_conversations_kind_check;
ALTER TABLE public.chat_conversations ADD CONSTRAINT chat_conversations_kind_check
  CHECK (kind IN ('dm', 'group', 'event', 'mirror', 'circle'));

ALTER TABLE public.chat_conversations DROP CONSTRAINT IF EXISTS chat_conversations_shape;
ALTER TABLE public.chat_conversations ADD CONSTRAINT chat_conversations_shape CHECK (
     (kind = 'group'  AND org_id IS NOT NULL AND event_id IS NULL AND owner_id IS NULL
                      AND dm_user_a IS NULL AND dm_user_b IS NULL)
  OR (kind = 'event'  AND event_id IS NOT NULL AND org_id IS NULL AND owner_id IS NULL
                      AND dm_user_a IS NULL AND dm_user_b IS NULL)
  OR (kind = 'mirror' AND owner_id IS NOT NULL AND org_id IS NULL AND event_id IS NULL
                      AND dm_user_a IS NULL AND dm_user_b IS NULL)
  OR (kind = 'dm'     AND org_id IS NULL AND event_id IS NULL AND owner_id IS NULL
                      AND (dm_user_a IS NULL OR dm_user_b IS NULL OR dm_user_a < dm_user_b))
  -- P1748: a meeting has none of the above; created_by is SET NULL when its creator is erased
  OR (kind = 'circle' AND org_id IS NULL AND event_id IS NULL AND owner_id IS NULL
                      AND dm_user_a IS NULL AND dm_user_b IS NULL)
);
ALTER TABLE public.chat_conversations DROP CONSTRAINT IF EXISTS chat_conversations_closed_circle_only;
ALTER TABLE public.chat_conversations ADD CONSTRAINT chat_conversations_closed_circle_only
  CHECK (closed_at IS NULL OR kind = 'circle');
CREATE INDEX IF NOT EXISTS chat_conversations_circle_created_by
  ON public.chat_conversations (created_by, created_at) WHERE kind = 'circle';

CREATE TABLE IF NOT EXISTS public.chat_circle_members (
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  joined_at       timestamptz NOT NULL DEFAULT now(),
  left_at         timestamptz,
  way             text NOT NULL CHECK (way IN ('host', 'email', 'link')),
  PRIMARY KEY (conversation_id, profile_id)
);
CREATE INDEX IF NOT EXISTS chat_circle_members_active
  ON public.chat_circle_members (profile_id) WHERE left_at IS NULL;

CREATE TABLE IF NOT EXISTS public.chat_circle_links (
  conversation_id uuid PRIMARY KEY REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  code            text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{22}$'), -- 16 random bytes, base64url
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_circle_requests (
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status          text NOT NULL CHECK (status IN ('waiting', 'declined')),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz,
  PRIMARY KEY (conversation_id, profile_id)
);

-- Kept after use and after the meeting closes: the invite limits count these rows.
CREATE TABLE IF NOT EXISTS public.chat_circle_invites (
  token_hash      text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  email           text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  invited_by      uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz
);
CREATE INDEX IF NOT EXISTS chat_circle_invites_by ON public.chat_circle_invites (invited_by, created_at);
CREATE INDEX IF NOT EXISTS chat_circle_invites_email ON public.chat_circle_invites (email, created_at);

ALTER TABLE public.chat_circle_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_circle_links    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_circle_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_circle_invites  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_circle_members, public.chat_circle_links, public.chat_circle_requests,
              public.chat_circle_invites FROM PUBLIC, anon, authenticated;

-- P1763: a restricted account cannot start a meeting, as it cannot start a 1:1.
DROP TRIGGER IF EXISTS a_restrict ON public.chat_conversations;
CREATE TRIGGER a_restrict BEFORE INSERT ON public.chat_conversations FOR EACH ROW WHEN (NEW.kind IN ('dm', 'circle'))
  EXECUTE FUNCTION public._restrict_guard('created_by', '', '');

-- ============================================================================
-- 2. Helpers (internal: no client grants)
-- ============================================================================
-- At most this many members, the call's people_per_call (P1711 _chat_call_limits), so a call can never overflow.
CREATE OR REPLACE FUNCTION public._circle_cap()
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 8 $$;

CREATE OR REPLACE FUNCTION public._circle_is_member(p_conversation uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.chat_circle_members m
      JOIN public.chat_conversations c ON c.id = m.conversation_id
     WHERE m.conversation_id = p_conversation AND m.profile_id = p_uid AND m.left_at IS NULL
       AND c.kind = 'circle' AND c.closed_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public._circle_count(p_conversation uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*)::integer FROM public.chat_circle_members m
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL;
$$;

-- The host: the creator while a member, else the member who joined earliest. NULL when nobody is left.
CREATE OR REPLACE FUNCTION public._circle_host(p_conversation uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.profile_id
    FROM public.chat_circle_members m
    JOIN public.chat_conversations c ON c.id = m.conversation_id
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND c.closed_at IS NULL
   ORDER BY (m.profile_id IS DISTINCT FROM c.created_by), m.joined_at, m.profile_id
   LIMIT 1;
$$;

-- The meeting's name as p_viewer sees it: its title, else the other members' first names, else 'Meeting'.
CREATE OR REPLACE FUNCTION public._chat_circle_title(p_conversation uuid, p_viewer uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT c.title FROM public.chat_conversations c WHERE c.id = p_conversation),
    (SELECT string_agg(split_part(p.name, ' ', 1), ', ' ORDER BY m.joined_at, m.profile_id)
       FROM public.chat_circle_members m JOIN public.profiles p ON p.id = m.profile_id
      WHERE m.conversation_id = p_conversation AND m.left_at IS NULL
        AND m.profile_id IS DISTINCT FROM p_viewer AND NULLIF(btrim(p.name), '') IS NOT NULL),
    'Meeting');
$$;

-- Locks every (newcomer, member) pair the way block_user and start_dm do (P1751 lock (3)), in sorted order, so a
-- block between the newcomer and a member cannot commit between the check and the insert. Caller holds the chat row.
CREATE OR REPLACE FUNCTION public._circle_lock_pairs(p_conversation uuid, p_newcomer uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  FOR v_key IN
    SELECT 'chat_pair:' || LEAST(p_newcomer, m.profile_id)::text || ':' || GREATEST(p_newcomer, m.profile_id)::text AS k
      FROM public.chat_circle_members m
     WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND m.profile_id <> p_newcomer
     ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public._circle_blocked_with_member(p_conversation uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_circle_members m
     WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND m.profile_id <> p_uid
       AND public._chat_blocked_either(p_uid, m.profile_id));
$$;

-- Adds p_uid as a member (or back, after leaving). Caller holds the chat row and the pair locks and has checked
-- the cap and the blocks. Any request of theirs is done with.
CREATE OR REPLACE FUNCTION public._circle_add(p_conversation uuid, p_uid uuid, p_way text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.chat_circle_members (conversation_id, profile_id, joined_at, left_at, way)
  VALUES (p_conversation, p_uid, now(), NULL, p_way)
  ON CONFLICT (conversation_id, profile_id)
  DO UPDATE SET left_at = NULL, joined_at = now(), way = EXCLUDED.way;
  DELETE FROM public.chat_circle_requests r WHERE r.conversation_id = p_conversation AND r.profile_id = p_uid;
END;
$$;

CREATE OR REPLACE FUNCTION public._circle_new_code()
RETURNS text
LANGUAGE sql VOLATILE SET search_path = ''
AS $$ SELECT translate(rtrim(encode(extensions.gen_random_bytes(16), 'base64'), '='), '+/', '-_') $$;

-- Records a wait for p_uid unless they were declined; returns the state they are in.
CREATE OR REPLACE FUNCTION public._circle_request(p_conversation uuid, p_uid uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT r.status INTO v_status FROM public.chat_circle_requests r
   WHERE r.conversation_id = p_conversation AND r.profile_id = p_uid;
  IF v_status IS NOT NULL THEN
    RETURN v_status;
  END IF;
  IF (SELECT count(*) FROM public.chat_circle_requests r
       WHERE r.conversation_id = p_conversation AND r.status = 'waiting') >= 20 THEN
    RETURN 'full';
  END IF;
  INSERT INTO public.chat_circle_requests (conversation_id, profile_id, status)
  VALUES (p_conversation, p_uid, 'waiting')
  ON CONFLICT (conversation_id, profile_id) DO NOTHING;
  RETURN 'waiting';
END;
$$;

REVOKE ALL ON FUNCTION public._circle_cap() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_is_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_count(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_host(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._chat_circle_title(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_lock_pairs(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_blocked_with_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_add(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_new_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._circle_request(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. What people call (authenticated)
-- ============================================================================
-- New meeting: the chat, its creator as the first member, and its link. 20 a day per person; agents never.
CREATE OR REPLACE FUNCTION public.circle_create(p_title text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_id   uuid;
  v_code text := public._circle_new_code();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RAISE EXCEPTION 'chat: cannot start a meeting' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_create:' || v_uid::text, 0));
  IF (SELECT count(*) FROM public.chat_conversations c
       WHERE c.kind = 'circle' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'chat: too many new meetings today' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.chat_conversations (kind, created_by, title)
  VALUES ('circle', v_uid, NULLIF(btrim(COALESCE(p_title, '')), ''))
  RETURNING id INTO v_id;
  INSERT INTO public.chat_circle_members (conversation_id, profile_id, way) VALUES (v_id, v_uid, 'host');
  INSERT INTO public.chat_circle_links (conversation_id, code) VALUES (v_id, v_code);
  RETURN jsonb_build_object('conversation_id', v_id, 'code', v_code);
END;
$$;

-- A member's view of the meeting: its link, whether they are the host, and how many are in it.
CREATE OR REPLACE FUNCTION public.circle_info(p_conversation uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._circle_is_member(p_conversation, v_uid) THEN
    RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'code', (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = p_conversation),
    'is_host', public._circle_host(p_conversation) = v_uid,
    'members', public._circle_count(p_conversation),
    'cap', public._circle_cap());
END;
$$;

-- Host: a new link stops the old one; people the host declined may ask again through it.
CREATE OR REPLACE FUNCTION public.circle_new_link(p_conversation uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_code text := public._circle_new_code();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.chat_circle_links (conversation_id, code) VALUES (p_conversation, v_code)
  ON CONFLICT (conversation_id) DO UPDATE SET code = EXCLUDED.code, created_at = now();
  DELETE FROM public.chat_circle_requests r WHERE r.conversation_id = p_conversation AND r.status = 'declined';
  RETURN v_code;
END;
$$;

-- What the link page shows, without asking. state: member | can_ask | waiting | declined | full | gone.
-- 'gone' covers an unknown code, a replaced link and a closed meeting alike, so codes cannot be probed.
CREATE OR REPLACE FUNCTION public.circle_peek(p_code text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_conv   uuid;
  v_host   uuid;
  v_status text;
  v_state  text;
  v_p      public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT l.conversation_id INTO v_conv FROM public.chat_circle_links l WHERE l.code = btrim(COALESCE(p_code, ''));
  v_host := CASE WHEN v_conv IS NOT NULL THEN public._circle_host(v_conv) END;
  IF v_host IS NULL OR EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  IF public._circle_is_member(v_conv, v_uid) THEN
    v_state := 'member';
  ELSE
    SELECT r.status INTO v_status FROM public.chat_circle_requests r
     WHERE r.conversation_id = v_conv AND r.profile_id = v_uid;
    v_state := COALESCE(v_status,
                 CASE WHEN public._circle_count(v_conv) >= public._circle_cap() THEN 'full' ELSE 'can_ask' END);
  END IF;
  SELECT * INTO v_p FROM public.profiles p WHERE p.id = v_host;
  RETURN jsonb_build_object(
    'state', v_state,
    'conversation_id', CASE WHEN v_state = 'member' THEN v_conv END,
    'host_name', v_p.name, 'host_avatar_url', v_p.avatar_url, 'host_avatar_color', v_p.avatar_color,
    'host_has_pledged', COALESCE(v_p.has_pledged, false));
END;
$$;

-- Ask to join through the link. Returns the state the person is now in (as circle_peek).
CREATE OR REPLACE FUNCTION public.circle_ask(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_conv  uuid;
  v_state text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT l.conversation_id INTO v_conv FROM public.chat_circle_links l WHERE l.code = btrim(COALESCE(p_code, ''));
  IF v_conv IS NOT NULL THEN
    PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv FOR UPDATE;
  END IF;
  IF v_conv IS NULL OR public._circle_host(v_conv) IS NULL
     OR EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  IF NOT public._circle_is_member(v_conv, v_uid) THEN
    IF public._circle_count(v_conv) >= public._circle_cap()
       AND NOT EXISTS (SELECT 1 FROM public.chat_circle_requests r WHERE r.conversation_id = v_conv AND r.profile_id = v_uid) THEN
      v_state := 'full';
    ELSE
      v_state := public._circle_request(v_conv, v_uid);
    END IF;
    IF v_state <> 'waiting' THEN
      RETURN public.circle_peek(p_code) || jsonb_build_object('state', v_state);
    END IF;
  END IF;
  RETURN public.circle_peek(p_code);
END;
$$;

-- Stop waiting.
CREATE OR REPLACE FUNCTION public.circle_cancel_ask(p_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.chat_circle_requests r
   USING public.chat_circle_links l
   WHERE l.code = btrim(COALESCE(p_code, '')) AND r.conversation_id = l.conversation_id
     AND r.profile_id = auth.uid() AND r.status = 'waiting';
END;
$$;

-- The host's waiting list. Anyone else gets nothing. Someone with a block either way with the host never shows.
CREATE OR REPLACE FUNCTION public.circle_waiting(p_conversation uuid)
RETURNS TABLE (profile_id uuid, name text, avatar_url text, avatar_color text, has_pledged boolean, requested_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.name, p.avatar_url, p.avatar_color, COALESCE(p.has_pledged, false), r.requested_at
    FROM public.chat_circle_requests r
    JOIN public.profiles p ON p.id = r.profile_id
   WHERE r.conversation_id = p_conversation AND r.status = 'waiting'
     AND (SELECT auth.uid()) IS NOT NULL
     AND public._circle_host(p_conversation) = (SELECT auth.uid())
     AND NOT public._chat_blocked_either((SELECT auth.uid()), r.profile_id)
   ORDER BY r.requested_at, p.id
   LIMIT 20;
$$;

-- Host: let one waiting person in. 'ok' | 'blocked' (a block with a member: the request is declined, and the host
-- is told only that they can't join) | 'full' | 'gone' (no such wait).
CREATE OR REPLACE FUNCTION public.circle_let_in(p_conversation uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_circle_requests r
                  WHERE r.conversation_id = p_conversation AND r.profile_id = p_profile AND r.status = 'waiting')
     OR public._chat_blocked_either(v_uid, p_profile) THEN
    RETURN 'gone';
  END IF;
  PERFORM public._circle_lock_pairs(p_conversation, p_profile);
  IF public._circle_blocked_with_member(p_conversation, p_profile) THEN
    UPDATE public.chat_circle_requests r SET status = 'declined', decided_at = now()
     WHERE r.conversation_id = p_conversation AND r.profile_id = p_profile;
    RETURN 'blocked';
  END IF;
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RETURN 'full';
  END IF;
  PERFORM public._circle_add(p_conversation, p_profile, 'link');
  RETURN 'ok';
END;
$$;

CREATE OR REPLACE FUNCTION public.circle_decline(p_conversation uuid, p_profile uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_circle_requests r SET status = 'declined', decided_at = now()
   WHERE r.conversation_id = p_conversation AND r.profile_id = p_profile AND r.status = 'waiting';
END;
$$;

-- Leave the meeting chat. The host role passes on by itself (_circle_host). The last one out closes it: its link
-- and waiting requests go, and its email invites stop working.
CREATE OR REPLACE FUNCTION public.circle_leave(p_conversation uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF NOT public._circle_is_member(p_conversation, v_uid) THEN
    RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
  END IF;
  -- As leaving an organization (P1776 _trg_lg_on_membership_delete): their open round ends, their yes is cleared.
  PERFORM public._lg_end_user_rounds_in_conv(p_conversation, v_uid, 'left');
  UPDATE public.chat_listening_optins
     SET opted_in = false, updated_at = now()
   WHERE conversation_id = p_conversation AND user_id = v_uid AND opted_in;
  UPDATE public.chat_circle_members m SET left_at = now()
   WHERE m.conversation_id = p_conversation AND m.profile_id = v_uid;
  IF public._circle_count(p_conversation) = 0 THEN
    UPDATE public.chat_conversations c SET closed_at = now() WHERE c.id = p_conversation;
    DELETE FROM public.chat_circle_links l WHERE l.conversation_id = p_conversation;
    DELETE FROM public.chat_circle_requests r WHERE r.conversation_id = p_conversation;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.circle_create(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_info(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_new_link(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_peek(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_ask(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_cancel_ask(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_waiting(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_let_in(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_decline(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_leave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_create(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_info(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_new_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_peek(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_ask(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_cancel_ask(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_waiting(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_let_in(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_decline(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_leave(uuid) TO authenticated;

-- ============================================================================
-- 4. Email invites (service role: the meeting-invite edge function)
-- ============================================================================
-- Records an invite the function is about to mail. Returns jsonb {outcome, host_name}:
--   'send'    the row is stored; mail it.
--   'skip'    nothing to mail, and the host is told it was sent: the address is already a member, or its account has
--             a block either way with the host (the host must not learn of a block they did not make).
-- Raises: 42501 not the host / restricted inviter; 55000 closed or full; 54000 a limit (20 a day per inviter,
-- 3 an hour per address).
CREATE OR REPLACE FUNCTION public.circle_invite_prepare(p_uid uuid, p_conversation uuid, p_email text, p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_email  text := lower(btrim(COALESCE(p_email, '')));
  v_target uuid;
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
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
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_invite:' || p_uid::text, 0));
  IF (SELECT count(*) FROM public.chat_circle_invites i
       WHERE i.invited_by = p_uid AND i.created_at > now() - interval '24 hours') >= 20
     OR (SELECT count(*) FROM public.chat_circle_invites i
          WHERE i.email = v_email AND i.created_at > now() - interval '1 hour') >= 3 THEN
    RAISE EXCEPTION 'chat: too many invites' USING ERRCODE = '54000';
  END IF;
  SELECT u.id INTO v_target FROM auth.users u WHERE lower(u.email) = v_email LIMIT 1;
  IF v_target IS NOT NULL AND (public._circle_is_member(p_conversation, v_target)
                               OR public._chat_blocked_either(p_uid, v_target)) THEN
    RETURN jsonb_build_object('outcome', 'skip');
  END IF;
  INSERT INTO public.chat_circle_invites (token_hash, conversation_id, email, invited_by, expires_at)
  VALUES (p_token_hash, p_conversation, v_email, p_uid, now() + interval '7 days');
  RETURN jsonb_build_object('outcome', 'send',
    'host_name', (SELECT p.name FROM public.profiles p WHERE p.id = p_uid));
END;
$$;

-- What the invite page shows, spending nothing. state: ok | used | expired | gone (closed, unknown) | restricted
-- (an admin's address: never signed in this way, P1380).
CREATE OR REPLACE FUNCTION public.circle_invite_peek(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_inv  public.chat_circle_invites;
  v_user uuid;
  v_host uuid;
  v_p    public.profiles;
  v_code text;
BEGIN
  SELECT * INTO v_inv FROM public.chat_circle_invites i WHERE i.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  v_host := public._circle_host(v_inv.conversation_id);
  v_code := (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = v_inv.conversation_id);
  IF v_host IS NULL THEN
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  IF v_inv.used_at IS NOT NULL THEN
    RETURN jsonb_build_object('state', 'used', 'code', v_code);
  END IF;
  IF v_inv.expires_at <= now() THEN
    RETURN jsonb_build_object('state', 'expired', 'code', v_code);
  END IF;
  SELECT u.id INTO v_user FROM auth.users u WHERE lower(u.email) = v_inv.email LIMIT 1;
  IF v_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user AND p.is_admin) THEN
    RETURN jsonb_build_object('state', 'restricted', 'code', v_code);
  END IF;
  SELECT * INTO v_p FROM public.profiles p WHERE p.id = COALESCE(v_inv.invited_by, v_host);
  RETURN jsonb_build_object(
    'state', 'ok', 'code', v_code, 'email', v_inv.email,
    'has_account', v_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user),
    'host_name', v_p.name, 'host_avatar_url', v_p.avatar_url, 'host_avatar_color', v_p.avatar_color,
    'host_has_pledged', COALESCE(v_p.has_pledged, false));
END;
$$;

-- The press, after the function has found or created the account p_uid for the invited address. In one transaction:
-- spend the ticket, then add the member or record why not. outcome: member | ask (left before, or a block with a
-- member: they wait like a link joiner, the host sees "can't join") | full | gone | used | expired | restricted |
-- mismatch (p_uid is not the invited address). Only member, ask, full and gone spend the ticket.
CREATE OR REPLACE FUNCTION public.circle_invite_redeem(p_token_hash text, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_inv   public.chat_circle_invites;
  v_conv  uuid;
  v_code  text;
  v_state text;
BEGIN
  SELECT * INTO v_inv FROM public.chat_circle_invites i WHERE i.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'gone');
  END IF;
  IF v_inv.used_at IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'used');
  END IF;
  IF v_inv.expires_at <= now() THEN
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF p_uid IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_uid AND lower(u.email) = v_inv.email) THEN
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid AND p.is_admin) THEN
    RETURN jsonb_build_object('outcome', 'restricted');
  END IF;

  UPDATE public.chat_circle_invites i SET used_at = now() WHERE i.token_hash = p_token_hash;
  v_conv := v_inv.conversation_id;
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv FOR UPDATE;
  v_code := (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = v_conv);
  IF public._circle_host(v_conv) IS NULL THEN
    RETURN jsonb_build_object('outcome', 'gone');
  END IF;
  IF public._circle_is_member(v_conv, p_uid) THEN
    RETURN jsonb_build_object('outcome', 'member', 'conversation_id', v_conv, 'code', v_code);
  END IF;
  PERFORM public._circle_lock_pairs(v_conv, p_uid);
  IF EXISTS (SELECT 1 FROM public.chat_circle_members m WHERE m.conversation_id = v_conv AND m.profile_id = p_uid)
     OR public._circle_blocked_with_member(v_conv, p_uid) THEN
    v_state := public._circle_request(v_conv, p_uid);
    RETURN jsonb_build_object('outcome', CASE WHEN v_state = 'full' THEN 'full' ELSE 'ask' END, 'code', v_code);
  END IF;
  IF public._circle_count(v_conv) >= public._circle_cap() THEN
    RETURN jsonb_build_object('outcome', 'full', 'code', v_code);
  END IF;
  PERFORM public._circle_add(v_conv, p_uid, 'email');
  RETURN jsonb_build_object('outcome', 'member', 'conversation_id', v_conv, 'code', v_code);
END;
$$;

REVOKE ALL ON FUNCTION public.circle_invite_prepare(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_invite_peek(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_invite_redeem(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_invite_prepare(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.circle_invite_peek(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.circle_invite_redeem(text, uuid) TO service_role;

-- ============================================================================
-- 5. Existing functions that decide by kind (extracted verbatim, changed where marked P1748)
-- ============================================================================

-- ---- _chat_access_since (from 20261019203000_p1512_clarity_chat.sql)
CREATE OR REPLACE FUNCTION public._chat_access_since(p_conversation uuid, p_uid uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE c.kind
    WHEN 'dm' THEN
      CASE WHEN p_uid IS NOT NULL AND (c.dm_user_a = p_uid OR c.dm_user_b = p_uid)
           THEN '-infinity'::timestamptz END
    WHEN 'mirror' THEN
      CASE WHEN p_uid IS NOT NULL AND c.owner_id = p_uid
           THEN '-infinity'::timestamptz END
    WHEN 'group' THEN
      (SELECT m.accepted_at FROM public.membership m
        WHERE m.org_id = c.org_id AND m.user_id = p_uid)
    WHEN 'event' THEN
      (SELECT CASE
                WHEN e.host_id = p_uid THEN '-infinity'::timestamptz
                ELSE (SELECT r.rsvped_at FROM public.event_rsvps r
                       WHERE r.event_id = e.id AND r.profile_id = p_uid
                         AND r.rsvped_at <= e.datetime + public.event_grace_interval())
              END
         FROM public.events e WHERE e.id = c.event_id)
    WHEN 'circle' THEN -- P1748: a member who has not left, of a meeting that is not closed, reads it all (decision 8)
      CASE WHEN public._circle_is_member(c.id, p_uid) THEN '-infinity'::timestamptz END
  END
  FROM public.chat_conversations c
  WHERE c.id = p_conversation;
$$;

-- ---- _chat_my_conversations (from 20261019203000_p1512_clarity_chat.sql)
CREATE OR REPLACE FUNCTION public._chat_my_conversations(p_uid uuid)
RETURNS TABLE (id uuid, since timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT x.cid, x.s
    FROM (
      SELECT cand.cid, public._chat_access_since(cand.cid, p_uid) AS s
        FROM (
          SELECT c.id AS cid FROM public.chat_conversations c
           WHERE c.kind = 'dm' AND (c.dm_user_a = p_uid OR c.dm_user_b = p_uid)
          UNION
          SELECT c.id FROM public.chat_conversations c
           WHERE c.kind = 'mirror' AND c.owner_id = p_uid
          UNION
          SELECT c.id FROM public.chat_conversations c
            JOIN public.membership m ON m.org_id = c.org_id AND m.user_id = p_uid
           WHERE c.kind = 'group'
          UNION
          SELECT c.id FROM public.chat_conversations c
            JOIN public.events e ON e.id = c.event_id
           WHERE c.kind = 'event'
             AND (e.host_id = p_uid
                  OR EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = e.id AND r.profile_id = p_uid))
          UNION -- P1748
          SELECT c.id FROM public.chat_conversations c
            JOIN public.chat_circle_members m ON m.conversation_id = c.id AND m.profile_id = p_uid AND m.left_at IS NULL
           WHERE c.kind = 'circle' AND c.closed_at IS NULL
        ) cand
    ) x
   WHERE x.s IS NOT NULL;
$$;

-- ---- _lg_conv_opted_in (from 20261204060808_p1776_listening_game_in_chat_calls.sql)
CREATE OR REPLACE FUNCTION public._lg_conv_opted_in(p_conversation_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE((
    SELECT CASE c.kind
      WHEN 'event' THEN public._lg_is_opted_in(c.event_id, p_uid)
      WHEN 'dm' THEN public._chat_access_since(c.id, p_uid) IS NOT NULL AND COALESCE((
        SELECT o.opted_in FROM public.chat_listening_optins o
         WHERE o.conversation_id = c.id AND o.user_id = p_uid), false)
      WHEN 'group' THEN public._chat_access_since(c.id, p_uid) IS NOT NULL AND COALESCE((
        SELECT o.opted_in FROM public.chat_listening_optins o
         WHERE o.conversation_id = c.id AND o.user_id = p_uid), false)
      WHEN 'circle' THEN public._chat_access_since(c.id, p_uid) IS NOT NULL AND COALESCE(( -- P1748: as a group
        SELECT o.opted_in FROM public.chat_listening_optins o
         WHERE o.conversation_id = c.id AND o.user_id = p_uid), false)
      ELSE false
    END
      FROM public.chat_conversations c
     WHERE c.id = p_conversation_id
  ), false);
$function$;

-- ---- _lg_assert_chat_pair (from 20261204060808_p1776_listening_game_in_chat_calls.sql)
CREATE OR REPLACE FUNCTION public._lg_assert_chat_pair(p_conversation_id uuid, p_a uuid, p_b uuid, p_starting boolean)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_conv public.chat_conversations;
BEGIN
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind NOT IN ('dm', 'group', 'circle') -- P1748
     THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF p_starting AND NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation_id, p_a) IS NULL
     OR public._chat_access_since(p_conversation_id, p_b) IS NULL THEN
    RAISE EXCEPTION 'listening_game: both people must be members of this chat' USING ERRCODE = '42501';
  END IF;
  IF v_conv.kind = 'dm' AND public._chat_blocked_either(p_a, p_b) THEN
    RAISE EXCEPTION 'listening_game: cannot play with this person' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_conv_opted_in(p_conversation_id, p_a) OR NOT public._lg_conv_opted_in(p_conversation_id, p_b) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;
END;
$function$;

-- ---- lg_set_chat_optin (from 20261204060808_p1776_listening_game_in_chat_calls.sql)
CREATE OR REPLACE FUNCTION public.lg_set_chat_optin(p_conversation_id uuid, p_opted_in boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_kind text;
  v_row  public.chat_listening_optins;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_opted_in IS NULL THEN
    RAISE EXCEPTION 'listening_game: choose yes or no' USING ERRCODE = '22023';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF v_kind IS NULL OR v_kind NOT IN ('dm', 'group', 'circle') -- P1748
     THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;
  IF p_opted_in AND NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  INSERT INTO public.chat_listening_optins (conversation_id, user_id, opted_in, updated_at)
  VALUES (p_conversation_id, v_uid, p_opted_in, now())
  ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET opted_in = EXCLUDED.opted_in, updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$function$;

-- ---- lg_start_round (from 20261204060808_p1776_listening_game_in_chat_calls.sql)
CREATE OR REPLACE FUNCTION public.lg_start_round(p_conversation_id uuid, p_partner_id uuid, p_speaker_rating smallint, p_point_id uuid DEFAULT NULL::uuid, p_story_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_conv          public.chat_conversations;
  v_call          public.chat_calls;
  v_access_since  timestamptz;
  v_partner_since timestamptz;
  v_topic_since   timestamptz;
  v_is_event      boolean;
  v_where         text;
  v_round_id      uuid := gen_random_uuid();
  v_root_id       uuid;
  v_round         public.call_listening_rounds;
  v_check         public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;
  IF p_speaker_rating IS NULL OR p_speaker_rating < 0 OR p_speaker_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  IF p_point_id IS NOT NULL AND p_story_id IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
  END IF;
  v_is_event := (v_conv.kind = 'event');
  IF v_is_event THEN
    IF v_conv.event_id IS NULL THEN
      RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
    END IF;
  ELSIF v_conv.kind NOT IN ('dm', 'group', 'circle') -- P1748
     OR NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  v_where := CASE WHEN v_is_event THEN 'this event chat' ELSE 'this chat' END;

  v_access_since := public._chat_access_since(p_conversation_id, v_uid);
  IF v_access_since IS NULL THEN
    IF v_is_event THEN
      RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  BEGIN
    SELECT * INTO v_call
      FROM public.chat_calls c
     WHERE c.conversation_id = p_conversation_id
       AND c.ended_at IS NULL
     ORDER BY c.started_at DESC
     LIMIT 1
     FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;

  IF v_is_event THEN
    IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
      RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
    END IF;
    v_topic_since := v_access_since;
  ELSE
    PERFORM public._lg_assert_chat_pair(p_conversation_id, v_uid, p_partner_id, true);
    v_partner_since := public._chat_access_since(p_conversation_id, p_partner_id);
    -- A topic must be one both players may see: shared after both of them joined.
    v_topic_since := GREATEST(v_access_since, v_partner_since);
  END IF;

  IF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.point_positions pp
       WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
         AND m.created_at >= v_topic_since
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_story_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.stories st
       WHERE st.id = p_story_id
         AND (
           (st.author_id = v_uid AND st.visibility = 'public')
           OR EXISTS (
             SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = p_conversation_id
                AND m.attachment_kind = 'story'
                AND m.attachment_id = p_story_id
                AND m.deleted_at IS NULL
                AND m.created_at >= v_topic_since
           )
         )
    ) THEN
      RAISE EXCEPTION 'listening_game: story is not available in %', v_where USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id
       AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, author_id, body, kind, system_kind, created_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'v', 1,
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_uid,
      'listener_id', p_partner_id,
      'point_id', p_point_id,
      'story_id', p_story_id
    )::text,
    'message',
    'listening_round',
    now()
  )
  RETURNING id INTO v_root_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id, story_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status, current_check_index, created_at
  ) VALUES (
    v_round_id, v_call.id, p_conversation_id, CASE WHEN v_is_event THEN v_conv.event_id END, v_root_id, p_point_id, p_story_id,
    v_uid, p_partner_id, v_uid, p_partner_id,
    'speaker', 'listener', 'pending', 1, now()
  )
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by,
    speaker_id, listener_id, speaker_answered, listener_answered, created_at
  ) VALUES (
    v_round_id, p_conversation_id, 1, v_uid,
    v_uid, p_partner_id, true, false, now()
  )
  RETURNING * INTO v_check;

  INSERT INTO public.call_listening_sealed_ratings (check_id, round_id, user_id, role, rating)
  VALUES (v_check.id, v_round_id, v_uid, 'speaker', p_speaker_rating);

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

-- ---- lg_get_chat_optins (from 20261204060808_p1776_listening_game_in_chat_calls.sql)
CREATE OR REPLACE FUNCTION public.lg_get_chat_optins(p_conversation_id uuid, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50)
 RETURNS TABLE(user_id uuid, opted_in boolean, name text, slug text, avatar_url text, avatar_color text, has_pledged boolean, ears_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_conv public.chat_conversations;
  v_lim  integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 50);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind NOT IN ('dm', 'group', 'circle') -- P1748
     OR public._chat_access_since(p_conversation_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH members AS (
    SELECT u.id AS uid
      FROM (VALUES (v_conv.dm_user_a), (v_conv.dm_user_b)) AS u(id)
     WHERE v_conv.kind = 'dm' AND u.id IS NOT NULL
    UNION
    SELECT m.user_id FROM public.membership m
     WHERE v_conv.kind = 'group' AND m.org_id = v_conv.org_id
    UNION -- P1748
    SELECT cm.profile_id FROM public.chat_circle_members cm
     WHERE v_conv.kind = 'circle' AND cm.conversation_id = v_conv.id AND cm.left_at IS NULL
  )
  SELECT mem.uid, o.opted_in, p.name, p.slug, p.avatar_url, p.avatar_color, p.has_pledged, p.ears_count::integer
    FROM members mem
    JOIN public.profiles p ON p.id = mem.uid
    LEFT JOIN public.chat_listening_optins o
      ON o.conversation_id = p_conversation_id AND o.user_id = mem.uid
   WHERE p_after IS NULL OR mem.uid > p_after
   ORDER BY mem.uid
   LIMIT v_lim;
END;
$function$;

-- ---- clarify_chat_message (from 20261104150000_p1604_mirror_session_transcript.sql)
CREATE OR REPLACE FUNCTION public.clarify_chat_message(p_source uuid, p_note text DEFAULT NULL)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_src       public.chat_messages;
  v_since     timestamptz;
  v_src_kind  text;
  v_author    text;
  v_root      uuid;
  v_thread    jsonb;
  v_base      jsonb;
  v_orig_id   uuid;
  v_mirror    uuid;
  v_title     text;
  v_title_ref text;
  v_src_conv  public.chat_conversations;
  v_row       public.chat_messages;
  v_note      text;
  v_total     integer;
  v_outside   boolean;
  v_session   boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  -- The clarifier's own words on top of the copy: ONE message (quote + note), like a forward's note.
  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF v_note IS NOT NULL AND char_length(v_note) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;
  -- FOR SHARE: see forward_chat_message (serialises with an in-flight erase).
  SELECT m.* INTO v_src FROM public.chat_messages m
   WHERE m.id = p_source
     AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, v_uid), 'infinity'::timestamptz)
     FOR SHARE;
  IF NOT FOUND OR v_src.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  v_since := public._chat_access_since(v_src.conversation_id, v_uid);
  v_mirror := public._chat_ensure_mirror(v_uid);

  v_root := COALESCE(v_src.thread_root_id, v_src.id);
  -- P1592: the before / conversation / after-round threads hold an event's worth of many speakers' lines. A copy of a line in
  -- one (or of its root) carries that message alone, never the thread: the same as a top-level unseated line before this change.
  -- P1604: a SESSION thread (a root registered in transcribe_session_threads, system_kind 'outside_rounds' as well) is one
  -- transcription session, and Clarify carries its whole thread from the root or from any line, like any other thread.
  SELECT r.system_kind = 'outside_rounds', EXISTS (SELECT 1 FROM public.transcribe_session_threads st WHERE st.root_message_id = r.id)
    INTO v_outside, v_session FROM public.chat_messages r WHERE r.id = v_root;
  v_session := COALESCE(v_session, false);
  v_outside := COALESCE(v_outside, false) AND NOT v_session;
  -- P1546: a mirror thread can now hold mirror agent answers and private asks. Neither is ever copied (as
  -- _mirror_refuse_agent_copy refuses a direct copy): a copied answer would keep text derived from other
  -- people's words where erasure's derived_refs cannot find it.
  -- Lock the thread rows first (a separate statement, so the aggregate below reads a snapshot taken
  -- AFTER any erase that was holding them has committed).
  PERFORM 1 FROM public.chat_messages x
   WHERE NOT v_outside AND (x.id = v_root OR x.thread_root_id = v_root)
     AND x.id <> v_src.id
     AND x.conversation_id = v_src.conversation_id
     AND x.kind <> 'agent' AND x.context_conversation_id IS NULL
     AND x.created_at >= v_since
   ORDER BY x.created_at, x.id
   FOR SHARE;
  -- P1547: the NEWEST 100 entries (stored oldest first), and how many there were, so the mirror can say
  -- "showing the last N of M replies" truthfully.
  SELECT count(*) INTO v_total FROM public.chat_messages x
   WHERE NOT v_outside AND (x.id = v_root OR x.thread_root_id = v_root)
     AND x.id <> v_src.id
     AND x.conversation_id = v_src.conversation_id
     AND x.kind <> 'agent' AND x.context_conversation_id IS NULL
     AND x.deleted_at IS NULL
     AND x.created_at >= v_since;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'author_ref', public._chat_author_ref(t.author_id),
           'author_name', COALESCE(tp.name, 'Deleted user'),
           -- P1592: a copied round-thread root carries "Round {n}" without the names
           'body', CASE WHEN t.system_kind = 'round_thread' THEN public._transcribe_bare_root_title(t.id) ELSE t.body END,
           'created_at', t.created_at,
           'is_transcription', t.is_transcription,
           'system_kind', t.system_kind) ORDER BY t.created_at, t.id), '[]'::jsonb)
    INTO v_thread
    FROM ((SELECT x.* FROM public.chat_messages x
            WHERE NOT v_outside AND (x.id = v_root OR x.thread_root_id = v_root)
              AND x.id <> v_src.id
              AND x.conversation_id = v_src.conversation_id
              AND x.kind <> 'agent' AND x.context_conversation_id IS NULL
              AND x.deleted_at IS NULL
              AND x.created_at >= v_since
              AND NOT (v_session AND x.id = v_root)
            ORDER BY x.created_at DESC, x.id DESC
            LIMIT CASE WHEN v_session THEN 720 ELSE 100 END)
          UNION ALL
          -- a session thread always carries its root (its title, and what tells the mirror it is a transcript), cut or not
          (SELECT x.* FROM public.chat_messages x
            WHERE v_session AND x.id = v_root AND x.id <> v_src.id
              AND x.conversation_id = v_src.conversation_id AND x.deleted_at IS NULL AND x.created_at >= v_since)) t
    LEFT JOIN public.profiles tp ON tp.id = t.author_id;

  IF v_src.kind = 'message' THEN
    SELECT * INTO v_src_conv FROM public.chat_conversations c WHERE c.id = v_src.conversation_id;
    SELECT COALESCE(p.name, 'Deleted user') INTO v_author
      FROM (SELECT 1) one LEFT JOIN public.profiles p ON p.id = v_src.author_id;
    -- "Clarified from <author> in <title>": the title as the CLARIFIER sees the chat.
    IF v_src_conv.kind = 'dm' THEN
      SELECT COALESCE(p.name, 'Deleted user'),
             public._chat_author_ref(CASE WHEN v_src_conv.dm_user_a = v_uid THEN v_src_conv.dm_user_b ELSE v_src_conv.dm_user_a END)
        INTO v_title, v_title_ref
        FROM (SELECT 1) one
        LEFT JOIN public.profiles p
               ON p.id = CASE WHEN v_src_conv.dm_user_a = v_uid THEN v_src_conv.dm_user_b ELSE v_src_conv.dm_user_a END;
    ELSIF v_src_conv.kind = 'group' THEN
      SELECT o.name || ' · General' INTO v_title FROM public.organization o WHERE o.id = v_src_conv.org_id;
    ELSIF v_src_conv.kind = 'event' THEN
      SELECT e.title INTO v_title FROM public.events e WHERE e.id = v_src_conv.event_id;
    ELSIF v_src_conv.kind = 'circle' THEN -- P1748
      v_title := public._chat_circle_title(v_src_conv.id, v_uid);
    ELSE
      v_title := COALESCE(v_src_conv.title, 'Mirror');
    END IF;
    v_base := jsonb_build_object(
      'author_name', v_author,
      'body', CASE WHEN v_src.system_kind = 'round_thread' THEN public._transcribe_bare_root_title(v_src.id) ELSE v_src.body END,
      'created_at', v_src.created_at,
      'is_transcription', v_src.is_transcription,
      'system_kind', v_src.system_kind,
      'conversation_kind', v_src_conv.kind,
      'conversation_title', v_title);
    -- the other person's opaque ref, so erasing THEM can blank their name out of this title
    IF v_title_ref IS NOT NULL THEN
      v_base := v_base || jsonb_build_object('conversation_title_ref', v_title_ref);
    END IF;
    v_orig_id := v_src.author_id;
  ELSE
    v_base := v_src.forward_snapshot - 'thread';
    v_orig_id := v_src.forward_author_id;
  END IF;
  -- P1604: the mirror reads this to give a whole transcript its larger budget (mirror-agent.ts SESSION_*)
  IF v_session AND v_src.kind = 'message' THEN
    v_base := v_base || jsonb_build_object('session_thread', true);
  END IF;

  INSERT INTO public.chat_messages
    (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id,
     forwarded_from_message_id, attachment_kind, attachment_id, created_at)
  VALUES
    (v_mirror, v_uid, v_note, 'clarify', v_base || jsonb_build_object('thread', v_thread, 'thread_total', v_total), v_orig_id,
     v_src.id, v_src.attachment_kind, v_src.attachment_id, clock_timestamp())
  RETURNING * INTO v_row;

  UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_mirror;
  RETURN v_row;
END;
$$;

-- ---- clarify_start_chat (from 20261204100000_p1775_new_point_without_anchor.sql)
CREATE OR REPLACE FUNCTION public.clarify_start_chat(p_conversation uuid, p_draft boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_since  timestamptz;
  v_kind   text;
  v_anchor public.chat_messages;
  v_row    public.chat_messages;
  v_snap   jsonb;
  v_id     uuid;
  v_mirror uuid; -- P1775
  v_c      public.chat_conversations; -- P1775
  v_title  text; -- P1775
  v_ref    text; -- P1775
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF p_draft AND EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_since := public._chat_access_since(p_conversation, v_uid);
  IF v_since IS NULL THEN
    RAISE EXCEPTION 'chat: not available' USING ERRCODE = '42501';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = p_conversation;
  IF v_kind IS NULL THEN -- P1722: the Mirror is no longer refused here (the access check above already limits it to its owner)
    RAISE EXCEPTION 'clarify: not available' USING ERRCODE = '22023';
  END IF;
  -- the anchor: the newest top-level message the presser can read (the copy needs a real message to hang on)
  SELECT m.* INTO v_anchor FROM public.chat_messages m
   WHERE m.conversation_id = p_conversation AND m.kind = 'message' AND m.context_conversation_id IS NULL
     AND (m.thread_root_id IS NULL
          OR (v_kind = 'mirror' AND m.is_transcription -- P1722 S3: a Mirror recording is stored as an outside-rounds root with the lines as its replies; a line there is the Mirror's own speech and can be pressed
              AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = m.thread_root_id AND r.system_kind IS NOT NULL)))
     AND m.system_kind IS NULL -- P1631 chat scope fixes: never a round-thread or session root (another table's speech)
     AND (p_draft OR v_kind = 'mirror' OR m.is_transcription = false) -- P1775: outside the Mirror a transcribed line is never a New point anchor, in any chat kind
     AND (v_kind <> 'event' OR m.is_transcription = false) -- P1631 event only: at an event a transcribed line is never an anchor (a late arrival's lines are posted at the top level); in a DM or group a recording is the conversation
     AND (v_kind <> 'mirror' OR public._clarify_mirror_row_ok(m, v_uid)) -- P1722: in the Mirror a Clarify root, forward, card or Mirror reply is skipped, never an anchor and never a refusal
     AND m.deleted_at IS NULL AND m.created_at >= v_since AND public._clarify_row_text(m) IS NOT NULL
   ORDER BY m.created_at DESC, m.id DESC LIMIT 1;
  IF NOT FOUND THEN
    IF v_kind = 'mirror' AND NOT p_draft THEN -- P1722: a New point in a Mirror with nothing to hang on: the thread root is a Clarify row of its own, no copy of any message
      BEGIN
        v_snap := jsonb_build_object('scope', 'chat', 'new_point', true, 'conversation_kind', 'mirror',
                                     'conversation_title', COALESCE((SELECT c.title FROM public.chat_conversations c WHERE c.id = p_conversation), 'Mirror'),
                                     'created_at', clock_timestamp());
        INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id, forwarded_from_message_id, created_at)
        VALUES (p_conversation, v_uid, NULL, 'clarify', v_snap, NULL, NULL, clock_timestamp())
        RETURNING * INTO v_row;
        UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = p_conversation;
        INSERT INTO public.clarify_threads (root_id, owner_id, scope) VALUES (v_row.id, v_uid, 'chat');
      EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 'busy');
      END;
      RETURN jsonb_build_object('status', 'started', 'draft_id', NULL, 'thread_root_id', v_row.id, 'mirror_conversation_id', v_row.conversation_id, 'scope', 'chat');
    END IF;
    IF NOT p_draft THEN -- P1775: a New point in a chat with nothing typed: the root is made in the owner's Mirror, copies no message, and the thread records the chat pressed in
      SELECT c.* INTO v_c FROM public.chat_conversations c WHERE c.id = p_conversation;
      IF v_c.kind = 'dm' THEN -- the title as the presser sees the chat, with the other person's erase ref (as clarify_chat_message)
        SELECT COALESCE(p.name, 'Deleted user'), public._chat_author_ref(CASE WHEN v_c.dm_user_a = v_uid THEN v_c.dm_user_b ELSE v_c.dm_user_a END)
          INTO v_title, v_ref
          FROM (SELECT 1) one LEFT JOIN public.profiles p ON p.id = CASE WHEN v_c.dm_user_a = v_uid THEN v_c.dm_user_b ELSE v_c.dm_user_a END;
      ELSIF v_c.kind = 'group' THEN
        SELECT o.name || ' · General' INTO v_title FROM public.organization o WHERE o.id = v_c.org_id;
      ELSIF v_c.kind = 'event' THEN
        SELECT e.title INTO v_title FROM public.events e WHERE e.id = v_c.event_id;
      ELSIF v_c.kind = 'circle' THEN -- P1748
        v_title := public._chat_circle_title(v_c.id, v_uid);
      ELSE
        v_title := v_c.title;
      END IF;
      v_snap := jsonb_build_object('scope', 'chat', 'new_point', true, 'conversation_kind', v_kind,
                                   'conversation_title', v_title, 'created_at', clock_timestamp());
      IF v_ref IS NOT NULL THEN
        v_snap := v_snap || jsonb_build_object('conversation_title_ref', v_ref);
      END IF;
      v_mirror := public._chat_ensure_mirror(v_uid);
      BEGIN
        INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id, forwarded_from_message_id, created_at)
        VALUES (v_mirror, v_uid, NULL, 'clarify', v_snap, NULL, NULL, clock_timestamp())
        RETURNING * INTO v_row;
        UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_mirror; -- only the Mirror moves; nothing reaches the pressed chat
        INSERT INTO public.clarify_threads (root_id, owner_id, scope, source_conversation_id) VALUES (v_row.id, v_uid, 'chat', p_conversation);
      EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 'busy');
      END;
      RETURN jsonb_build_object('status', 'started', 'draft_id', NULL, 'thread_root_id', v_row.id, 'mirror_conversation_id', v_row.conversation_id, 'scope', 'chat');
    END IF;
    RETURN jsonb_build_object('status', 'empty');
  END IF;
  BEGIN
    v_row := public.clarify_chat_message(v_anchor.id, NULL);
    -- the copy shows the chat, not the anchor message: no body, author, thread or attachment; the conversation's own title and kind stay
    v_snap := jsonb_build_object('scope', 'chat', 'new_point', NOT p_draft,
                                 'conversation_kind', v_row.forward_snapshot -> 'conversation_kind',
                                 'conversation_title', v_row.forward_snapshot -> 'conversation_title',
                                 'created_at', v_row.created_at);
    IF v_row.forward_snapshot ? 'conversation_title_ref' THEN
      v_snap := v_snap || jsonb_build_object('conversation_title_ref', v_row.forward_snapshot -> 'conversation_title_ref');
    END IF;
    -- forward_author_id goes too: the rewritten snapshot holds nobody's words, and erasing the anchor's author would otherwise stamp 'Deleted user' into it (erase_chat_data_for matches copies by forward_author_id)
    UPDATE public.chat_messages m SET forward_snapshot = v_snap, attachment_kind = NULL, attachment_id = NULL, forward_author_id = NULL WHERE m.id = v_row.id;
    INSERT INTO public.clarify_threads (root_id, owner_id, scope) VALUES (v_row.id, v_uid, 'chat');
    IF p_draft THEN
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id)
      VALUES (v_uid, v_row.conversation_id, v_row.id, p_conversation, v_anchor.id)
      RETURNING id INTO v_id;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    -- the copy above is rolled back with this block
    RETURN jsonb_build_object('status', 'busy');
  END;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'thread_root_id', v_row.id, 'mirror_conversation_id', v_row.conversation_id, 'scope', 'chat');
END;
$function$
 ;

-- ---- clarify_start_recording (from 20261125104835_p1722_solo_clarify_in_the_mirror.sql)
CREATE OR REPLACE FUNCTION public.clarify_start_recording(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_room    public.transcribe_rooms;
  v_seat    uuid;
  v_conv    public.chat_conversations;
  v_since   timestamptz;
  v_kind    text;
  v_round   uuid;
  v_table   integer;
  v_until   timestamptz := clock_timestamp();
  v_newest  uuid;
  v_thread  public.clarify_threads;
  v_root    public.chat_messages;
  v_mirror  uuid;
  v_title   text;
  v_ref     text;
  v_snap    jsonb;
  v_row     public.chat_messages;
  v_id      uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  -- the presser holds a seat in this room, and the room belongs to a chat they can read (never a Mirror)
  SELECT r.* INTO v_room FROM public.transcribe_rooms r WHERE r.id = p_room;
  SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = p_room AND m.profile_id = v_uid;
  IF v_room.id IS NULL OR v_seat IS NULL OR v_room.conversation_id IS NULL THEN
    RAISE EXCEPTION 'clarify: not available' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO v_conv FROM public.chat_conversations c WHERE c.id = v_room.conversation_id;
  v_since := public._chat_access_since(v_room.conversation_id, v_uid);
  IF v_conv.id IS NULL OR v_since IS NULL THEN -- P1722: a Mirror room is allowed (its access check already limits it to its owner)
    RAISE EXCEPTION 'clarify: not available' USING ERRCODE = '42501';
  END IF;
  -- the read set, decided now
  IF v_conv.kind = 'event' THEN
    SELECT d.o_round_id, d.o_table_no INTO v_round, v_table
      FROM public._transcribe_decide_destination(p_room, v_seat) d WHERE d.o_kind = 'round';
    IF v_round IS NOT NULL AND v_table IS NOT NULL THEN
      v_kind := 'round';
    ELSE
      v_kind := 'own';
      v_round := NULL;
      v_table := NULL;
    END IF;
  ELSE
    v_kind := 'room';
  END IF;
  SELECT x.id INTO v_newest FROM public.transcribe_messages x
   WHERE x.room_id = p_room AND x.spoken_at <= v_until AND NULLIF(btrim(x.text), '') IS NOT NULL
     AND ((v_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_round AND x.dest_table_no = v_table)
          OR (v_kind = 'own' AND x.member_id = v_seat)
          OR v_kind = 'room')
   ORDER BY x.spoken_at DESC, x.id DESC LIMIT 1;
  IF v_newest IS NULL THEN
    RETURN jsonb_build_object('status', 'empty');
  END IF;
  -- the same person's thread for this recording, when it is still there
  SELECT t.* INTO v_thread FROM public.clarify_threads t
   WHERE t.owner_id = v_uid AND t.scope = 'recording' AND t.recording_room_id = p_room;
  IF FOUND THEN
    SELECT m.* INTO v_root FROM public.chat_messages m WHERE m.id = v_thread.root_id AND m.deleted_at IS NULL;
    IF FOUND THEN
      BEGIN
        INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, rec_kind, rec_round_id, rec_table_no, rec_until)
        VALUES (v_uid, v_root.conversation_id, v_root.id, v_room.conversation_id, v_newest, v_kind, v_round, v_table, v_until)
        RETURNING id INTO v_id;
      EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 'busy');
      END;
      UPDATE public.chat_messages m SET forward_snapshot = jsonb_set(m.forward_snapshot, '{recording_until}', to_jsonb(v_until)) WHERE m.id = v_root.id; -- P1631 recording fixes: the root shows this press's cutoff, not the first press's
      RETURN jsonb_build_object('status', 'started', 'reused', true, 'draft_id', v_id, 'thread_root_id', v_root.id,
                                'mirror_conversation_id', v_root.conversation_id, 'scope', 'recording');
    END IF;
    -- its root was deleted: the thread row stays but no longer names the room, so a fresh one can
    UPDATE public.clarify_threads t SET recording_room_id = NULL WHERE t.root_id = v_thread.root_id;
  END IF;
  -- the title as the presser sees the chat (the same reading as clarify_chat_message)
  IF v_conv.kind = 'dm' THEN
    SELECT COALESCE(p.name, 'Deleted user'),
           public._chat_author_ref(CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END)
      INTO v_title, v_ref
      FROM (SELECT 1) one
      LEFT JOIN public.profiles p ON p.id = CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END;
  ELSIF v_conv.kind = 'group' THEN
    SELECT o.name || ' · General' INTO v_title FROM public.organization o WHERE o.id = v_conv.org_id;
  ELSIF v_conv.kind = 'event' THEN
    SELECT e.title INTO v_title FROM public.events e WHERE e.id = v_conv.event_id;
  ELSIF v_conv.kind = 'circle' THEN -- P1748
    v_title := public._chat_circle_title(v_conv.id, v_uid);
  ELSE
    v_title := COALESCE(v_conv.title, 'Mirror');
  END IF;
  v_snap := jsonb_build_object('scope', 'recording', 'conversation_kind', v_conv.kind, 'conversation_title', v_title,
                               'recording_started_at', v_room.created_at, 'recording_until', v_until, 'created_at', clock_timestamp());
  IF v_ref IS NOT NULL THEN
    v_snap := v_snap || jsonb_build_object('conversation_title_ref', v_ref);
  END IF;
  BEGIN
    v_mirror := public._chat_ensure_mirror(v_uid);
    -- no body, author, thread or attachment, and no original: the copy shows the recording, not anybody's words
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id, forwarded_from_message_id, created_at)
    VALUES (v_mirror, v_uid, NULL, 'clarify', v_snap, NULL, NULL, clock_timestamp())
    RETURNING * INTO v_row;
    UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_mirror;
    INSERT INTO public.clarify_threads (root_id, owner_id, scope, recording_room_id) VALUES (v_row.id, v_uid, 'recording', p_room);
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, rec_kind, rec_round_id, rec_table_no, rec_until)
    VALUES (v_uid, v_mirror, v_row.id, v_room.conversation_id, v_newest, v_kind, v_round, v_table, v_until)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    -- the copy above is rolled back with this block
    RETURN jsonb_build_object('status', 'busy');
  END;
  RETURN jsonb_build_object('status', 'started', 'reused', false, 'draft_id', v_id, 'thread_root_id', v_row.id,
                            'mirror_conversation_id', v_mirror, 'scope', 'recording');
END;
$function$
 ;

-- ---- _transcribe_chat_name (from 20261125104835_p1722_solo_clarify_in_the_mirror.sql)
CREATE OR REPLACE FUNCTION public._transcribe_chat_name(p_conversation uuid, p_event uuid, p_uid uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE(
    (SELECT CASE c.kind
              WHEN 'dm' THEN (SELECT p.name FROM public.profiles p
                               WHERE p.id = CASE WHEN c.dm_user_a = p_uid THEN c.dm_user_b ELSE c.dm_user_a END)
              WHEN 'group' THEN (SELECT o.name FROM public.organization o WHERE o.id = c.org_id)
              WHEN 'event' THEN (SELECT e.title FROM public.events e WHERE e.id = c.event_id)
              WHEN 'mirror' THEN COALESCE(c.title, 'Mirror') -- P1722
              WHEN 'circle' THEN public._chat_circle_title(c.id, p_uid) -- P1748
            END
       FROM public.chat_conversations c WHERE c.id = p_conversation),
    (SELECT e.title FROM public.events e WHERE e.id = p_event));
$function$
 ;

-- ---- get_my_chats (from 20261203151526_p1774_last_message_skips_removed_rounds.sql)
CREATE OR REPLACE FUNCTION public.get_my_chats()
RETURNS TABLE (
  conversation_id      uuid,
  kind                 text,
  title                text,
  other_id             uuid,
  other_name           text,
  other_slug           text,
  other_avatar_url     text,
  other_avatar_color   text,
  other_deleted        boolean,
  org_id               uuid,
  org_slug             text,
  org_name             text,
  event_id             uuid,
  event_slug           text,
  event_title          text,
  event_datetime       timestamptz,
  owner_first_name     text,
  last_message_id      uuid,
  last_author_id       uuid,
  last_author_name     text,
  last_body            text,
  last_message_kind    text,
  last_message_deleted boolean,
  last_message_at      timestamptz,
  unread_count         integer,
  manual_unread        boolean,
  archived             boolean,
  last_read_at         timestamptz,
  is_partner           boolean,
  members_since        timestamptz,
  can_send             boolean,
  blocked_by_me        boolean,
  last_system_kind     text,
  last_is_transcription boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._chat_ensure_for_user(v_uid);

  RETURN QUERY
  SELECT
    c.id,
    c.kind,
    CASE WHEN c.kind = 'circle' THEN public._chat_circle_title(c.id, v_uid) ELSE c.title END, -- P1748
    op.id,
    op.name,
    op.slug,
    op.avatar_url,
    op.avatar_color,
    (c.kind = 'dm' AND op.id IS NULL),
    org.id,
    org.slug,
    org.name,
    ev.id,
    ev.slug,
    ev.title,
    ev.datetime,
    split_part(ow.name, ' ', 1),
    lm.id,
    lm.author_id,
    lm.author_name,
    -- A clarify shows the clarifier's note when there is one, else the copied words from the snapshot;
    -- delete and erase clear both.
    CASE WHEN lm.deleted_at IS NOT NULL THEN 'Message deleted'
         WHEN lm.audio_duration_ms IS NOT NULL THEN 'Voice message'
         WHEN lm.kind = 'clarify' THEN COALESCE(lm.body, lm.forward_snapshot ->> 'body')
         ELSE lm.body END,
    lm.kind,
    (lm.deleted_at IS NOT NULL),
    lm.created_at,
    -- P1545: an EMPTY channel the person has never opened counts unread 1 while it is in their Inbox
    -- (a group always; an event from 24 h before it starts until the grace window after). Opening it
    -- (mark_chat_read) sets last_read_at, which ends it. Real unread messages always win.
    CASE
      WHEN COALESCE(un.n, 0) > 0 THEN un.n
      WHEN lm.id IS NULL AND st.last_read_at IS NULL
           AND (c.kind = 'group'
                OR (c.kind = 'event' AND ev.datetime IS NOT NULL
                    AND now() >= ev.datetime - interval '24 hours'
                    AND now() <= ev.datetime + public.event_grace_interval()))
        THEN 1
      ELSE 0
    END,
    COALESCE(st.manual_unread, false),
    COALESCE(st.archived, false),
    st.last_read_at,
    (c.kind = 'dm' AND op.id IS NOT NULL AND public._chat_shared_reason(v_uid, op.id) = 'partner'),
    NULLIF(mine.since, '-infinity'::timestamptz),
    -- false for a 1:1 once either side has blocked the other (or the other account is gone); the
    -- blocked side only learns "cannot send", never who blocked whom
    (c.kind <> 'dm' OR (op.id IS NOT NULL AND NOT public._chat_blocked_either(v_uid, op.id))),
    (c.kind = 'dm' AND op.id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.chat_blocks b WHERE b.blocker_id = v_uid AND b.blocked_id = op.id)),
    -- P1592: lets the list render a round thread's root post as its title alone and mark a transcription
    lm.system_kind,
    lm.is_transcription
  FROM public._chat_my_conversations(v_uid) mine
  JOIN public.chat_conversations c ON c.id = mine.id
  LEFT JOIN public.chat_member_state st ON st.conversation_id = c.id AND st.profile_id = v_uid
  LEFT JOIN public.profiles op
         ON c.kind = 'dm'
        AND op.id = CASE WHEN c.dm_user_a = v_uid THEN c.dm_user_b ELSE c.dm_user_a END
  LEFT JOIN public.events ev ON ev.id = c.event_id
  LEFT JOIN public.organization org ON org.id = COALESCE(c.org_id, ev.org_id)
  LEFT JOIN public.profiles ow ON ow.id = c.owner_id
  LEFT JOIN LATERAL (
    SELECT m.id, m.author_id, ap.name AS author_name, m.body, m.kind, m.forward_snapshot, m.deleted_at, m.created_at,
           m.audio_duration_ms, m.system_kind, m.is_transcription
      FROM public.chat_messages m
      LEFT JOIN public.profiles ap ON ap.id = m.author_id
     WHERE m.conversation_id = c.id
       AND m.thread_root_id IS NULL
       AND m.created_at >= mine.since
       -- P1774: the removed line of a cancelled or declined listening round is never a chat's last message
       AND (m.deleted_at IS NULL OR m.system_kind IS DISTINCT FROM 'listening_round')
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 1
  ) lm ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS n
      FROM public.chat_messages m
     WHERE m.conversation_id = c.id
       AND m.thread_root_id IS NULL
       AND m.deleted_at IS NULL
       AND m.author_id IS DISTINCT FROM v_uid
       AND m.system_kind IS DISTINCT FROM 'call' -- P1711 D26: the one unread rule (src/app/data/chat-unread.ts)
       AND m.created_at >= mine.since
       AND m.created_at > COALESCE(st.last_read_at, '-infinity'::timestamptz)
  ) un ON true
  ORDER BY COALESCE(lm.created_at, c.created_at) DESC, c.id;
END;
$$;

-- ---- mirror_ask (from 20261020213000_p1520_mirror_v2.sql)
CREATE OR REPLACE FUNCTION public.mirror_ask(p_channel uuid, p_body text, p_client_id uuid DEFAULT NULL)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_conv   public.chat_conversations;
  v_mirror uuid;
  v_body   text;
  v_row    public.chat_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_channel;
  -- one error for "no such channel" and "not yours", so ids cannot be probed
  IF NOT FOUND OR v_conv.kind NOT IN ('group', 'event', 'circle') -- P1748
    
     OR public._chat_access_since(p_channel, v_uid) IS NULL THEN
    RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
  END IF;

  v_mirror := public._chat_ensure_mirror(v_uid);
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.chat_messages m WHERE m.author_id = v_uid AND m.client_id = p_client_id;
    IF FOUND THEN
      IF v_row.conversation_id <> v_mirror OR v_row.context_conversation_id IS DISTINCT FROM p_channel THEN
        RAISE EXCEPTION 'chat: client id already used' USING ERRCODE = '22023';
      END IF;
      RETURN v_row;
    END IF;
  END IF;

  v_body := NULLIF(btrim(COALESCE(p_body, '')), '');
  IF v_body IS NULL THEN
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, context_conversation_id, client_id, created_at)
  VALUES (v_mirror, v_uid, v_body, 'message', p_channel, p_client_id, clock_timestamp())
  ON CONFLICT (author_id, client_id) WHERE client_id IS NOT NULL DO NOTHING
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    SELECT * INTO v_row FROM public.chat_messages m WHERE m.author_id = v_uid AND m.client_id = p_client_id;
    IF v_row.conversation_id <> v_mirror OR v_row.context_conversation_id IS DISTINCT FROM p_channel THEN
      RAISE EXCEPTION 'chat: client id already used' USING ERRCODE = '22023';
    END IF;
    RETURN v_row;
  END IF;

  UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_mirror;
  INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at, manual_unread)
  VALUES (v_mirror, v_uid, v_row.created_at, false)
  ON CONFLICT (conversation_id, profile_id) DO UPDATE
    SET last_read_at  = GREATEST(COALESCE(public.chat_member_state.last_read_at, '-infinity'::timestamptz),
                                 EXCLUDED.last_read_at),
        manual_unread = false;
  RETURN v_row;
END;
$$;

-- ---- _mirror_begin_job (from 20261105233100_p1619_review_fixes.sql)
CREATE OR REPLACE FUNCTION public._mirror_begin_job(p_job uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- see the header: 50,000 tokens x 3 chars; and a row cap that keeps the payload bounded
  c_chars    constant integer := 150000;
  c_rows     constant integer := 2000;
  v_job      public.mirror_jobs;
  v_msg      public.chat_messages;
  v_mirror   public.chat_conversations;
  v_since    timestamptz;
  v_ctx      jsonb;
  v_out      jsonb;
  v_total    integer;
  v_ids      uuid[];
  v_out_ids  uuid[];
  v_locked   uuid[];
  v_refs     text[];
  v_spend    uuid;
  v_owner    text;
  v_channel  text;
  v_question jsonb;
  v_chars    integer := 150000;   -- the offer bound: c_chars, or the session profile's
  v_session  boolean := false;    -- P1604: a Clarified session thread is among the offered rows
  v_pass     integer;
  v_reply_usd numeric;
  v_open     uuid[];              -- P1619: copies that stay open for this attempt, decided once below
  v_chat_total integer;           -- P1619: main-chat messages in scope, for the omission note
BEGIN
  -- LOCK ORDER (no cycle with erase_chat_data_for, which takes message rows, then the context lock
  -- exclusively, then jobs): this function takes context rows FOR SHARE, then the context lock SHARED, then
  -- the job row. The first read of the job is unlocked; its state is checked again under the lock below.
  SELECT * INTO v_job FROM public.mirror_jobs j WHERE j.id = p_job AND j.kind IN ('reply', 'ask');
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_job.state = 'done' THEN
    RETURN jsonb_build_object('status', 'done', 'reply_message_id', v_job.reply_message_id);
  END IF;
  IF v_job.state = 'cancelled' THEN
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  IF v_job.state = 'running' AND v_job.started_at > now() - interval '3 minutes' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  IF v_job.attempts >= 3 THEN
    UPDATE public.mirror_jobs j SET state = 'failed', error_code = COALESCE(j.error_code, 'attempts'),
           finished_at = now() WHERE j.id = p_job;
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = v_job.trigger_message_id;
  SELECT * INTO v_mirror FROM public.chat_conversations c WHERE c.id = v_msg.conversation_id;
  IF v_msg.deleted_at IS NOT NULL OR v_mirror.kind <> 'mirror' OR v_mirror.owner_id <> v_job.owner_id THEN
    UPDATE public.mirror_jobs j SET state = 'cancelled', finished_at = now() WHERE j.id = p_job;
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  -- P1576 backstop: the Mirror never answers a voice note before its transcript is done.
  IF v_msg.audio_duration_ms IS NOT NULL
     AND (v_msg.transcript_status IS DISTINCT FROM 'done' OR btrim(COALESCE(v_msg.transcript, '')) = '') THEN
    IF v_msg.transcript_status IS DISTINCT FROM 'pending' THEN
      UPDATE public.mirror_jobs j SET state = 'cancelled', error_code = 'transcript_failed', finished_at = now()
       WHERE j.id = p_job;
      RETURN jsonb_build_object('status', 'cancelled');
    END IF;
    RETURN jsonb_build_object('status', 'waiting');
  END IF;
  SELECT split_part(COALESCE(p.name, ''), ' ', 1) INTO v_owner FROM public.profiles p WHERE p.id = v_job.owner_id;

  IF v_job.kind = 'ask' THEN
    v_since := public._chat_access_since(v_job.context_conversation_id, v_job.owner_id);
    IF v_since IS NULL THEN
      UPDATE public.mirror_jobs j SET state = 'cancelled', error_code = 'no_access', finished_at = now()
       WHERE j.id = p_job;
      RETURN jsonb_build_object('status', 'cancelled');
    END IF;
    SELECT CASE c.kind
             WHEN 'group' THEN (SELECT o.name || ' · General' FROM public.organization o WHERE o.id = c.org_id)
             WHEN 'event' THEN (SELECT e.title FROM public.events e WHERE e.id = c.event_id)
             WHEN 'circle' THEN public._chat_circle_title(c.id, v_job.owner_id) -- P1748
           END
      INTO v_channel FROM public.chat_conversations c WHERE c.id = v_job.context_conversation_id;

    -- The main-channel messages the owner may read, up to the moment of the ask, newest first within the
    -- offer bound; locked below in one pass, then read.
    v_ids := ARRAY(
        SELECT s.id FROM (
          SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
            FROM public.chat_messages x
           WHERE x.conversation_id = v_job.context_conversation_id AND x.thread_root_id IS NULL
             AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_msg.created_at
           ORDER BY x.created_at DESC, x.id DESC LIMIT c_rows) s
         WHERE COALESCE(s.before, 0) < c_chars);

    v_out_ids := '{}';
    -- ONE lock pass over every offered row, FOR SHARE SKIP LOCKED (P1547 review 2). erase_chat_data_for
    -- locks rows in phases (the erased person's own rows, then copies of them, then copied threads, then
    -- titles), so a start that WAITED on one of those rows while holding another could deadlock with it.
    -- A row an erase (or an edit) holds is skipped instead: never read, never sent, and absent from
    -- derived_refs, which are computed from exactly the rows locked and read below. Rows this start does
    -- lock are ones the erase has not reached yet; the erase then waits for this transaction and, under
    -- the context lock, cancels the job by the refs recorded here.
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY(v_ids || v_out_ids)
       ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    -- The message this job answers must be among the rows read: if an edit or erase holds it, SKIP LOCKED
    -- would drop it and the model would answer an older message (P1547 review 3). Busy; the client retries.
    IF v_msg.id = ANY(v_ids || v_out_ids) AND NOT (v_msg.id = ANY(v_locked)) THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    v_ids := ARRAY(SELECT u FROM unnest(v_ids) u WHERE u = ANY(v_locked));
    v_out_ids := ARRAY(SELECT u FROM unnest(v_out_ids) u WHERE u = ANY(v_locked));

    -- Erasure takes this lock exclusively before it cancels derived jobs, so refs recorded below are seen
    -- by it. TRY, never wait: waiting here while holding the rows above could close a cycle with an erase
    -- that holds the lock and wants one of those rows. An erase under way means "busy"; the client retries.
    IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'who',  CASE WHEN t.author_id = v_job.owner_id THEN 'owner' ELSE 'other' END,
             'name', COALESCE(tp.name, 'Deleted user'),
             'body', COALESCE(t.body, CASE WHEN t.transcript_status = 'done' THEN t.transcript END),
             'voice', CASE WHEN t.audio_duration_ms IS NOT NULL
                           THEN CASE WHEN t.transcript_status = 'done' THEN 'transcript' ELSE 'untranscribed' END
                      END,
             'quoted', CASE WHEN t.forward_snapshot IS NULL THEN NULL
                            ELSE jsonb_build_object('name', t.forward_snapshot ->> 'author_name',
                                                    'body', t.forward_snapshot ->> 'body')
                                 -- P1619 review: when the quoted message was first written, as the reply path carries it
                                 || CASE WHEN t.forward_snapshot ->> 'created_at' IS NOT NULL
                                         THEN jsonb_build_object('sent_at', t.forward_snapshot ->> 'created_at') ELSE '{}'::jsonb END END,
             'attachment', t.attachment_kind,
             'at', t.created_at) ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_ctx
      FROM public.chat_messages t
      LEFT JOIN public.profiles tp ON tp.id = t.author_id
     WHERE t.id = ANY(v_ids) AND t.deleted_at IS NULL;
    v_question := jsonb_build_object('body', left(v_msg.body, 4000));
  ELSE
    -- A mirror-chat reply: the mirror itself, never the channel asks kept there. P1546 scope: a question
    -- inside a thread sees that thread (root and replies) as 'context'; P1547: plus the main chat as
    -- 'outside' (thread roots, never replies). A question outside threads sees the main chat only.
    -- P1604: a Clarified session thread among the rows widens the offer to its profile (100,000 tokens x 3 chars) and the
    -- selection is made again over the wider window; nothing else changes the offer. mirror-agent.ts reads the same flag.
    -- P1619: only an OPEN copy counts here and costs its full text; a folded one costs its one line.
    -- P1619: which copies stay open is decided ONCE per attempt, here, before any offer pass, and used by the row cost, the payload, the
    -- refs and the profile alike; nothing reopens after the reservation. A retry recomputes it from the same trigger.
    -- P1619 review: there is no fold list. A copy is folded exactly when it is NOT in v_open, so a copy the classifier never reached
    -- (past its candidate cap) is folded, never sent in full.
    SELECT COALESCE(array_agg(f.copy_id) FILTER (WHERE f.is_open), '{}') INTO v_open
      FROM public._mirror_fold_state(v_job.owner_id, v_msg) f;
    FOR v_pass IN 1..2 LOOP
      v_ids := ARRAY(
          SELECT s.id FROM (
            SELECT x.id, sum(CASE WHEN public._mirror_copy_is_folded(x, v_open) THEN public._mirror_folded_chars(x) ELSE public._mirror_row_chars(x) END) OVER (ORDER BY x.created_at DESC, x.id DESC
                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
              FROM public.chat_messages x
             WHERE x.conversation_id = v_mirror.id AND x.context_conversation_id IS NULL
               AND public._mirror_in_scope(x, v_msg)
               AND x.deleted_at IS NULL AND x.created_at <= v_msg.created_at
             ORDER BY x.created_at DESC, x.id DESC LIMIT c_rows) s
           WHERE COALESCE(s.before, 0) < v_chars);
      IF v_msg.thread_root_id IS NOT NULL THEN
        v_out_ids := ARRAY(
            SELECT s.id FROM (
              SELECT x.id, sum(CASE WHEN public._mirror_copy_is_folded(x, v_open) THEN public._mirror_folded_chars(x) ELSE public._mirror_row_chars(x) END) OVER (ORDER BY x.created_at DESC, x.id DESC
                       ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
                FROM public.chat_messages x
               WHERE x.conversation_id = v_mirror.id AND x.context_conversation_id IS NULL
                 AND x.thread_root_id IS NULL AND x.id <> v_msg.thread_root_id
                 AND x.deleted_at IS NULL AND x.created_at <= v_msg.created_at
               ORDER BY x.created_at DESC, x.id DESC LIMIT c_rows) s
             WHERE COALESCE(s.before, 0) < v_chars);
      ELSE
        v_out_ids := '{}';
      END IF;
      v_session := EXISTS (SELECT 1 FROM public.chat_messages x
                            WHERE x.id = ANY(v_ids || v_out_ids) AND x.deleted_at IS NULL
                              AND x.id = ANY(v_open)   -- P1619: only an OPEN session copy widens the offer and the reservation
                              AND x.forward_snapshot ->> 'session_thread' = 'true');
      EXIT WHEN v_pass = 2 OR NOT v_session;
      v_chars := 300000;
    END LOOP;

    -- ONE lock pass over every offered row, FOR SHARE SKIP LOCKED (P1547 review 2). erase_chat_data_for
    -- locks rows in phases (the erased person's own rows, then copies of them, then copied threads, then
    -- titles), so a start that WAITED on one of those rows while holding another could deadlock with it.
    -- A row an erase (or an edit) holds is skipped instead: never read, never sent, and absent from
    -- derived_refs, which are computed from exactly the rows locked and read below. Rows this start does
    -- lock are ones the erase has not reached yet; the erase then waits for this transaction and, under
    -- the context lock, cancels the job by the refs recorded here.
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY(v_ids || v_out_ids)
       ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    -- The message this job answers must be among the rows read: if an edit or erase holds it, SKIP LOCKED
    -- would drop it and the model would answer an older message (P1547 review 3). Busy; the client retries.
    IF v_msg.id = ANY(v_ids || v_out_ids) AND NOT (v_msg.id = ANY(v_locked)) THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    v_ids := ARRAY(SELECT u FROM unnest(v_ids) u WHERE u = ANY(v_locked));
    v_out_ids := ARRAY(SELECT u FROM unnest(v_out_ids) u WHERE u = ANY(v_locked));
    -- P1619 review: the flag is decided again from the rows that SURVIVED the lock pass, before the reservation. A session copy an erase
    -- or an edit held was skipped above; it must not keep the session reservation (0.225) or the session profile for an offer that
    -- no longer holds it. The profile and the reservation still come from this one flag.
    v_session := EXISTS (SELECT 1 FROM public.chat_messages x
                          WHERE x.id = ANY(v_ids || v_out_ids) AND x.deleted_at IS NULL
                            AND x.id = ANY(v_open)
                            AND x.forward_snapshot ->> 'session_thread' = 'true');

    -- Erasure takes this lock exclusively before it cancels derived jobs, so refs recorded below are seen
    -- by it. TRY, never wait: waiting here while holding the rows above could close a cycle with an erase
    -- that holds the lock and wants one of those rows. An erase under way means "busy"; the client retries.
    IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;

    SELECT COALESCE(jsonb_agg(CASE WHEN public._mirror_copy_is_folded(t, v_open) THEN public._mirror_folded_context_item(t) ELSE public._mirror_context_item(t) END ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_ctx
      FROM public.chat_messages t WHERE t.id = ANY(v_ids) AND t.deleted_at IS NULL;
    IF v_msg.thread_root_id IS NOT NULL THEN
      SELECT COALESCE(jsonb_agg(CASE WHEN public._mirror_copy_is_folded(t, v_open) THEN public._mirror_folded_context_item(t) ELSE public._mirror_context_item(t) END ORDER BY t.created_at, t.id), '[]'::jsonb)
        INTO v_out
        FROM public.chat_messages t WHERE t.id = ANY(v_out_ids) AND t.deleted_at IS NULL;
      SELECT count(*) INTO v_total FROM public.chat_messages x
       WHERE x.conversation_id = v_mirror.id AND x.context_conversation_id IS NULL
         AND public._mirror_in_scope(x, v_msg)
         AND x.deleted_at IS NULL AND x.created_at <= v_msg.created_at;
    ELSE
      SELECT count(*) INTO v_chat_total FROM public.chat_messages x
       WHERE x.conversation_id = v_mirror.id AND x.context_conversation_id IS NULL
         AND public._mirror_in_scope(x, v_msg)
         AND x.deleted_at IS NULL AND x.created_at <= v_msg.created_at;
    END IF;
    v_question := NULL;  -- the trigger is the last item of the context
  END IF;

  -- whose words are in it, from exactly the rows read (locked, not deleted). A channel ask sends only each
  -- row's author and a forward's original author and body; a mirror row also its copied thread, a 1:1
  -- copy's title, and whatever an earlier mirror answer was derived from.
  IF v_job.kind = 'ask' THEN
    SELECT array_remove(array_agg(DISTINCT r), NULL) INTO v_refs FROM (
      SELECT public._chat_author_ref(t.author_id) AS r
        FROM public.chat_messages t WHERE t.id = ANY(v_ids) AND t.deleted_at IS NULL AND t.author_id IS NOT NULL
      UNION
      SELECT public._chat_author_ref(t.forward_author_id)
        FROM public.chat_messages t WHERE t.id = ANY(v_ids) AND t.deleted_at IS NULL AND t.forward_author_id IS NOT NULL
    ) refs;
  ELSE
    SELECT array_remove(array_agg(DISTINCT r), NULL) INTO v_refs FROM (
      SELECT public._chat_author_ref(t.author_id) AS r
        FROM public.chat_messages t
       WHERE t.id = ANY(v_ids || v_out_ids) AND t.deleted_at IS NULL AND t.author_id IS NOT NULL
      UNION
      SELECT public._chat_author_ref(t.forward_author_id)
        FROM public.chat_messages t
       WHERE t.id = ANY(v_ids || v_out_ids) AND t.deleted_at IS NULL AND t.forward_author_id IS NOT NULL
      UNION
      SELECT e ->> 'author_ref'
        FROM public.chat_messages t,
             jsonb_array_elements(COALESCE(t.forward_snapshot -> 'thread', '[]'::jsonb)) e
       WHERE t.id = ANY(v_ids || v_out_ids) AND t.deleted_at IS NULL
      UNION
      SELECT t.forward_snapshot ->> 'conversation_title_ref'
        FROM public.chat_messages t
       WHERE t.id = ANY(v_ids || v_out_ids) AND t.deleted_at IS NULL AND t.forward_snapshot ? 'conversation_title_ref'
      UNION
      SELECT unnest(t.derived_refs)
        FROM public.chat_messages t
       WHERE t.id = ANY(v_ids || v_out_ids) AND t.deleted_at IS NULL AND t.kind = 'agent'
    ) refs;
  END IF;

  -- Now the job row, and its state again: another start may have run while this one waited.
  SELECT * INTO v_job FROM public.mirror_jobs j WHERE j.id = p_job FOR UPDATE;
  IF v_job.state = 'done' THEN
    RETURN jsonb_build_object('status', 'done', 'reply_message_id', v_job.reply_message_id);
  END IF;
  IF v_job.state = 'cancelled' THEN
    RETURN jsonb_build_object('status', 'cancelled');
  END IF;
  IF (v_job.state = 'running' AND v_job.started_at > now() - interval '3 minutes') OR v_job.attempts >= 3 THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  -- A restarted dead attempt may still have been billed: its reservation is charged in full, never released.
  IF v_job.state = 'running' AND v_job.spend_id IS NOT NULL THEN
    UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now()
     WHERE s.id = v_job.spend_id AND s.state = 'reserved';
  END IF;
  v_reply_usd := (public._mirror_limits() ->> CASE WHEN v_session THEN 'reply_session_max_usd' ELSE 'reply_max_usd' END)::numeric;
  v_spend := public._mirror_reserve(v_job.owner_id, 'reply', v_reply_usd);
  IF v_spend IS NULL THEN
    UPDATE public.mirror_jobs j SET state = 'capped', error_code = 'cap', finished_at = now() WHERE j.id = p_job;
    RETURN jsonb_build_object('status', 'capped');
  END IF;

  UPDATE public.mirror_jobs j
     SET state = 'running', attempts = j.attempts + 1, started_at = now(), finished_at = NULL,
         error_code = NULL, derived_refs = COALESCE(v_refs, '{}'), spend_id = v_spend
   WHERE j.id = p_job;

  RETURN jsonb_build_object(
    'status', 'run',
    'kind', v_job.kind,
    'owner_id', v_job.owner_id,
    'mirror_name', v_mirror.title,
    'owner_first_name', NULLIF(v_owner, ''),
    'channel_title', v_channel,
    'question', v_question,
    'context', v_ctx,
    'outside', v_out,
    'thread_total', v_total,
    'reserved_usd', v_reply_usd,
    'session', v_session,
    'chat_total', v_chat_total,
    'attempt', v_job.attempts + 1);
END;
$$;
