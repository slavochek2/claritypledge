-- P1820: the host adds a person to a meeting directly (Add people), and members read who is in it (the
-- "In meeting" badge). Same locks and guards as Let in (20261209114918_p1748_barred_waiters.sql), plus P1800's
-- adding rules (2026-12-08): only someone the host could message today, never the admin, an agent or a
-- restricted account, never a blocked pair, never someone who left, within the cap, and each added person with
-- no direct chat with the host counts toward the host's 20 new chats a day (the P1751 limit).
--
-- new function: circle_add_person, circle_members (no prior definition).
-- client-safe: additive (a new way value, a nullable column, two new functions). Nothing existing changes.
-- Rollback: DROP FUNCTION public.circle_add_person(uuid, uuid); DROP FUNCTION public.circle_members(uuid);
--           ALTER TABLE public.chat_circle_members DROP COLUMN added_by; restore the way CHECK to
--           ('host', 'email', 'link') after deleting or re-labelling any 'added' rows.

ALTER TABLE public.chat_circle_members ADD COLUMN IF NOT EXISTS added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.chat_circle_members DROP CONSTRAINT IF EXISTS chat_circle_members_way_check;
ALTER TABLE public.chat_circle_members ADD CONSTRAINT chat_circle_members_way_check
  CHECK (way IN ('host', 'email', 'link', 'added'));
CREATE INDEX IF NOT EXISTS chat_circle_members_added_by
  ON public.chat_circle_members (added_by, joined_at) WHERE way = 'added';

-- ok | member (already in) | blocked | left | full | too_many | not_allowed. The client shows every refusal as
-- "{name} can't be added", so a block is never told apart from any other reason on screen.
CREATE OR REPLACE FUNCTION public.circle_add_person(p_conversation uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_dms   integer;
  v_adds  integer;
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF p_profile IS NULL OR p_profile = v_uid THEN
    RETURN 'not_allowed';
  END IF;
  IF public._circle_is_member(p_conversation, p_profile) THEN
    RETURN 'member';
  END IF;
  -- Someone the host could message directly today; can_message_profile lets the admin through, so the admin is
  -- refused here (P1800), as are agents and restricted accounts (_circle_barred, P1763).
  IF NOT public.can_message_profile(p_profile)
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile AND p.is_admin = true)
     OR public._circle_barred(p_profile) THEN
    RETURN 'not_allowed';
  END IF;
  -- Left (or once a member): back only by asking with the link (P1800, P1748 §5).
  IF EXISTS (SELECT 1 FROM public.chat_circle_members m
              WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile) THEN
    RETURN 'left';
  END IF;
  -- The host's daily limit, under the lock every 1:1 path takes for it (P1751 lock (2), before the pair locks).
  IF NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                  WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(v_uid, p_profile)
                    AND c.dm_user_b = GREATEST(v_uid, p_profile)) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
    SELECT count(*)::integer INTO v_dms FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
    SELECT count(DISTINCT m.profile_id)::integer INTO v_adds FROM public.chat_circle_members m
     WHERE m.way = 'added' AND m.added_by = v_uid AND m.joined_at > now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                        WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(v_uid, m.profile_id)
                          AND c.dm_user_b = GREATEST(v_uid, m.profile_id))
       AND m.profile_id <> p_profile;
    IF v_dms + v_adds >= 20 THEN
      RETURN 'too_many';
    END IF;
  END IF;
  PERFORM public._circle_lock_pairs(p_conversation, p_profile);
  IF public._circle_blocked_with_member(p_conversation, p_profile) THEN
    RETURN 'blocked';
  END IF;
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RETURN 'full';
  END IF;
  PERFORM public._circle_add(p_conversation, p_profile, 'added');
  UPDATE public.chat_circle_members m SET added_by = v_uid
   WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.circle_add_person(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_add_person(uuid, uuid) TO authenticated;

-- Who is in the meeting now. Members only; anyone else gets nothing.
CREATE OR REPLACE FUNCTION public.circle_members(p_conversation uuid)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.profile_id
    FROM public.chat_circle_members m
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL
     AND public._circle_is_member(p_conversation, auth.uid());
$$;
REVOKE ALL ON FUNCTION public.circle_members(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_members(uuid) TO authenticated;
