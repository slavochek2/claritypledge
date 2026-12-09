-- P1813 review round 2 fixes.
--
-- client-safe: chat_media_reserve_uploads keeps its signature, return type and grant (service_role only); the
-- chat-media edge function is its only caller. The index changes are invisible to callers.
-- diffed against: 20261209120805_p1813_review_round1.sql (chat_media_reserve_uploads).
--
-- 1. chat_media_reserve_uploads returned its ids through INSERT ... RETURNING and an unordered array_agg. The caller
--    pairs ids[i] with the size of photo i to sign its upload, and PostgreSQL does not document RETURNING order, so a
--    reordering would sign each photo with another's size and every commit of that set would answer 413. The ids are
--    now drawn beside their input position and aggregated in that order.
-- 2. The sweep's partial index still held swept rows (they stay 48 hours since round 1) and the 48-hour prune had no
--    created_at index. The partial index now covers only rows still to be swept, and created_at gets its own index.
--    chat_media_uploads is small (one row per photo per day), so the plain CREATE INDEX lock is brief.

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

  -- Each id is drawn next to its input position and the array is ordered by that position, so ids[i] is always the
  -- upload of p_items[i]: the caller signs each upload URL with the size at the same index. (The CTE holds a volatile
  -- call and is read twice, so it is materialized once: the ids inserted are the ids returned.)
  WITH items AS (
    SELECT pg_catalog.gen_random_uuid() AS id, e.ord,
           (e.v ->> 'bytes')::integer AS bytes, (e.v ->> 'thumb_bytes')::integer AS thumb_bytes
      FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord)
  ), ins AS (
    INSERT INTO public.chat_media_uploads (id, uploader_id, conversation_id, bytes, thumb_bytes)
    SELECT i.id, p_uid, p_conversation, i.bytes, i.thumb_bytes FROM items i
    RETURNING id
  )
  SELECT pg_catalog.array_agg(i.id ORDER BY i.ord) INTO v_ids
    FROM items i JOIN ins ON ins.id = i.id;
  IF pg_catalog.cardinality(v_ids) IS DISTINCT FROM v_n THEN
    RAISE EXCEPTION 'chat: reservation failed' USING ERRCODE = 'XX000';
  END IF;
  RETURN v_ids;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_reserve_uploads(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_reserve_uploads(uuid, uuid, jsonb) TO service_role;

DROP INDEX IF EXISTS public.chat_media_uploads_stale;
CREATE INDEX IF NOT EXISTS chat_media_uploads_unswept ON public.chat_media_uploads (created_at)
  WHERE committed_at IS NULL AND swept_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_media_uploads_created ON public.chat_media_uploads (created_at);
