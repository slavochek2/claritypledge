-- P1748 /finish round 8 (Gemini, verified): a person restricted (or made an agent) after asking to join stayed in the
-- host's waiting list and could be let in, though restricted accounts cannot join (P1763). circle_waiting now hides
-- them and circle_let_in answers 'gone' for them.
--
-- diffed against: 20261208135956_p1748_meeting_chats.sql (circle_let_in, circle_waiting), changed only where marked
-- "P1748 review round 8".
-- client-safe: same signatures and return values ('gone' already exists for let in).
-- Rollback: re-apply both functions from 20261208135956_p1748_meeting_chats.sql.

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
     OR public._chat_blocked_either(v_uid, p_profile)
     OR public._circle_barred(p_profile) THEN -- P1748 review round 8: restricted (or made an agent) after asking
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
     AND NOT public._circle_barred(r.profile_id) -- P1748 review round 8
   ORDER BY r.requested_at, p.id
   LIMIT 20;
$$;

REVOKE ALL ON FUNCTION public.circle_let_in(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_waiting(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_let_in(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_waiting(uuid) TO authenticated;
