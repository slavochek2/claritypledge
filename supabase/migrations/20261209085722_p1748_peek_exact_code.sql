-- P1748 /finish round 4 (Gemini, verified): the old-code fallback in circle_peek guessed the meeting (newest kept
-- invite), so a typo or another meeting's old code could seat the person in the wrong meeting or burn a kept invite;
-- and its cleanup could remove a refusal made before the claim. Now:
--   circle_invite_redeem stores the exact code it sends a new account to (pending_code), and the fallback matches
--   only that code (replacing round 3's open-meeting filter, which a guess needed and an exact match does not);
--   the cleanup removes a request only if this claim created it.
--
-- diffed against: circle_invite_redeem from 20261209070940_p1748_meeting_review_fixes.sql and circle_peek from
-- 20261209084035_p1748_peek_relink_cleanup.sql, changed only where marked "P1748 review round 4".
-- client-safe: same signatures and states; the new column is read only by these functions.
-- Rollback: re-apply both functions from those migrations; the column can stay.

ALTER TABLE public.chat_circle_invites ADD COLUMN IF NOT EXISTS pending_code text;
COMMENT ON COLUMN public.chat_circle_invites.pending_code IS
  'P1748: the link code a pending press sent the new account to; only that code takes the kept seat (circle_peek).';

-- The press.
CREATE OR REPLACE FUNCTION public.circle_invite_redeem(p_token_hash text, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_inv   public.chat_circle_invites;
  v_conv  uuid;
  v_code  text;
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
    v_code := (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = v_conv);
    -- P1748 review round 4: remember the exact code the person is sent to, so only that code takes this seat.
    UPDATE public.chat_circle_invites i SET pending_uid = p_uid, pending_code = v_code WHERE i.token_hash = p_token_hash;
    RETURN jsonb_build_object('outcome', 'pending', 'code', v_code);
  END IF;
  RETURN public._circle_invite_join(v_conv, p_uid, v_inv.invited_by);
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
  v_relink boolean := false;
  v_claimed boolean := false;
  v_prior  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT l.conversation_id INTO v_conv FROM public.chat_circle_links l WHERE l.code = btrim(COALESCE(p_code, ''));
  -- P1748 review round 2: the press sends a new account to the link as it was. If the host made a new link in the
  -- seconds the sign-in took, that code finds no meeting; look up this account's own kept invite instead. Only the
  -- seat is taken this way: anything but 'member' still answers 'gone', so an old code reveals nothing else.
  -- P1748 review round 4: only the exact code that press handed out (pending_code); never a guess, so a typo or
  -- another meeting's old code finds nothing and burns no kept invite.
  IF v_conv IS NULL THEN
    SELECT i.conversation_id INTO v_conv FROM public.chat_circle_invites i
     WHERE i.pending_uid = v_uid AND i.pending_code = btrim(COALESCE(p_code, ''))
     LIMIT 1;
    v_relink := v_conv IS NOT NULL;
  END IF;
  v_host := CASE WHEN v_conv IS NOT NULL THEN public._circle_host(v_conv) END;
  IF v_host IS NULL OR public._circle_barred(v_uid) THEN -- P1748 review: restricted accounts too
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  -- P1748 review (H1): the seat an email invite kept for this account, taken once its profile exists.
  IF EXISTS (SELECT 1 FROM public.chat_circle_invites i WHERE i.pending_uid = v_uid AND i.conversation_id = v_conv)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
    PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv FOR UPDATE;
    -- P1748 review round 4: a request (or a refusal) made before this claim is the person's own, never removed below.
    SELECT r.status INTO v_prior FROM public.chat_circle_requests r
     WHERE r.conversation_id = v_conv AND r.profile_id = v_uid;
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
      v_claimed := true;
    END IF;
    v_host := public._circle_host(v_conv);
  END IF;
  IF public._circle_is_member(v_conv, v_uid) THEN
    v_state := 'member';
  ELSIF v_relink THEN -- P1748 review round 2
    -- P1748 review round 3: the person is told the link no longer works, so a waiting request this claim just made
    -- (the inviter had left) would sit in the host's list for someone who never knew; it is removed.
    IF v_claimed AND v_prior IS NULL THEN -- P1748 review round 4
      DELETE FROM public.chat_circle_requests r WHERE r.conversation_id = v_conv AND r.profile_id = v_uid;
    END IF;
    RETURN jsonb_build_object('state', 'gone');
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

REVOKE ALL ON FUNCTION public.circle_invite_redeem(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_peek(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_peek(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_invite_redeem(text, uuid) TO service_role;
