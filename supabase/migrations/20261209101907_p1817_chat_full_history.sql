-- client-safe: P1817 — no signature, return type or grant changes a client sees. _chat_joined_at, _chat_access_since and _chat_my_conversations are internal (no anon/authenticated grant); chat_my_access and search_my_messages keep their signatures, return types and grants.
-- diffed against: 20261019203000_p1512_clarity_chat.sql (chat_my_access, search_my_messages: bodies copied, one line
--   changed each, marked P1817); _chat_my_conversations is patched from its live definition (one call renamed); the new
--   _chat_access_since is a two-line wrapper over the renamed body.
-- P1817: a current member of a group or event chat reads its whole history (reverses P1512 D3 for groups and events).
-- Who is a member does not change. Unread counts, members_since, the last-message preview and the P1545 "never opened"
-- 1 still start at the join time.
--
-- Two meanings, two functions:
--   _chat_joined_at(c, u)   WHEN u joined (group: accepted_at; event: rsvped_at inside the grace window; -infinity for
--                           the host, a DM side, the mirror owner, a circle member); NULL = not a member. For COUNTING.
--   _chat_access_since(c, u) where u may start READING: -infinity for any member, NULL otherwise.
--
-- How, and why this shape (several unshipped branches re-create get_my_chats; this migration leaves it alone):
-- 1. The current _chat_access_since is RENAMED to _chat_joined_at, so whatever body is live moves unchanged (P1748's
--    circle branch included where applied). pg_depend holds nothing on it and no body is BEGIN ATOMIC, so every
--    caller resolves the name at run time and reaches the new _chat_access_since below. About 75 readers follow.
-- 2. _chat_my_conversations (which feeds get_my_chats, search_my_messages and chat_my_access) now reports the JOIN
--    time as `since`, so get_my_chats keeps counting from joining without being touched. Patched in place (one call
--    renamed, asserted to occur exactly once) because P1748 re-creates this function with a circle branch.
-- 3. chat_my_access, which every chat RLS policy and chat_shared_point_ids / list_chat_points / chat_calls_mine
--    read, reports -infinity: a member reads the whole history.
-- 4. search_my_messages searches the whole history of the caller's chats.
-- Steps 1 and 2 are guarded so a second apply (TEST had an earlier draft of this version) changes nothing twice.

DO $mig$
BEGIN
  IF to_regprocedure('public._chat_joined_at(uuid, uuid)') IS NULL THEN
    ALTER FUNCTION public._chat_access_since(uuid, uuid) RENAME TO _chat_joined_at;
  END IF;
END
$mig$;

COMMENT ON FUNCTION public._chat_joined_at(uuid, uuid) IS
  'P1817: when p_uid joined the chat (group: membership.accepted_at; event: rsvped_at inside the grace window; -infinity for the event host, a DM side, the mirror owner and a circle member); NULL for a non-member. Use it to COUNT (unread, alerts), never to bound reading: reading is _chat_access_since.';

CREATE OR REPLACE FUNCTION public._chat_access_since(p_conversation uuid, p_uid uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- P1817: a member reads the whole chat; membership itself is _chat_joined_at's, unchanged.
  SELECT CASE WHEN public._chat_joined_at(p_conversation, p_uid) IS NOT NULL THEN '-infinity'::timestamptz END;
$$;

COMMENT ON FUNCTION public._chat_access_since(uuid, uuid) IS
  'P1817: the start of what p_uid may READ in the chat: -infinity for a member, NULL for a non-member. Counting uses _chat_joined_at.';

REVOKE ALL ON FUNCTION public._chat_access_since(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._chat_joined_at(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 2. _chat_my_conversations.since becomes the join time.
DO $mig$
DECLARE
  v_def  text := pg_get_functiondef('public._chat_my_conversations(uuid)'::regprocedure);
  v_old  text := 'public._chat_access_since(cand.cid, p_uid)';
  v_new  text := 'public._chat_joined_at(cand.cid, p_uid)';
  v_hits integer;
BEGIN
  IF position(v_new IN v_def) > 0 AND position(v_old IN v_def) = 0 THEN
    RETURN; -- already applied
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'P1817: expected exactly one % in _chat_my_conversations, found %', v_old, v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$mig$;

REVOKE ALL ON FUNCTION public._chat_my_conversations(uuid) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public._chat_my_conversations(uuid) IS
  'The caller''s chats and, as `since`, when they joined each (P1817: the join time, for counting). Reading starts at chat_my_access / _chat_access_since.';

-- 3. What the RLS policies read: the caller's chats, readable from the start (P1817).
CREATE OR REPLACE FUNCTION public.chat_my_access()
RETURNS TABLE (conversation_id uuid, since timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 50
AS $$
  -- P1817: every chat listed is one the caller is a member of; a member reads its whole history.
  SELECT m.id, '-infinity'::timestamptz FROM public._chat_my_conversations((SELECT auth.uid())) m;
$$;
REVOKE ALL ON FUNCTION public.chat_my_access() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_my_access() TO authenticated;

-- 4. Search covers the whole history of the caller's chats. Body is 20261019203000_p1512_clarity_chat.sql's apart
--    from the line marked P1817.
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
     AND m.body ILIKE v_pattern ESCAPE '\'
   ORDER BY m.created_at DESC, m.id DESC
   LIMIT 30;
END;
$$;
REVOKE ALL ON FUNCTION public.search_my_messages(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_my_messages(text) TO authenticated;
