-- P1748 /finish round 12 (Gemini, verified by reading): circle_ask read the link code before locking the meeting row
-- and never read it again. A host's "Make a new link" that committed in between (it takes the same row lock, replaces
-- the code and clears waiters) left circle_ask recording a wait through the dead code; the asker was then told "gone"
-- while the host saw them waiting. circle_ask now re-reads the code after taking the lock, and answers gone if it moved.
--
-- diffed against: 20261209070940_p1748_meeting_review_fixes.sql (circle_ask), changed only where marked
-- "P1748 review round 12".
-- client-safe: same signature and return shape.
-- Rollback: re-apply circle_ask from 20261209070940_p1748_meeting_review_fixes.sql.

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
    -- P1748 review round 12: a new link may have committed while this waited for the lock; the old code is dead then.
    IF NOT EXISTS (SELECT 1 FROM public.chat_circle_links l
                    WHERE l.code = btrim(COALESCE(p_code, '')) AND l.conversation_id = v_conv) THEN
      v_conv := NULL;
    END IF;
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

REVOKE ALL ON FUNCTION public.circle_ask(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_ask(text) TO authenticated;
