-- P1813 review round 4 fixes (automated security review of round 1).
--
-- client-safe: chat_media_sweep_stale, _chat_media_has_work and chat_media_view_targets keep their signatures, return
-- types and grants; the chat-media edge function and the sweep's cron job are their only callers.
-- diffed against: 20261209120805_p1813_review_round1.sql (all three functions).
--
-- 1. The 48-hour prune deleted every old ledger row, including one never swept: if the sweep fell behind (it takes
--    at most 500 a run), the row went before its paths were queued for purge, and an object written for it outside
--    pending/ (which the bucket's lifecycle rule does not cover) was never deleted. The prune now takes only rows
--    already committed or swept; _chat_media_has_work asks the same question.
-- 2. The view check walked the forward chain 20 hops at most, while removal (P1763) walks it to the end, so a removed
--    message forwarded 21 times still showed its photos. The walk now has no depth limit, like the removal's.

CREATE OR REPLACE FUNCTION public.chat_media_sweep_stale(p_limit integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  n integer;
BEGIN
  WITH gone AS (
    UPDATE public.chat_media_uploads u
       SET swept_at = clock_timestamp()
     WHERE u.id IN (SELECT s.id FROM public.chat_media_uploads s
                     WHERE s.committed_at IS NULL AND s.swept_at IS NULL
                       AND s.created_at < clock_timestamp() - interval '1 hour'
                     ORDER BY s.created_at
                     LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500)
                     FOR UPDATE SKIP LOCKED)
    RETURNING u.id, u.conversation_id, u.uploader_id
  ), paths AS (
    SELECT 'pending/' || pg_catalog.lower(g.conversation_id::text) || '/' || pg_catalog.lower(g.uploader_id::text)
           || '/' || pg_catalog.lower(g.id::text) || x.suffix AS path
      FROM gone g CROSS JOIN (VALUES ('.jpg'), ('_t.jpg')) AS x(suffix)
    UNION ALL
    SELECT 'm/' || pg_catalog.lower(g.id::text) || x.suffix
      FROM gone g CROSS JOIN (VALUES ('.jpg'), ('_t.jpg')) AS x(suffix)
  ), queued AS (
    INSERT INTO public.chat_media_purge (path) SELECT p.path FROM paths p ON CONFLICT (path) DO NOTHING RETURNING 1
  )
  SELECT count(*) INTO n FROM gone;

  -- Only a row already dealt with goes: committed (its objects belong to a message) or swept (its paths are queued).
  -- A stale row the batch above did not reach stays until a later run sweeps it.
  DELETE FROM public.chat_media_uploads u
   WHERE u.created_at < clock_timestamp() - interval '48 hours'
     AND (u.committed_at IS NOT NULL OR u.swept_at IS NOT NULL);
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_sweep_stale(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_sweep_stale(integer) TO service_role;

CREATE OR REPLACE FUNCTION public._chat_media_has_work()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_media_purge p WHERE p.next_attempt_at <= now())
      OR EXISTS (SELECT 1 FROM public.chat_media_uploads u
                  WHERE u.committed_at IS NULL AND u.swept_at IS NULL AND u.created_at < now() - interval '1 hour')
      OR EXISTS (SELECT 1 FROM public.chat_media_uploads u WHERE u.created_at < now() - interval '48 hours'
                    AND (u.committed_at IS NOT NULL OR u.swept_at IS NOT NULL));
$$;
REVOKE ALL ON FUNCTION public._chat_media_has_work() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_media_view_targets(p_uid uuid, p_message uuid)
RETURNS TABLE (media_id uuid, path text, thumb_path text, "position" integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_msg   public.chat_messages;
  v_since timestamptz;
BEGIN
  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = p_message;
  IF NOT FOUND OR p_uid IS NULL THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  v_since := public._chat_access_since(v_msg.conversation_id, p_uid);
  IF v_since IS NULL OR v_msg.created_at < v_since THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.author_id IS NOT NULL AND v_msg.author_id <> p_uid AND public._chat_blocked_either(p_uid, v_msg.author_id) THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.deleted_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = p_message) THEN
    RETURN;
  END IF;
  -- A forward of a removed message (at any depth) shows none of its photos. The walk has no depth limit, as the
  -- removal's own walk (_report_redraw_forward) has none: UNION ends it, and each hop is a primary-key read.
  IF v_msg.forwarded_from_message_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain(id) AS (
      SELECT v_msg.forwarded_from_message_id
      UNION
      SELECT m.forwarded_from_message_id
        FROM chain c JOIN public.chat_messages m ON m.id = c.id
       WHERE m.forwarded_from_message_id IS NOT NULL
    )
    SELECT 1 FROM chain c JOIN public.report_removals r ON r.kind = 'chat_message' AND r.item_id = c.id
  ) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT cm.id, cm.path, cm.thumb_path, l.position::integer
      FROM public.chat_message_media l
      JOIN public.chat_media cm ON cm.id = l.media_id
     WHERE l.message_id = p_message
       -- a forward carries someone else's photos: the uploader's blocks apply to them too
       AND (cm.uploader_id = p_uid OR NOT public._chat_blocked_either(p_uid, cm.uploader_id))
     ORDER BY l.position;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_view_targets(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_view_targets(uuid, uuid) TO service_role;
