-- P1800: New group from Chats. The group chat P1748 builds (kind 'circle') gets a second way to be made (pick people,
-- name it, Create), and what a group needs once it exists: rename, add people (several at once, in the chosen order),
-- remove a person, and system lines ("X added Y", "X left", ...) that read as text in the Inbox.
--
-- What this migration does:
--   1. _circle_cap() reads the call limit (_chat_call_limits().people_per_call, 30 since P1827) instead of a hard-coded 8;
--      _circle_host prefers the member whose row is still way = 'host' (the creator, until they leave: a rejoin
--      rewrites way to 'link'/'email'), then joined_at, so a creator who left and came back is not host again.
--   2. chat_messages.system_kind gains 'circle_event'. The body is JSON text {"e","actor","target","title"}; the names
--      are resolved when read (circle_event_text), so erasing an account removes the name. Such a line is never
--      forwarded or sent to Clarify (trigger), edited or deleted by hand (edit/delete), sent to the Mirror as context
--      (_mirror_begin_job, ask path), or found by search.
--   3. _circle_add_checked: circle_add_person's checks, in their order, for one person, with an optional @handle
--      (can_message_by_handle, the P1751 handle-bound check) and the position in the chosen order (joined_at offset).
--      circle_add_person becomes a thin wrapper. Every add writes an "added" line.
--   4. circle_create_group, circle_add_people, circle_rename, circle_remove; circle_leave writes a "left" line;
--      circle_create refuses a title over 60 characters (22001), as Rename does.
--   5. get_my_chats shows a circle_event line as its text. This copy also restores the P1748 title of an unnamed
--      group (_chat_circle_title): 20261209102654_p1813_chat_photos.sql copied get_my_chats from the P1774 file and
--      dropped that line, so an unnamed group came back with a NULL title.
--
-- diffed against: each redefined function's latest definition below, changed only where marked P1800:
--   _circle_cap, _circle_host, circle_create, circle_leave: 20261208135956_p1748_meeting_chats.sql
--   circle_add_person: 20261209170223_p1820_add_person_review_fixes.sql
--   _mirror_begin_job: 20261208135956_p1748_meeting_chats.sql
--   get_my_chats, edit_chat_message: 20261209102654_p1813_chat_photos.sql (get_my_chats also 20261208135956 for the title)
--   delete_chat_message: 20261201194028_p1725_listening_game_hardening.sql
--   _lg_block_forward_system_line: 20261201200936_p1725_listening_game_guard_sync.sql
--   search_my_messages: 20261209101907_p1817_chat_full_history.sql
--   chat_messages_system_kind_check: 20261201181407_p1725_listening_game.sql
--
-- client-safe: every new function is new (no deployed client calls them); the redefined functions keep their
-- signatures and return shapes; the CHECK only gains a value; get_my_chats returns the same columns.
-- Rollback: re-apply each redefined function from the file above; DROP FUNCTION public.circle_create_group(text, jsonb),
--   public.circle_add_people(uuid, jsonb), public.circle_rename(uuid, text), public.circle_remove(uuid, uuid),
--   public.circle_event_text(text), public._circle_event_name(text), public._circle_event(uuid, uuid, text, uuid, text),
--   public._circle_add_checked(uuid, uuid, uuid, text, integer), public._circle_people_check(jsonb);
--   delete the 'circle_event' rows, then restore the CHECK without it.

-- ============================================================================
-- 1. The cap follows the call; the host is the earliest-joined current member
-- ============================================================================
CREATE OR REPLACE FUNCTION public._circle_cap()
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (SELECT l.people_per_call FROM public._chat_call_limits() l)
$$;
REVOKE ALL ON FUNCTION public._circle_cap() FROM PUBLIC, anon, authenticated;

-- The host: the member who joined earliest among the current members; people added in one Create are offset by
-- their chosen order (_circle_add_checked). NULL when nobody is left. P1800: the member whose row is still
-- way = 'host' (the creator) comes first while they stay; a rejoin rewrites way to 'link' or 'email' (_circle_add),
-- so a creator who left and came back does not take the rights back.
CREATE OR REPLACE FUNCTION public._circle_host(p_conversation uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.profile_id
    FROM public.chat_circle_members m
    JOIN public.chat_conversations c ON c.id = m.conversation_id
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND c.closed_at IS NULL
   ORDER BY (m.way IS DISTINCT FROM 'host'), m.joined_at, m.profile_id
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._circle_host(uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. System lines
-- ============================================================================
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_system_kind_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_system_kind_check
  CHECK (system_kind IS NULL OR system_kind IN ('round_thread', 'outside_rounds', 'call', 'call_unread', 'listening_round', 'circle_event'));

-- Writes one line into a group: author = actor, the event as JSON text. Internal.
CREATE OR REPLACE FUNCTION public._circle_event(p_conversation uuid, p_actor uuid, p_event text, p_target uuid, p_title text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_at timestamptz := clock_timestamp();
BEGIN
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
  VALUES (p_conversation, p_actor,
          jsonb_build_object('e', p_event, 'actor', p_actor, 'target', p_target, 'title', p_title)::text,
          'message', 'circle_event', v_at);
  UPDATE public.chat_conversations c SET last_message_at = v_at WHERE c.id = p_conversation;
END;
$$;
REVOKE ALL ON FUNCTION public._circle_event(uuid, uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;

-- A person's current name for a line; an erased or missing profile reads 'Someone'.
CREATE OR REPLACE FUNCTION public._circle_event_name(p_id text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_id   uuid;
  v_name text;
BEGIN
  BEGIN
    v_id := p_id::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN 'Someone';
  END;
  SELECT NULLIF(btrim(p.name), '') INTO v_name FROM public.profiles p WHERE p.id = v_id;
  RETURN COALESCE(v_name, 'Someone');
END;
$$;
REVOKE ALL ON FUNCTION public._circle_event_name(text) FROM PUBLIC, anon, authenticated;

-- The text of a circle_event body ("Ada added Grace"), names resolved now. NULL for a body that is not one.
-- Profile names are public to every signed-in person already (profiles: select public), so naming an id reveals nothing new.
CREATE OR REPLACE FUNCTION public.circle_event_text(p_body text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  j   jsonb;
  v_a text;
BEGIN
  IF p_body IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    j := p_body::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  IF jsonb_typeof(j) IS DISTINCT FROM 'object' THEN
    RETURN NULL;
  END IF;
  v_a := public._circle_event_name(j ->> 'actor');
  RETURN CASE j ->> 'e'
    WHEN 'added'   THEN v_a || ' added ' || public._circle_event_name(j ->> 'target')
    WHEN 'left'    THEN v_a || ' left'
    WHEN 'removed' THEN v_a || ' removed ' || public._circle_event_name(j ->> 'target')
    WHEN 'renamed' THEN v_a || ' renamed the group to ' || COALESCE(j ->> 'title', '')
    WHEN 'unnamed' THEN v_a || ' removed the group name'
  END;
END;
$$;
REVOKE ALL ON FUNCTION public.circle_event_text(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_event_text(text) TO authenticated;

-- A group line is never forwarded or sent to Clarify (P1725 blocked forwarding of call lines the same way; Clarify
-- inserts a 'clarify' row that points at its source, so the same trigger sees it). Call lines keep their old rule.
CREATE OR REPLACE FUNCTION public._lg_block_forward_system_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_src_kind text;
BEGIN
  IF NEW.kind IN ('forward', 'clarify') AND NEW.forwarded_from_message_id IS NOT NULL THEN
    SELECT m.system_kind INTO v_src_kind
      FROM public.chat_messages m
     WHERE m.id = NEW.forwarded_from_message_id;
    IF NEW.kind = 'forward' AND v_src_kind IN ('call', 'call_unread', 'listening_round') THEN
      RAISE EXCEPTION 'chat: a call line cannot be forwarded' USING ERRCODE = '22023';
    END IF;
    IF v_src_kind = 'circle_event' THEN -- P1800
      RAISE EXCEPTION 'chat: a group line cannot be forwarded' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._lg_block_forward_system_line() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_block_forward_listening_round ON public.chat_messages;
CREATE TRIGGER trg_p1725_block_forward_listening_round
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW
  WHEN (NEW.kind IN ('forward', 'clarify') AND NEW.forwarded_from_message_id IS NOT NULL)
  EXECUTE FUNCTION public._lg_block_forward_system_line();

-- edit_chat_message: 20261209102654_p1813_chat_photos.sql, apart from the list marked P1800.
CREATE OR REPLACE FUNCTION public.edit_chat_message(p_message uuid, p_body text)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_msg  public.chat_messages;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = p_message AND m.author_id = v_uid AND m.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round', 'circle_event') THEN -- P1800: circle_event
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_assert_can_post(v_msg.conversation_id, v_uid);
  IF v_msg.created_at < public._chat_access_since(v_msg.conversation_id, v_uid) THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;

  v_body := NULLIF(btrim(COALESCE(p_body, '')), '');
  IF v_body IS NULL AND v_msg.attachment_id IS NULL AND v_msg.forward_snapshot IS NULL
     AND v_msg.media IS NULL THEN -- P1813
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_messages m SET body = v_body, edited_at = now()
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_chat_message(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_chat_message(uuid, text) TO authenticated;

-- delete_chat_message: 20261201194028_p1725_listening_game_hardening.sql, apart from the list marked P1800.
CREATE OR REPLACE FUNCTION public.delete_chat_message(p_message uuid)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.chat_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = p_message AND m.author_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round', 'circle_event') THEN -- P1800: circle_event
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  IF v_msg.deleted_at IS NOT NULL THEN
    RETURN v_msg;
  END IF;
  UPDATE public.chat_messages m
     SET body = NULL, deleted_at = now(),
         attachment_kind = NULL, attachment_id = NULL,
         forward_snapshot = NULL, forward_author_id = NULL
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_chat_message(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_chat_message(uuid) TO authenticated;

-- search_my_messages: 20261209101907_p1817_chat_full_history.sql, apart from the line marked P1800 (a group line's body is JSON).
CREATE OR REPLACE FUNCTION public.search_my_messages(p_query text)
RETURNS TABLE (
  message_id      uuid,
  conversation_id uuid,
  author_id       uuid,
  author_name     text,
  body            text,
  created_at      timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid     uuid := auth.uid();
  v_q       text := btrim(COALESCE(p_query, ''));
  v_pattern text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_q) < 2 THEN
    RETURN;
  END IF;
  v_pattern := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  SELECT m.id, m.conversation_id, m.author_id, ap.name, m.body, m.created_at
    FROM public._chat_my_conversations(v_uid) mine
    JOIN public.chat_messages m ON m.conversation_id = mine.id -- P1817: a member searches the whole history
    LEFT JOIN public.profiles ap ON ap.id = m.author_id
   WHERE m.deleted_at IS NULL
     AND m.system_kind IS DISTINCT FROM 'circle_event' -- P1800: a group line is JSON, not words
     AND m.body ILIKE v_pattern ESCAPE '\'
   ORDER BY m.created_at DESC, m.id DESC
   LIMIT 30;
END;
$$;
REVOKE ALL ON FUNCTION public.search_my_messages(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_my_messages(text) TO authenticated;

-- ============================================================================
-- 3. One person added, with every check (internal)
-- ============================================================================
-- circle_add_person's checks, in their order, for ONE person. The caller has locked the chat row, is the host (or the
-- creator of a chat that is not yet visible to anyone) and passes auth.uid() as p_adder. p_handle is the @handle the
-- adder chose the person by, or NULL: a person the adder could not message by id is still addable when that exact
-- handle names them today (can_message_by_handle, the P1751 handle-bound check), so a handle that changed meanwhile
-- fails closed. p_seq is the place in the chosen order: joined_at = now() + p_seq ms, so the host-by-earliest rule
-- keeps the order within one transaction.
-- 'ok' | 'not_allowed' | 'member' | 'left' | 'too_many' | 'full'. A block is 'not_allowed' like every other refusal.
CREATE OR REPLACE FUNCTION public._circle_add_checked(
  p_conversation uuid, p_adder uuid, p_profile uuid, p_handle text, p_seq integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_dms   integer;
  v_adds  integer;
BEGIN
  -- A restricted or agent adder adds nobody (P1763; the invite path refuses them too).
  IF public._circle_barred(p_adder) THEN
    RETURN 'not_allowed';
  END IF;
  IF p_profile IS NULL OR p_profile = p_adder THEN
    RETURN 'not_allowed';
  END IF;
  IF public._circle_is_member(p_conversation, p_profile) THEN
    RETURN 'member';
  END IF;
  -- Someone the adder could message directly today: by id (can_message_profile), or by the exact handle they chose
  -- (can_message_by_handle). can_message_profile lets the admin through, so the admin is refused here, as are agents
  -- and restricted accounts (_circle_barred, P1763).
  IF NOT (public.can_message_profile(p_profile)
          OR (p_handle IS NOT NULL AND public.can_message_by_handle(p_handle, p_profile)))
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_profile AND p.is_admin = true)
     OR public._circle_barred(p_profile) THEN
    RETURN 'not_allowed';
  END IF;
  -- Left or removed (or once a member): back only by asking with the link (P1800, P1748 §5).
  IF EXISTS (SELECT 1 FROM public.chat_circle_members m
              WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile) THEN
    RETURN 'left';
  END IF;
  -- The adder's daily limit, under the lock every 1:1 path takes for it (P1751 lock (2), before the pair locks).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || p_adder::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                  WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(p_adder, p_profile)
                    AND c.dm_user_b = GREATEST(p_adder, p_profile)) THEN
    SELECT count(*)::integer INTO v_dms FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.created_by = p_adder AND c.created_at > now() - interval '24 hours';
    SELECT count(DISTINCT m.profile_id)::integer INTO v_adds FROM public.chat_circle_members m
     WHERE m.way = 'added' AND m.added_by = p_adder AND m.joined_at > now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.chat_conversations c
                        WHERE c.kind = 'dm' AND c.dm_user_a = LEAST(p_adder, m.profile_id)
                          AND c.dm_user_b = GREATEST(p_adder, m.profile_id));
    IF v_dms + v_adds >= 20 THEN
      RETURN 'too_many';
    END IF;
  END IF;
  PERFORM public._circle_lock_pairs(p_conversation, p_profile);
  -- A block with another member (or with a person added a moment ago in the same Create: they are members by now,
  -- so the first chosen wins): the same answer as every other refusal.
  IF public._circle_blocked_with_member(p_conversation, p_profile) THEN
    RETURN 'not_allowed';
  END IF;
  IF public._circle_count(p_conversation) >= public._circle_cap() THEN
    RETURN 'full';
  END IF;
  PERFORM public._circle_add(p_conversation, p_profile, 'added');
  UPDATE public.chat_circle_members m
     SET added_by = p_adder, joined_at = now() + COALESCE(p_seq, 0) * interval '1 millisecond'
   WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile;
  PERFORM public._circle_event(p_conversation, p_adder, 'added', p_profile, NULL);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public._circle_add_checked(uuid, uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;

-- The shape of a list of people to add: an array of {"id": uuid, "handle": text|null}, 1 to cap - 1 entries, no id twice.
CREATE OR REPLACE FUNCTION public._circle_people_check(p_people jsonb)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  e    jsonb;
  v_id uuid;
  v_seen uuid[] := '{}';
BEGIN
  IF p_people IS NULL OR jsonb_typeof(p_people) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_people) < 1 OR jsonb_array_length(p_people) > public._circle_cap() - 1 THEN
    RAISE EXCEPTION 'chat: choose between 1 and % people', public._circle_cap() - 1 USING ERRCODE = '22023';
  END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p_people) x LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'chat: each person needs an id' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_id := (e ->> 'id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_id := NULL;
    END;
    IF v_id IS NULL OR v_id = ANY (v_seen) THEN
      RAISE EXCEPTION 'chat: each person needs an id, once' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._circle_people_check(jsonb) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. What people call (authenticated)
-- ============================================================================
-- circle_add_person (20261209170223_p1820_add_person_review_fixes.sql): the host check and the chat lock stay here;
-- the checks moved to _circle_add_checked unchanged. Same signature and results.
CREATE OR REPLACE FUNCTION public.circle_add_person(p_conversation uuid, p_profile uuid)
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
  RETURN public._circle_add_checked(p_conversation, v_uid, p_profile, NULL, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.circle_add_person(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_add_person(uuid, uuid) TO authenticated;

-- circle_create (20261208135956_p1748_meeting_chats.sql): plus the 60-character title limit (22001).
CREATE OR REPLACE FUNCTION public.circle_create(p_title text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_id    uuid;
  v_code  text := public._circle_new_code();
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RAISE EXCEPTION 'chat: cannot start a meeting' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) > 60 THEN -- P1800
    RAISE EXCEPTION 'chat: name too long' USING ERRCODE = '22001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_circle_create:' || v_uid::text, 0));
  IF (SELECT count(*) FROM public.chat_conversations c
       WHERE c.kind = 'circle' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'chat: too many new meetings today' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.chat_conversations (kind, created_by, title)
  VALUES ('circle', v_uid, v_title)
  RETURNING id INTO v_id;
  INSERT INTO public.chat_circle_members (conversation_id, profile_id, way) VALUES (v_id, v_uid, 'host');
  INSERT INTO public.chat_circle_links (conversation_id, code) VALUES (v_id, v_code);
  RETURN jsonb_build_object('conversation_id', v_id, 'code', v_code);
END;
$$;
REVOKE ALL ON FUNCTION public.circle_create(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_create(text) TO authenticated;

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
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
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
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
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

-- circle_leave (20261208135956_p1748_meeting_chats.sql): plus a "left" line, unless the last one out is closing the chat.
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
  ELSE
    PERFORM public._circle_event(p_conversation, v_uid, 'left', NULL, NULL); -- P1800
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.circle_leave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_leave(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.circle_create_group(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_add_people(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_rename(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.circle_remove(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_create_group(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_add_people(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_rename(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.circle_remove(uuid, uuid) TO authenticated;

-- ============================================================================
-- 5. The Inbox
-- ============================================================================
-- get_my_chats: 20261209102654_p1813_chat_photos.sql, plus the two lines marked P1800 (the unnamed group's title, which
-- that file dropped from 20261208135956_p1748_meeting_chats.sql, and a group line's text).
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
    CASE WHEN c.kind = 'circle' THEN public._chat_circle_title(c.id, v_uid) ELSE c.title END, -- P1800: P1748's title, dropped by P1813's copy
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
         WHEN lm.media IS NOT NULL AND lm.body IS NULL -- P1813
           THEN CASE WHEN jsonb_array_length(lm.media) = 1 THEN 'Photo' ELSE jsonb_array_length(lm.media)::text || ' photos' END -- P1813
         WHEN lm.system_kind = 'circle_event' THEN COALESCE(public.circle_event_text(lm.body), '') -- P1800: "Ada added Grace"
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
           m.audio_duration_ms, m.system_kind, m.is_transcription,
           m.media -- P1813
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

REVOKE ALL ON FUNCTION public.get_my_chats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_chats() TO authenticated;

-- ============================================================================
-- 6. The Mirror never reads a group line (ask path)
-- ============================================================================
-- _mirror_begin_job: 20261208135956_p1748_meeting_chats.sql, apart from the one line marked P1800.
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
             AND x.system_kind IS DISTINCT FROM 'circle_event' -- P1800: a group line is never context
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
