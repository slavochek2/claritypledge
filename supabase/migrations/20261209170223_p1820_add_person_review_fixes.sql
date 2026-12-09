-- P1820 /finish round 1 fixes to circle_add_person (20261209161925_p1820_meeting_add_person.sql):
--   1. A restricted or agent host cannot add anyone (the P1748 invite path already refuses them, P1763).
--   2. A block between the person and another member answers 'not_allowed', never 'blocked': a block with the host
--      is already refused that way by can_message_profile, so 'blocked' could only reveal a block between two other
--      people to a host calling this directly (the same rule as the invite path's M1).
--   3. The "is there a direct chat already?" read happens after the host's daily-limit lock, as in start_dm.
-- And circle_never_added(): the admin, whom the New message search lists for everyone, so Add people can leave the
-- admin out of its suggestions instead of offering a choice that is always refused. The admin is already shown to
-- everyone as "Clarity Pledge" by that search, so this reveals nothing new. Restricted accounts are not listed
-- here: naming them would tell any host who is restricted.
--
-- diffed against: 20261209161925_p1820_meeting_add_person.sql
-- client-safe: replaces one function with the same signature and results (minus 'blocked'), adds one.
-- Rollback: re-run circle_add_person from 20261209161925_p1820_meeting_add_person.sql;
--           DROP FUNCTION public.circle_never_added();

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
  -- A restricted or agent host adds nobody (P1763; the invite path refuses them too).
  IF public._circle_barred(v_uid) THEN
    RETURN 'not_allowed';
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
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                  WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(v_uid, p_profile)
                    AND c.dm_user_b = GREATEST(v_uid, p_profile)) THEN
    SELECT count(*)::integer INTO v_dms FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
    SELECT count(DISTINCT m.profile_id)::integer INTO v_adds FROM public.chat_circle_members m
     WHERE m.way = 'added' AND m.added_by = v_uid AND m.joined_at > now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                        WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(v_uid, m.profile_id)
                          AND c.dm_user_b = GREATEST(v_uid, m.profile_id));
    IF v_dms + v_adds >= 20 THEN
      RETURN 'too_many';
    END IF;
  END IF;
  PERFORM public._circle_lock_pairs(p_conversation, p_profile);
  -- A block with another member: the same answer as every other refusal (see 2. above).
  IF public._circle_blocked_with_member(p_conversation, p_profile) THEN
    RETURN 'not_allowed';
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

-- People Add people never offers: the admin (see the header).
CREATE OR REPLACE FUNCTION public.circle_never_added()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id FROM public.profiles p WHERE p.is_admin = true AND (SELECT auth.uid()) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.circle_never_added() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_never_added() TO authenticated;
