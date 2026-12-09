-- P1813: photos in chat (photo phase; video is not built).
--
-- client-safe: chat_messages gains ONE nullable column, `media` (path-free display data). get_my_chats and
-- edit_chat_message keep their signatures, return types and grants; only their bodies change (marked lines).
-- diffed against: 20261203151526_p1774_last_message_skips_removed_rounds.sql (get_my_chats),
--                 20261201194028_p1725_listening_game_hardening.sql (edit_chat_message),
--                 20261027120100_p1576_chat_voice_notes.sql / 20261027120600_p1576_mirror_voice_and_waveform.sql
--                 (chat_messages_has_content, chat_messages_deleted_is_empty).
--
-- Shape (spec Solution 2, after the 2026-12-09 spec review):
--   chat_messages.media      [{id, w, h}] in display order, or NULL. Readable by clients (table-level SELECT and
--                            Realtime push whole rows), so it NEVER holds a storage path.
--   chat_media               one stored photo: permanent path + thumbnail path. Server-only.
--   chat_message_media       message -> item links. One item can be linked from several messages (a forward
--                            references, never copies); an item goes when its last link goes.
--   chat_media_uploads       the ledger. A row is written BEFORE an upload URL is signed, so the daily byte limit
--                            counts uploads that are never committed, and the sweep can find them.
--   chat_media_purge         objects waiting to be deleted from the bucket (same backoff as chat_voice_purge).
--
-- Object keys (bucket GCS_CHAT_MEDIA_BUCKET, private):
--   pending/<conversation>/<uploader>/<id>.jpg and <id>_t.jpg   what the client uploads (bucket lifecycle: 1 day)
--   m/<id>.jpg and m/<id>_t.jpg                                 the copies the server wrote after stripping metadata
--
-- Timing that keeps commit and sweep apart: an upload may be committed only within 30 minutes of being requested
-- (P0002 after that), and the sweep takes uncommitted rows only after 1 hour. A commit therefore never races the
-- sweep for the same row.
--
-- ENV-SPECIFIC PREREQUISITES (not in this file; per environment, like chat-voice):
--   vault secrets chat_media_url (the chat-media function URL), chat_media_cron_secret (= the function's
--   CHAT_MEDIA_CRON_SECRET), chat_media_anon_key. Without them the tick logs a warning and does nothing.

-- ============================================================================
-- 1. chat_messages.media
-- ============================================================================
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS media jsonb;
COMMENT ON COLUMN public.chat_messages.media IS
  'P1813: photos of this message, [{"id": uuid, "w": int, "h": int}] in display order. Path-free by construction (chat_messages_media_shape). NULL when none.';

-- An element is exactly {id, w, h}: a uuid and two positive integers. Any other key (a path, a URL) is refused.
CREATE OR REPLACE FUNCTION public._chat_media_shape_ok(p jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p IS NULL OR (
    pg_catalog.jsonb_typeof(p) = 'array'
    AND pg_catalog.jsonb_array_length(p) BETWEEN 1 AND 10
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p) AS e(v)
       WHERE pg_catalog.jsonb_typeof(e.v) <> 'object'
          OR (SELECT pg_catalog.array_agg(k ORDER BY k) FROM pg_catalog.jsonb_object_keys(e.v) AS k) <> ARRAY['h', 'id', 'w']
          OR pg_catalog.jsonb_typeof(e.v -> 'id') <> 'string'
          OR (e.v ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR pg_catalog.jsonb_typeof(e.v -> 'w') <> 'number' OR pg_catalog.jsonb_typeof(e.v -> 'h') <> 'number'
          OR (e.v ->> 'w') !~ '^[0-9]{1,5}$' OR (e.v ->> 'h') !~ '^[0-9]{1,5}$'
          OR (e.v ->> 'w')::integer < 1 OR (e.v ->> 'h')::integer < 1)
  );
$$;
REVOKE ALL ON FUNCTION public._chat_media_shape_ok(jsonb) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_media_shape;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_media_shape CHECK (
  public._chat_media_shape_ok(media) AND (media IS NULL OR audio_duration_ms IS NULL)
);

-- has_content (20261027120100 body) + media
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_has_content;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_has_content CHECK (
  deleted_at IS NOT NULL OR body IS NOT NULL OR attachment_id IS NOT NULL OR forward_snapshot IS NOT NULL
  OR audio_duration_ms IS NOT NULL
  OR media IS NOT NULL -- P1813
);

-- deleted_is_empty (20261027120600 body) + media
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_deleted_is_empty;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_deleted_is_empty CHECK (
  deleted_at IS NULL
  OR (body IS NULL AND attachment_id IS NULL AND forward_snapshot IS NULL
      AND audio_duration_ms IS NULL AND transcript IS NULL AND transcript_status IS NULL
      AND audio_waveform IS NULL
      AND media IS NULL) -- P1813
);

-- ============================================================================
-- 2. Server-only tables
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_media (
  id          uuid PRIMARY KEY,
  uploader_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  path        text NOT NULL UNIQUE,
  thumb_path  text NOT NULL UNIQUE,
  mime        text NOT NULL CHECK (mime = 'image/jpeg'),
  bytes       integer NOT NULL CHECK (bytes BETWEEN 1 AND 4194304),
  thumb_bytes integer NOT NULL CHECK (thumb_bytes BETWEEN 1 AND 307200),
  width       integer NOT NULL CHECK (width BETWEEN 1 AND 65535),
  height      integer NOT NULL CHECK (height BETWEEN 1 AND 65535),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_media_uploader ON public.chat_media (uploader_id);

CREATE TABLE IF NOT EXISTS public.chat_message_media (
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  media_id   uuid NOT NULL REFERENCES public.chat_media(id) ON DELETE CASCADE,
  position   smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  PRIMARY KEY (message_id, position),
  UNIQUE (message_id, media_id)
);
CREATE INDEX IF NOT EXISTS chat_message_media_media ON public.chat_message_media (media_id);

-- No foreign keys on purpose: a ledger row must outlive its conversation or uploader long enough for the sweep to
-- queue its objects, or those objects would be orphaned.
CREATE TABLE IF NOT EXISTS public.chat_media_uploads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id     uuid NOT NULL,
  conversation_id uuid NOT NULL,
  bytes           integer NOT NULL CHECK (bytes BETWEEN 1 AND 4194304),
  thumb_bytes     integer NOT NULL CHECK (thumb_bytes BETWEEN 1 AND 307200),
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  committed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS chat_media_uploads_uploader_created ON public.chat_media_uploads (uploader_id, created_at);
CREATE INDEX IF NOT EXISTS chat_media_uploads_stale ON public.chat_media_uploads (created_at) WHERE committed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.chat_media_purge (
  path            text PRIMARY KEY,
  enqueued_at     timestamptz NOT NULL DEFAULT now(),
  attempts        integer     NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_media_purge_due ON public.chat_media_purge (next_attempt_at);

ALTER TABLE public.chat_media         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_message_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_media_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_media_purge   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_media, public.chat_message_media, public.chat_media_uploads, public.chat_media_purge
  FROM PUBLIC, anon, authenticated, service_role;
-- Written only by the SECURITY DEFINER functions below. The sweep removes purged paths directly.
GRANT SELECT ON TABLE public.chat_media, public.chat_message_media, public.chat_media_uploads TO service_role;
GRANT SELECT, DELETE ON TABLE public.chat_media_purge TO service_role;

COMMENT ON TABLE public.chat_media IS 'P1813: one stored photo (paths). Server-only: no client grant, RLS on, no policy.';
COMMENT ON TABLE public.chat_message_media IS 'P1813: message -> photo links. An item is deleted when its last link goes.';
COMMENT ON TABLE public.chat_media_uploads IS 'P1813: upload ledger, written before a URL is signed. Daily byte limit and stray sweep read it.';
COMMENT ON TABLE public.chat_media_purge IS 'P1813: storage objects waiting to be deleted from the media bucket.';

-- ============================================================================
-- 3. Lifecycle triggers
-- ============================================================================

-- A link went (message deleted, message hard-deleted, item erased): delete the item if nothing else links it.
-- The row lock serialises two concurrent last-link deletes, so one of them always sees the other's delete.
CREATE OR REPLACE FUNCTION public._chat_media_unlinked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.chat_media cm WHERE cm.id = OLD.media_id FOR UPDATE;
  IF FOUND AND NOT EXISTS (SELECT 1 FROM public.chat_message_media l WHERE l.media_id = OLD.media_id) THEN
    DELETE FROM public.chat_media cm WHERE cm.id = OLD.media_id;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_unlinked() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_message_media_unlinked ON public.chat_message_media;
CREATE TRIGGER chat_message_media_unlinked AFTER DELETE ON public.chat_message_media
  FOR EACH ROW EXECUTE FUNCTION public._chat_media_unlinked();

-- An item went: queue both of its objects for deletion from the bucket.
CREATE OR REPLACE FUNCTION public._chat_media_enqueue_purge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.chat_media_purge (path) VALUES (OLD.path), (OLD.thumb_path) ON CONFLICT (path) DO NOTHING;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_enqueue_purge() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_media_purge_on_delete ON public.chat_media;
CREATE TRIGGER chat_media_purge_on_delete AFTER DELETE ON public.chat_media
  FOR EACH ROW EXECUTE FUNCTION public._chat_media_enqueue_purge();

-- Deleting a message (delete_chat_message, erasure step 2, report removal paths that set deleted_at) clears its
-- media and drops its links. Mirrors chat_messages_voice_clear: one trigger covers every path that deletes.
CREATE OR REPLACE FUNCTION public._chat_media_clear_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.media := NULL;
  DELETE FROM public.chat_message_media l WHERE l.message_id = OLD.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_clear_on_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_messages_media_clear ON public.chat_messages;
CREATE TRIGGER chat_messages_media_clear BEFORE UPDATE ON public.chat_messages
  FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL AND OLD.media IS NOT NULL)
  EXECUTE FUNCTION public._chat_media_clear_on_delete();

-- Erasure (spec Solution 5, founder 2026-12-09): a person's photos are deleted from storage even when another
-- member's forwarded copy still links them. Every erasure path anonymises the person's messages by setting
-- author_id to NULL (erase_chat_data_for step 2 and its mirror variants); that transition is the hook, so the
-- 266-line erasure function is not redefined here. The profiles FK (ON DELETE CASCADE) is the second net for a
-- person whose own messages are all gone already.
CREATE OR REPLACE FUNCTION public._chat_media_erase_uploader()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.chat_media cm WHERE cm.uploader_id = OLD.author_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_erase_uploader() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_messages_media_erase ON public.chat_messages;
CREATE TRIGGER chat_messages_media_erase BEFORE UPDATE ON public.chat_messages
  FOR EACH ROW WHEN (OLD.author_id IS NOT NULL AND NEW.author_id IS NULL)
  EXECUTE FUNCTION public._chat_media_erase_uploader();

-- Forwarding (forward_chat_message inserts kind 'forward' with forwarded_from_message_id, after checking the
-- forwarder can read the source): the copy carries the source's media and links the SAME items. Nothing is
-- copied in storage. Clients cannot insert chat_messages (SELECT grant only), so this runs only behind that check.
CREATE OR REPLACE FUNCTION public._chat_media_forward_before()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media jsonb;
BEGIN
  SELECT pg_catalog.jsonb_agg(e.v ORDER BY e.ord) INTO v_media
    FROM public.chat_messages s,
         pg_catalog.jsonb_array_elements(s.media) WITH ORDINALITY AS e(v, ord)
   WHERE s.id = NEW.forwarded_from_message_id AND s.deleted_at IS NULL AND s.media IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.chat_message_media l
                  WHERE l.message_id = s.id AND l.media_id = (e.v ->> 'id')::uuid);
  NEW.media := v_media;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_forward_before() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_messages_media_forward_before ON public.chat_messages;
CREATE TRIGGER chat_messages_media_forward_before BEFORE INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.kind = 'forward' AND NEW.forwarded_from_message_id IS NOT NULL AND NEW.media IS NULL)
  EXECUTE FUNCTION public._chat_media_forward_before();

CREATE OR REPLACE FUNCTION public._chat_media_forward_after()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.chat_message_media (message_id, media_id, position)
  SELECT NEW.id, l.media_id, l.position
    FROM public.chat_message_media l
   WHERE l.message_id = NEW.forwarded_from_message_id
     AND l.media_id IN (SELECT (e.v ->> 'id')::uuid FROM pg_catalog.jsonb_array_elements(NEW.media) AS e(v))
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_forward_after() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_messages_media_forward_after ON public.chat_messages;
CREATE TRIGGER chat_messages_media_forward_after AFTER INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.kind = 'forward' AND NEW.forwarded_from_message_id IS NOT NULL AND NEW.media IS NOT NULL)
  EXECUTE FUNCTION public._chat_media_forward_after();

-- ============================================================================
-- 4. Service-role functions the chat-media edge function calls (acting for p_uid, the JWT's user)
-- ============================================================================

-- Kinds that take photos: people's chats. Not the Mirror.
CREATE OR REPLACE FUNCTION public._chat_media_assert_can_post(p_conversation uuid, p_uid uuid)
RETURNS public.chat_conversations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv public.chat_conversations;
BEGIN
  v_conv := public._chat_assert_can_post(p_conversation, p_uid);
  IF v_conv.kind NOT IN ('dm', 'group', 'event') THEN
    RAISE EXCEPTION 'chat: photos are not available here' USING ERRCODE = '22023';
  END IF;
  RETURN v_conv;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_assert_can_post(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Before an upload URL is signed: may post, sizes within the caps, and the rolling-24-hour byte limit (200 MB)
-- still has room. The reservation counts even if the upload is never committed. Returns the upload id.
CREATE OR REPLACE FUNCTION public.chat_media_reserve_upload(p_uid uuid, p_conversation uuid, p_bytes integer, p_thumb_bytes integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_used bigint;
  v_id   uuid;
BEGIN
  PERFORM public._chat_media_assert_can_post(p_conversation, p_uid);
  IF p_bytes IS NULL OR p_thumb_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 4194304 OR p_thumb_bytes NOT BETWEEN 1 AND 307200 THEN
    RAISE EXCEPTION 'chat: photo too large' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('p1813|chat-media|' || p_uid::text, 0));
  SELECT COALESCE(sum(u.bytes::bigint + u.thumb_bytes), 0) INTO v_used
    FROM public.chat_media_uploads u
   WHERE u.uploader_id = p_uid AND u.created_at > clock_timestamp() - interval '24 hours';
  IF v_used + p_bytes + p_thumb_bytes > 209715200 THEN
    RAISE EXCEPTION 'chat: daily photo limit reached' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.chat_media_uploads (uploader_id, conversation_id, bytes, thumb_bytes)
  VALUES (p_uid, p_conversation, p_bytes, p_thumb_bytes)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_reserve_upload(uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_reserve_upload(uuid, uuid, integer, integer) TO service_role;

-- The caller's own uploads for this conversation, before any storage read. 42501 when any id is missing or not
-- theirs (one answer for both, so ids cannot be probed); P0002 when an uncommitted one is older than 30 minutes.
CREATE OR REPLACE FUNCTION public.chat_media_pending(p_uid uuid, p_conversation uuid, p_upload_ids uuid[])
RETURNS TABLE (upload_id uuid, committed boolean, bytes integer, thumb_bytes integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM public._chat_media_assert_can_post(p_conversation, p_uid);
  v_n := COALESCE(pg_catalog.cardinality(p_upload_ids), 0);
  IF v_n < 1 OR v_n > 10 OR (SELECT count(DISTINCT x) FROM pg_catalog.unnest(p_upload_ids) AS x) <> v_n THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.chat_media_uploads u
       WHERE u.id = ANY (p_upload_ids) AND u.uploader_id = p_uid AND u.conversation_id = p_conversation) <> v_n THEN
    RAISE EXCEPTION 'chat: upload not available' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_media_uploads u
              WHERE u.id = ANY (p_upload_ids) AND u.committed_at IS NULL
                AND u.created_at < clock_timestamp() - interval '30 minutes') THEN
    RAISE EXCEPTION 'chat: upload expired' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
    SELECT u.id, (u.committed_at IS NOT NULL), u.bytes, u.thumb_bytes
      FROM public.chat_media_uploads u
     WHERE u.id = ANY (p_upload_ids)
     ORDER BY pg_catalog.array_position(p_upload_ids, u.id);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_pending(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_pending(uuid, uuid, uuid[]) TO service_role;

-- The message, its items and their links, in ONE transaction, after the edge function wrote the cleaned copies.
-- p_items: [{"id", "width", "height", "bytes", "thumb_bytes"}] in display order; bytes are the STORED sizes the
-- function measured, never above the reserved ones. A retry with the same client id returns the first row.
CREATE OR REPLACE FUNCTION public.chat_commit_media(
  p_uid          uuid,
  p_conversation uuid,
  p_body         text,
  p_items        jsonb,
  p_thread_root  uuid DEFAULT NULL,
  p_reply_to     uuid DEFAULT NULL,
  p_client_id    uuid DEFAULT NULL
)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_since timestamptz;
  v_row   public.chat_messages;
  v_body  text;
  v_n     integer;
  v_ids   uuid[];
  v_media jsonb;
BEGIN
  PERFORM public._chat_media_assert_can_post(p_conversation, p_uid);
  v_since := public._chat_access_since(p_conversation, p_uid);

  IF p_client_id IS NULL OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  v_n := pg_catalog.jsonb_array_length(p_items);
  IF v_n < 1 OR v_n > 10 THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_items) AS e(v)
              WHERE pg_catalog.jsonb_typeof(e.v) <> 'object'
                 OR (e.v ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 OR (e.v ->> 'width') !~ '^[0-9]{1,5}$' OR (e.v ->> 'height') !~ '^[0-9]{1,5}$'
                 OR (e.v ->> 'bytes') !~ '^[0-9]{1,8}$' OR (e.v ->> 'thumb_bytes') !~ '^[0-9]{1,8}$') THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;
  SELECT pg_catalog.array_agg((e.v ->> 'id')::uuid ORDER BY e.ord) INTO v_ids
    FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord);
  IF (SELECT count(DISTINCT x) FROM pg_catalog.unnest(v_ids) AS x) <> v_n THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;

  v_body := NULLIF(pg_catalog.btrim(COALESCE(p_body, '')), '');
  IF pg_catalog.char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  -- one commit at a time per person, before the replay lookup (same reasoning as chat_commit_voice_note)
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('p1813|chat-media|' || p_uid::text, 0));

  SELECT * INTO v_row FROM public.chat_messages m WHERE m.author_id = p_uid AND m.client_id = p_client_id;
  IF FOUND THEN
    IF v_row.conversation_id <> p_conversation OR v_row.media IS NULL THEN
      RAISE EXCEPTION 'chat: client id already used' USING ERRCODE = '22023';
    END IF;
    IF v_row.created_at < v_since THEN
      RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
    END IF;
    RETURN v_row;
  END IF;

  -- every item is this person's own, in this conversation, uncommitted and fresh; the stored sizes fit what was reserved
  PERFORM 1 FROM public.chat_media_uploads u WHERE u.id = ANY (v_ids) FOR UPDATE;
  IF (SELECT count(*) FROM public.chat_media_uploads u
       WHERE u.id = ANY (v_ids) AND u.uploader_id = p_uid AND u.conversation_id = p_conversation
         AND u.committed_at IS NULL) <> v_n THEN
    RAISE EXCEPTION 'chat: upload not available' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chat_media_uploads u
              WHERE u.id = ANY (v_ids) AND u.created_at < clock_timestamp() - interval '30 minutes') THEN
    RAISE EXCEPTION 'chat: upload expired' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_items) AS e(v)
               JOIN public.chat_media_uploads u ON u.id = (e.v ->> 'id')::uuid
              WHERE (e.v ->> 'bytes')::integer NOT BETWEEN 1 AND u.bytes
                 OR (e.v ->> 'thumb_bytes')::integer NOT BETWEEN 1 AND u.thumb_bytes
                 OR (e.v ->> 'width')::integer < 1 OR (e.v ->> 'height')::integer < 1) THEN
    RAISE EXCEPTION 'chat: invalid photos' USING ERRCODE = '22023';
  END IF;

  IF p_thread_root IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.chat_messages t
                    WHERE t.id = p_thread_root AND t.conversation_id = p_conversation
                      AND t.deleted_at IS NULL AND t.thread_root_id IS NULL AND t.created_at >= v_since) THEN
      RAISE EXCEPTION 'chat: thread not available' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_reply_to IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.chat_messages t
                    WHERE t.id = p_reply_to AND t.conversation_id = p_conversation
                      AND t.deleted_at IS NULL AND t.created_at >= v_since) THEN
      RAISE EXCEPTION 'chat: reply target not available' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', e.v ->> 'id', 'w', (e.v ->> 'width')::integer, 'h', (e.v ->> 'height')::integer) ORDER BY e.ord)
    INTO v_media
    FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord);

  -- the items first, so the links below have something to reference
  INSERT INTO public.chat_media (id, uploader_id, path, thumb_path, mime, bytes, thumb_bytes, width, height)
  SELECT (e.v ->> 'id')::uuid, p_uid,
         'm/' || pg_catalog.lower(e.v ->> 'id') || '.jpg', 'm/' || pg_catalog.lower(e.v ->> 'id') || '_t.jpg',
         'image/jpeg', (e.v ->> 'bytes')::integer, (e.v ->> 'thumb_bytes')::integer,
         (e.v ->> 'width')::integer, (e.v ->> 'height')::integer
    FROM pg_catalog.jsonb_array_elements(p_items) AS e(v);

  -- clock_timestamp(), not now(): see send_chat_message.
  INSERT INTO public.chat_messages
    (conversation_id, author_id, body, reply_to_id, thread_root_id, kind, client_id, created_at, media)
  VALUES
    (p_conversation, p_uid, v_body, p_reply_to, p_thread_root, 'message', p_client_id, clock_timestamp(), v_media)
  RETURNING * INTO v_row;
  -- (no ON CONFLICT: the advisory lock above serialises this person's commits, and the replay lookup ran under it)

  INSERT INTO public.chat_message_media (message_id, media_id, position)
  SELECT v_row.id, (e.v ->> 'id')::uuid, (e.ord - 1)::smallint
    FROM pg_catalog.jsonb_array_elements(p_items) WITH ORDINALITY AS e(v, ord);

  UPDATE public.chat_media_uploads u SET committed_at = clock_timestamp() WHERE u.id = ANY (v_ids);

  IF p_thread_root IS NULL THEN
    UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = p_conversation;
    INSERT INTO public.chat_member_state (conversation_id, profile_id, last_read_at, manual_unread)
    VALUES (p_conversation, p_uid, v_row.created_at, false)
    ON CONFLICT (conversation_id, profile_id) DO UPDATE
      SET last_read_at  = GREATEST(COALESCE(public.chat_member_state.last_read_at, '-infinity'::timestamptz),
                                   EXCLUDED.last_read_at),
          manual_unread = false;
  END IF;
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_commit_media(uuid, uuid, text, jsonb, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_commit_media(uuid, uuid, text, jsonb, uuid, uuid, uuid) TO service_role;

-- Who may see a message's photos: whoever may read that message (same rule as voice playback), not blocked with
-- its author either way, and not a removed or deleted message. Re-checked on every request: a person who leaves,
-- is removed, or is blocked gets no new URL. An empty set means "nothing to show".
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
  RETURN QUERY
    SELECT cm.id, cm.path, cm.thumb_path, l.position::integer
      FROM public.chat_message_media l
      JOIN public.chat_media cm ON cm.id = l.media_id
     WHERE l.message_id = p_message
     ORDER BY l.position;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_view_targets(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_view_targets(uuid, uuid) TO service_role;

-- ============================================================================
-- 5. Sweep: stray uploads and the purge queue
-- ============================================================================

-- Uploads never committed, 1 hour on: the row goes and all four possible objects are queued (pending copies, and
-- the cleaned copies a failed commit may have written). Committed rows are kept 48 hours for the daily limit, then
-- dropped. Returns how many stray uploads were queued.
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
    DELETE FROM public.chat_media_uploads u
     WHERE u.id IN (SELECT s.id FROM public.chat_media_uploads s
                     WHERE s.committed_at IS NULL AND s.created_at < clock_timestamp() - interval '1 hour'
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

  DELETE FROM public.chat_media_uploads u
   WHERE u.committed_at IS NOT NULL AND u.created_at < clock_timestamp() - interval '48 hours';
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_sweep_stale(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_sweep_stale(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_media_purge_due(p_limit integer DEFAULT 100)
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.path
    FROM public.chat_media_purge p
   WHERE p.next_attempt_at <= now()
   ORDER BY p.next_attempt_at, p.enqueued_at
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100);
$$;
REVOKE ALL ON FUNCTION public.chat_media_purge_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_purge_due(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_media_purge_failed(p_path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_media_purge p
     SET attempts        = p.attempts + 1,
         next_attempt_at = now() + make_interval(mins => LEAST(1440, (2 ^ LEAST(p.attempts + 1, 11))::integer))
   WHERE p.path = p_path;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_purge_failed(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_purge_failed(text) TO service_role;

-- pg_net call into chat-media mode `sweep`; vault lookup at run time (P1256). The anon key passes the gateway's
-- JWT check and is not the boundary; x-cron-secret is.
CREATE OR REPLACE FUNCTION public._chat_media_call_sweep()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'chat_media_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'chat_media_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_media_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    RAISE WARNING '_chat_media_call_sweep: vault config missing (url: %, secret: %, jwt: %), skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := '{"mode":"sweep"}'::jsonb,
    timeout_milliseconds := 30000);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_media_call_sweep() FROM PUBLIC, anon, authenticated;

-- Asked in SQL first so an idle system makes no edge-function call at all.
CREATE OR REPLACE FUNCTION public._chat_media_has_work()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_media_purge p WHERE p.next_attempt_at <= now())
      OR EXISTS (SELECT 1 FROM public.chat_media_uploads u
                  WHERE u.committed_at IS NULL AND u.created_at < now() - interval '1 hour');
$$;
REVOKE ALL ON FUNCTION public._chat_media_has_work() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_media_sweep_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public._chat_media_has_work() THEN
    PERFORM public._chat_media_call_sweep();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_media_sweep_tick() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('chat_media_sweep')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'chat_media_sweep');
    PERFORM cron.schedule('chat_media_sweep', '*/10 * * * *', $job$ SELECT public.chat_media_sweep_tick(); $job$);
  END IF;
END $$;

-- ============================================================================
-- 6. edit_chat_message (20261201194028 body): a photo message may have its caption cleared
-- ============================================================================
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
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round') THEN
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

-- ============================================================================
-- 7. get_my_chats: appended below by copying 20261203151526 verbatim with two marked edits
-- ============================================================================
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
    c.title,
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
