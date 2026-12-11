-- P1800 /finish round 1 fixes to 20261211100048_p1800_new_groups.sql:
--   1. _circle_lock_batch: every lock a batch takes (the adder's daily-limit lock, then every newcomer pair in sorted
--      order) is taken in one pass before any person is checked, so two batch adds cannot deadlock (Opus M1).
--      circle_create_group and circle_add_people call it.
--   2. circle_rename and circle_remove refuse a restricted or agent host (P1763), as the add paths do.
--   3. circle_group_free_places(): the cap minus the creator, so New group's picker follows the call limit.
--
-- diffed against: 20261211100048_p1800_new_groups.sql (each function changed only where marked review r1)
-- client-safe: same signatures and results; one new function, one new internal helper.
-- Rollback: re-run the four functions from 20261211100048_p1800_new_groups.sql;
--           DROP FUNCTION public._circle_lock_batch(uuid, uuid, jsonb); DROP FUNCTION public.circle_group_free_places();

-- Every lock a batch will take, in one sorted pass, before any person is checked (review r1, Opus M1): the adder's
-- daily-limit lock (P1751 lock 2), then every pair between a newcomer and a current member or another newcomer in
-- ascending key order. Taken per person instead, two hosts adding [P1, P2] and [P2, P1] to groups that share a member
-- could each hold one pair and wait on the other. _circle_add_checked takes the same locks again; re-taking an
-- advisory lock a transaction already holds never waits.
CREATE OR REPLACE FUNCTION public._circle_lock_batch(p_conversation uuid, p_adder uuid, p_people jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || p_adder::text, 0));
  FOR v_key IN
    WITH n AS (SELECT DISTINCT (e ->> 'id')::uuid AS id FROM jsonb_array_elements(p_people) e),
         o AS (SELECT m.profile_id AS id FROM public.chat_circle_members m
                WHERE m.conversation_id = p_conversation AND m.left_at IS NULL
               UNION SELECT id FROM n)
    SELECT DISTINCT 'chat_pair:' || LEAST(n.id, o.id)::text || ':' || GREATEST(n.id, o.id)::text
      FROM n JOIN o ON o.id <> n.id
     ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._circle_lock_batch(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- New group: the chat, its creator as host and its link (as circle_create), then each chosen person through the
-- same checks as Add people, in the chosen order. p_people is an ordered array of {"id": uuid, "handle": text|null}.
-- Returns {"conversation_id": uuid|null, "refused": [{"id", "reason"}]}; reasons are the _circle_add_checked answers
-- ('not_allowed' covers a block, an agent, the admin and a restricted account alike). When nobody can be added
-- nothing is created (conversation_id null). Same 20-a-day creation limit and lock as circle_create.
CREATE OR REPLACE FUNCTION public.circle_create_group(p_title text, p_people jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_title   text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_id      uuid;
  v_ok      integer := 0;
  v_refused jsonb := '[]'::jsonb;
  v_res     text;
  r         record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF public._circle_barred(v_uid) THEN
    RAISE EXCEPTION 'chat: cannot start a group' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) > 60 THEN
    RAISE EXCEPTION 'chat: name too long' USING ERRCODE = '22001';
  END IF;
  PERFORM public._circle_people_check(p_people);
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_create:' || v_uid::text, 0));
  IF (SELECT count(*) FROM public.chat_conversations c
       WHERE c.kind = 'circle' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'chat: too many new meetings today' USING ERRCODE = '54000';
  END IF;

  -- A subtransaction: when nobody is added, the raise below rolls the chat row and everything under it back.
  BEGIN
    INSERT INTO public.chat_conversations (kind, created_by, title)
    VALUES ('circle', v_uid, v_title)
    RETURNING id INTO v_id;
    INSERT INTO public.chat_circle_members (conversation_id, profile_id, way) VALUES (v_id, v_uid, 'host');
    INSERT INTO public.chat_circle_links (conversation_id, code) VALUES (v_id, public._circle_new_code());
    PERFORM public._circle_lock_batch(v_id, v_uid, p_people);
    FOR r IN SELECT t.ord::integer AS ord, (t.e ->> 'id')::uuid AS pid, NULLIF(btrim(t.e ->> 'handle'), '') AS handle
               FROM jsonb_array_elements(p_people) WITH ORDINALITY AS t(e, ord) ORDER BY t.ord LOOP
      v_res := public._circle_add_checked(v_id, v_uid, r.pid, r.handle, r.ord);
      IF v_res = 'ok' THEN
        v_ok := v_ok + 1;
      ELSE
        v_refused := v_refused || jsonb_build_array(jsonb_build_object('id', r.pid, 'reason', v_res));
      END IF;
    END LOOP;
    IF v_ok = 0 THEN
      RAISE EXCEPTION 'p1800: nobody could be added' USING ERRCODE = 'P1800';
    END IF;
  EXCEPTION WHEN SQLSTATE 'P1800' THEN
    v_id := NULL;
  END;
  RETURN jsonb_build_object('conversation_id', v_id, 'refused', v_refused);
END;
$$;

-- Add people (host): the same checks per person, in the chosen order. Returns {"refused": [{"id", "reason"}]}.
CREATE OR REPLACE FUNCTION public.circle_add_people(p_conversation uuid, p_people jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_refused jsonb := '[]'::jsonb;
  v_res     text;
  r         record;
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  PERFORM public._circle_people_check(p_people);
  PERFORM public._circle_lock_batch(p_conversation, v_uid, p_people);
  FOR r IN SELECT t.ord::integer AS ord, (t.e ->> 'id')::uuid AS pid, NULLIF(btrim(t.e ->> 'handle'), '') AS handle
             FROM jsonb_array_elements(p_people) WITH ORDINALITY AS t(e, ord) ORDER BY t.ord LOOP
    v_res := public._circle_add_checked(p_conversation, v_uid, r.pid, r.handle, r.ord);
    IF v_res <> 'ok' THEN
      v_refused := v_refused || jsonb_build_array(jsonb_build_object('id', r.pid, 'reason', v_res));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('refused', v_refused);
END;
$$;

-- Rename (host): up to 60 characters (22001); empty clears the name (the members' names show again). Nothing happens,
-- and no line is written, when the name is unchanged.
CREATE OR REPLACE FUNCTION public.circle_rename(p_conversation uuid, p_title text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_old   text;
BEGIN
  SELECT c.title INTO v_old FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  -- A restricted or agent host changes nothing (review r1: the add paths already refuse them, P1763).
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid OR public._circle_barred(v_uid) THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) > 60 THEN
    RAISE EXCEPTION 'chat: name too long' USING ERRCODE = '22001';
  END IF;
  IF v_title IS NOT DISTINCT FROM v_old THEN
    RETURN;
  END IF;
  UPDATE public.chat_conversations c SET title = v_title WHERE c.id = p_conversation;
  PERFORM public._circle_event(p_conversation, v_uid, CASE WHEN v_title IS NULL THEN 'unnamed' ELSE 'renamed' END, NULL, v_title);
END;
$$;

-- Remove (host): the same cleanup as leaving (rounds end, listening yes cleared, left_at set). The call-pass check
-- (chat_call_check_join -> _chat_assert_can_post -> _chat_access_since) no longer finds them a member, so a new pass
-- is refused and chat_call_sweep_call removes them from a running room. Returns 'ok' | 'self' | 'not_member'.
CREATE OR REPLACE FUNCTION public.circle_remove(p_conversation uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid OR public._circle_barred(v_uid) THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF p_profile IS NULL OR p_profile = v_uid THEN
    RETURN 'self';
  END IF;
  IF NOT public._circle_is_member(p_conversation, p_profile) THEN
    RETURN 'not_member';
  END IF;
  PERFORM public._lg_end_user_rounds_in_conv(p_conversation, p_profile, 'left');
  UPDATE public.chat_listening_optins
     SET opted_in = false, updated_at = now()
   WHERE conversation_id = p_conversation AND user_id = p_profile AND opted_in;
  UPDATE public.chat_circle_members m SET left_at = now()
   WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile;
  PERFORM public._circle_event(p_conversation, v_uid, 'removed', p_profile, NULL);
  RETURN 'ok';
END;
$$;

-- How many people New group may choose before the chat exists: the cap minus the creator (Founder Decision 2).
CREATE OR REPLACE FUNCTION public.circle_group_free_places()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN (SELECT auth.uid()) IS NULL THEN 0 ELSE public._circle_cap() - 1 END;
$$;
REVOKE ALL ON FUNCTION public.circle_group_free_places() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_group_free_places() TO authenticated;
