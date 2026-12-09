-- P1813 review round 1 fixes.
--
-- client-safe: every function changed here is granted to service_role only, and the chat-media edge function is
-- their only caller. No client (browser) code calls any of them. The dropped chat_media_reserve_upload was never in a
-- release: this migration ships in the same deploy as the function code that calls its replacement.
-- diffed against: 20261209102654_p1813_chat_photos.sql (chat_media_view_targets, chat_media_sweep_stale,
--                 _chat_media_has_work, and chat_media_reserve_upload, replaced by the new function
--                 chat_media_reserve_uploads).
--
-- 1. One reservation call per upload request. chat_media_reserve_upload took one photo per call, so a request of ten
--    that hit the daily limit at the sixth kept the first five reserved (counted against the limit until the sweep
--    removed them an hour later) while the caller got nothing. chat_media_reserve_uploads reserves the whole set in
--    one transaction: all or none. The single-photo function is dropped (its only caller moves to this one).
--    The daily limit also counts uploads, not only bytes: at most 500 photos per person per 24 hours, so a stream of
--    tiny reservations cannot flood the purge queue that account erasure also drains.
-- 2. Viewing a forwarded photo respects the uploader's blocks. chat_media_view_targets checked blocks against the
--    message's author only, so a person blocked by (or blocking) the uploader got a link to the uploader's photo
--    through someone else's forward. Such items are now left out, which the client shows as "Removed".
--    Likewise a forward of a report-removed message shows none of its photos, as its quoted words are already
--    scrubbed (report_removed_forwards, P1763): the forward chain is walked up to 20 hops.

CREATE OR REPLACE FUNCTION public.chat_media_reserve_uploads(p_uid uuid, p_conversation uuid, p_items jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n     integer;
  v_need  bigint;
  v_used  bigint;
  v_count bigint;
  v_ids   uuid[];
BEGIN
  PERFORM public._chat_media_assert_can_post(p_conversation, p_uid);
  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  v_n := pg_catalog.jsonb_array_length(p_items);
  IF v_n < 1 OR v_n > 10 THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_items) AS e(v)
     -- CASE, not OR: the casts must only ever see numbers (OR does not promise evaluation order)
     WHERE NOT CASE
       WHEN pg_catalog.jsonb_typeof(e.v -> 'bytes') = 'number' AND pg_catalog.jsonb_typeof(e.v -> 'thumb_bytes') = 'number'
       THEN (e.v ->> 'bytes')::numeric BETWEEN 1 AND 4194304
        AND (e.v ->> 'thumb_bytes')::numeric BETWEEN 1 AND 307200
        AND (e.v ->> 'bytes')::numeric = pg_catalog.trunc((e.v ->> 'bytes')::numeric)
        AND (e.v ->> 'thumb_bytes')::numeric = pg_catalog.trunc((e.v ->> 'thumb_bytes')::numeric)
       ELSE false
     END
  ) THEN
    RAISE EXCEPTION 'chat: photo too large' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('p1813|chat-media|' || p_uid::text, 0));
  SELECT COALESCE(sum((e.v ->> 'bytes')::bigint + (e.v ->> 'thumb_bytes')::bigint), 0) INTO v_need
    FROM pg_catalog.jsonb_array_elements(p_items) AS e(v);
  SELECT COALESCE(sum(u.bytes::bigint + u.thumb_bytes), 0), count(*) INTO v_used, v_count
    FROM public.chat_media_uploads u
   WHERE u.uploader_id = p_uid AND u.created_at > clock_timestamp() - interval '24 hours';
  IF v_used + v_need > 209715200 OR v_count + v_n > 500 THEN
    RAISE EXCEPTION 'chat: daily photo limit reached' USING ERRCODE = '54000';
  END IF;

  WITH ins AS (
    INSERT INTO public.chat_media_uploads (uploader_id, conversation_id, bytes, thumb_bytes)
    SELECT p_uid, p_conversation, (e.v ->> 'bytes')::integer, (e.v ->> 'thumb_bytes')::integer
      FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord)
     ORDER BY e.ord
    RETURNING id
  )
  SELECT pg_catalog.array_agg(ins.id) INTO v_ids FROM ins;
  RETURN v_ids;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_reserve_uploads(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_reserve_uploads(uuid, uuid, jsonb) TO service_role;

DROP FUNCTION IF EXISTS public.chat_media_reserve_upload(uuid, uuid, integer, integer);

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
  -- A forward of a removed message (at any depth) shows none of its photos.
  IF v_msg.forwarded_from_message_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain(id, depth) AS (
      SELECT v_msg.forwarded_from_message_id, 1
      UNION ALL
      SELECT m.forwarded_from_message_id, c.depth + 1
        FROM chain c JOIN public.chat_messages m ON m.id = c.id
       WHERE m.forwarded_from_message_id IS NOT NULL AND c.depth < 20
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

-- 3. The daily limit counts an abandoned upload for its full 24 hours. The sweep used to delete an uncommitted
--    ledger row after 1 hour, which also took it out of the count, so uploading without ever committing allowed about
--    200 MB an hour. The sweep now queues the objects and marks the row (swept_at); rows of any kind are deleted
--    after 48 hours. The cron also wakes for that pruning, so an idle system still drops old rows.
ALTER TABLE public.chat_media_uploads ADD COLUMN IF NOT EXISTS swept_at timestamptz;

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

  DELETE FROM public.chat_media_uploads u WHERE u.created_at < clock_timestamp() - interval '48 hours';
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
      OR EXISTS (SELECT 1 FROM public.chat_media_uploads u WHERE u.created_at < now() - interval '48 hours');
$$;
REVOKE ALL ON FUNCTION public._chat_media_has_work() FROM PUBLIC, anon, authenticated;
