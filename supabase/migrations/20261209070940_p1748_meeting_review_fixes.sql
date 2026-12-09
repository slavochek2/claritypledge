-- P1748 review fixes (/finish round 1: Gemini, GLM, Opus, the migrations and specs reviewers, the commit security
-- review). Each change is marked "P1748 review" with the finding it closes:
--   H1  an invite to an address with no account could never succeed: the member row needs a profile, and the profile
--       is made by the sign-in that follows. The press now spends the ticket and keeps the seat claim on the invite
--       (pending_uid); the link page takes the seat once the profile exists.
--   M1  a skipped send (member, block either way, agent, restricted) inserted no row, so the per-address limit
--       answered differently for a blocked address and told the host about a block. A skipped send is now recorded
--       (spent at once: never mailed, never redeemable), and both limits move the same way.
--   M2  agent and restricted accounts could join through an email invite (and a restricted one through the link).
--   M3  a used, expired or refused ticket kept returning the current link code, so a new link could not cut off old
--       invite emails. A ticket now returns the code only while the link is the one it was sent with (link_code).
--   L1  a new link left people waiting on the old one, who were told it no longer works; it now clears them too.
--   L2  the per-address limit is now taken under its own lock, so two hosts cannot both pass it at once.
--       The waiting cap counts only people the host can see, so blocked askers cannot fill it.
--       An invite from someone no longer in the meeting puts the person on the waiting list instead of adding them.
--       Invite rows (third-party addresses) are deleted a day after they expire.
--       A kept Clarify copy of an untitled meeting is titled "Meeting", never with members' first names, which
--       erasure could not reach.
--
-- diffed against: 20261208135956_p1748_meeting_chats.sql (every function below), changed only where marked
-- P1748 review; the three clarify functions are extracted verbatim from it by script.
-- client-safe: no client-facing signature or return shape changes; circle_peek and circle_ask keep their states,
-- circle_invite_redeem adds the outcome 'pending', which only the meeting-invite function reads (same release).
-- Rollback: re-apply the functions from 20261208135956_p1748_meeting_chats.sql; the two new columns can stay.

ALTER TABLE public.chat_circle_invites
  ADD COLUMN IF NOT EXISTS pending_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_code text;
CREATE INDEX IF NOT EXISTS chat_circle_invites_pending ON public.chat_circle_invites (pending_uid, conversation_id)
  WHERE pending_uid IS NOT NULL;
COMMENT ON TABLE public.chat_circle_invites IS
  'P1748: email invites. Only the ticket hash is stored. Kept a day past expiry (the limits count them), then deleted.';

-- Records a wait for p_uid unless they were declined; returns the state they are in.
CREATE OR REPLACE FUNCTION public._circle_request(p_conversation uuid, p_uid uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_host   uuid := public._circle_host(p_conversation);
BEGIN
  SELECT r.status INTO v_status FROM public.chat_circle_requests r
   WHERE r.conversation_id = p_conversation AND r.profile_id = p_uid;
  IF v_status IS NOT NULL THEN
    RETURN v_status;
  END IF;
  -- P1748 review: count only waiters the host can see; people with a block either way with the host never show.
  IF (SELECT count(*) FROM public.chat_circle_requests r
       WHERE r.conversation_id = p_conversation AND r.status = 'waiting'
         AND NOT public._chat_blocked_either(v_host, r.profile_id)) >= 20 THEN
    RETURN 'full';
  END IF;
  INSERT INTO public.chat_circle_requests (conversation_id, profile_id, status)
  VALUES (p_conversation, p_uid, 'waiting')
  ON CONFLICT (conversation_id, profile_id) DO NOTHING;
  RETURN 'waiting';
END;
$$;

-- P1748 review: what an email invite does once its ticket is spent and the person has a profile. The caller holds
-- the chat row lock. outcome: member | ask | full | gone.
CREATE OR REPLACE FUNCTION public._circle_invite_join(p_conversation uuid, p_uid uuid, p_invited_by uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_code  text := (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = p_conversation);
  v_state text;
BEGIN
  IF public._circle_host(p_conversation) IS NULL THEN
    RETURN jsonb_build_object('outcome', 'gone');
  END IF;
  IF public._circle_is_member(p_conversation, p_uid) THEN
    RETURN jsonb_build_object('outcome', 'member', 'conversation_id', p_conversation, 'code', v_code);
  END IF;
  PERFORM public._circle_lock_pairs(p_conversation, p_uid);
  -- Left before, a block with a member, or the inviter is no longer in the meeting: wait like a link joiner.
  IF EXISTS (SELECT 1 FROM public.chat_circle_members m WHERE m.conversation_id = p_conversation AND m.profile_id = p_uid)
     OR public._circle_blocked_with_member(p_conversation, p_uid)
     OR p_invited_by IS NULL OR NOT public._circle_is_member(p_conversation, p_invited_by) THEN
    v_state := public._circle_request(p_conversation, p_uid);
    RETURN jsonb_build_object('outcome', CASE WHEN v_state = 'full' THEN 'full' ELSE 'ask' END, 'code', v_code);
  END IF;
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RETURN jsonb_build_object('outcome', 'full', 'code', v_code);
  END IF;
  PERFORM public._circle_add(p_conversation, p_uid, 'email');
  RETURN jsonb_build_object('outcome', 'member', 'conversation_id', p_conversation, 'code', v_code);
END;
$$;
REVOKE ALL ON FUNCTION public._circle_invite_join(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- P1748 review: an account that may not join meetings (agents; restricted accounts, P1763).
CREATE OR REPLACE FUNCTION public._circle_barred(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = p_uid)
      OR EXISTS (SELECT 1 FROM public.account_restrictions r WHERE r.profile_id = p_uid);
$$;
REVOKE ALL ON FUNCTION public._circle_barred(uuid) FROM PUBLIC, anon, authenticated;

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
  -- P1748 review: the old link is dead for everyone on it: the declined may ask again, and waiters (whose page now
  -- says the link no longer works) leave the host's list.
  DELETE FROM public.chat_circle_requests r WHERE r.conversation_id = p_conversation;
  RETURN v_code;
END;
$$;

-- What the link page shows, without asking. state: member | can_ask | waiting | declined | full | gone.
-- 'gone' covers an unknown code, a replaced link and a closed meeting alike, so codes cannot be probed.
-- P1748 review: VOLATILE, because an email invite pressed before the account had a profile takes its seat here.
CREATE OR REPLACE FUNCTION public.circle_peek(p_code text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_conv   uuid;
  v_host   uuid;
  v_status text;
  v_state  text;
  v_by     uuid;
  v_p      public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT l.conversation_id INTO v_conv FROM public.chat_circle_links l WHERE l.code = btrim(COALESCE(p_code, ''));
  v_host := CASE WHEN v_conv IS NOT NULL THEN public._circle_host(v_conv) END;
  IF v_host IS NULL OR public._circle_barred(v_uid) THEN -- P1748 review: restricted accounts too
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  -- P1748 review (H1): the seat an email invite kept for this account, taken once its profile exists.
  IF EXISTS (SELECT 1 FROM public.chat_circle_invites i WHERE i.pending_uid = v_uid AND i.conversation_id = v_conv)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
    PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv FOR UPDATE;
    -- Several invites may be waiting (two tickets pressed): all are cleared, and the one from someone still in the
    -- meeting decides, so a stale inviter never turns a good invite into a wait.
    WITH cleared AS (
      UPDATE public.chat_circle_invites i SET pending_uid = NULL
       WHERE i.pending_uid = v_uid AND i.conversation_id = v_conv
      RETURNING i.invited_by, i.created_at)
    SELECT c.invited_by INTO v_by FROM cleared c
     ORDER BY public._circle_is_member(v_conv, c.invited_by) DESC NULLS LAST, c.created_at
     LIMIT 1;
    IF FOUND THEN
      PERFORM public._circle_invite_join(v_conv, v_uid, v_by);
    END IF;
    v_host := public._circle_host(v_conv);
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
     OR public._circle_barred(v_uid) THEN -- P1748 review: restricted accounts too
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
    'host_name', (SELECT p.name FROM public.profiles p WHERE p.id = p_uid));
END;
$$;

-- What the invite page shows, spending nothing. state: ok | used | expired | gone (closed, unknown) | restricted
-- (an admin's address: never signed in this way, P1380; P1748 review: an agent's or a restricted account's too).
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
  -- P1748 review (M3): the code only while the link is the one this ticket was sent with.
  v_code := (SELECT l.code FROM public.chat_circle_links l
              WHERE l.conversation_id = v_inv.conversation_id AND l.code = v_inv.link_code);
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
  IF v_user IS NOT NULL AND (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user AND p.is_admin)
                             OR public._circle_barred(v_user)) THEN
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
-- spend the ticket, then add the member or record why not. outcome: member | ask | full | gone | pending (P1748
-- review: no profile yet; the link page takes the seat) | used | expired | restricted | mismatch.
-- Only member, ask, full, gone and pending spend the ticket.
CREATE OR REPLACE FUNCTION public.circle_invite_redeem(p_token_hash text, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_inv   public.chat_circle_invites;
  v_conv  uuid;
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
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid AND p.is_admin)
     OR public._circle_barred(p_uid) THEN -- P1748 review (M2)
    RETURN jsonb_build_object('outcome', 'restricted');
  END IF;

  UPDATE public.chat_circle_invites i SET used_at = now() WHERE i.token_hash = p_token_hash;
  v_conv := v_inv.conversation_id;
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv FOR UPDATE;
  -- P1748 review (H1): a new account has no profile until its sign-in completes, and membership needs one.
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid) THEN
    IF public._circle_host(v_conv) IS NULL THEN
      RETURN jsonb_build_object('outcome', 'gone');
    END IF;
    UPDATE public.chat_circle_invites i SET pending_uid = p_uid WHERE i.token_hash = p_token_hash;
    RETURN jsonb_build_object('outcome', 'pending',
      'code', (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = v_conv));
  END IF;
  RETURN public._circle_invite_join(v_conv, p_uid, v_inv.invited_by);
END;
$$;

-- ============================================================================
-- Kept Clarify copies (extracted verbatim from 20261208135956_p1748_meeting_chats.sql, changed where marked)
-- ============================================================================
-- ---- clarify_chat_message (from 20261208135956_p1748_meeting_chats.sql)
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
      v_title := COALESCE(NULLIF(btrim(v_src_conv.title), ''), 'Meeting'); -- P1748 review: a kept copy never holds members' names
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

-- ---- clarify_start_chat (from 20261208135956_p1748_meeting_chats.sql)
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
        v_title := COALESCE(NULLIF(btrim(v_c.title), ''), 'Meeting'); -- P1748 review: a kept copy never holds members' names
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

-- ---- clarify_start_recording (from 20261208135956_p1748_meeting_chats.sql)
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
    v_title := COALESCE(NULLIF(btrim(v_conv.title), ''), 'Meeting'); -- P1748 review: a kept copy never holds members' names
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
