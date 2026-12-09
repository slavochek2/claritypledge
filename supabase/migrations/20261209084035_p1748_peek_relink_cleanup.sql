-- P1748 /finish round 3 (Gemini, verified): two gaps in the old-code fallback circle_peek gained in 20261209081305.
--   A kept invite whose inviter has since left turns the claim into a waiting request, while the old code answers
--   'gone': the host saw someone waiting who had been told the link no longer works. The claim's request is now
--   removed when the answer is 'gone'.
--   With two kept invites, the newest could point at a meeting since closed and shadow the open one; the fallback now
--   considers open meetings only.
--
-- diffed against: 20261209081305_p1748_peek_after_new_link.sql (circle_peek), changed only where marked
-- "P1748 review round 3".
-- client-safe: same signature and states.
-- Rollback: re-apply circle_peek from 20261209081305_p1748_peek_after_new_link.sql.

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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT l.conversation_id INTO v_conv FROM public.chat_circle_links l WHERE l.code = btrim(COALESCE(p_code, ''));
  -- P1748 review round 2: the press sends a new account to the link as it was. If the host made a new link in the
  -- seconds the sign-in took, that code finds no meeting; look up this account's own kept invite instead. Only the
  -- seat is taken this way: anything but 'member' still answers 'gone', so an old code reveals nothing else.
  IF v_conv IS NULL THEN
    SELECT i.conversation_id INTO v_conv FROM public.chat_circle_invites i
     WHERE i.pending_uid = v_uid
       AND public._circle_host(i.conversation_id) IS NOT NULL -- P1748 review round 3: a closed meeting never shadows an open one
     ORDER BY i.created_at DESC LIMIT 1;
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
    IF v_claimed THEN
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

REVOKE ALL ON FUNCTION public.circle_peek(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_peek(text) TO authenticated;
