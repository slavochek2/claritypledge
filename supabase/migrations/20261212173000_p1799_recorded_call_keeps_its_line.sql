-- Migration: P1799 — a recorded call keeps its line in the chat
-- Guaranteed by: src/tests/p1799-recording-migration.test.ts (static shape), e2e/integration/p1799-db-schema.spec.ts (12b).
--
-- A group or event call "nobody ever connected to" has its start line removed when it ends. Connected is read from
-- chat_call_seen, which the minute sweep writes: a call of under a minute can end unseen. If it was recorded, the
-- recording then had no line to be downloaded or deleted from (machine check 4, a 35 s call).
--
-- diffed against: 20261125162601 (_chat_call_write_line: one added condition). Same signature, grants and search_path.
-- client-safe: internal function; the line's body is unchanged.

CREATE OR REPLACE FUNCTION public._chat_call_write_line(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c        record;
  v_kind   text;
  v_out    text;
  v_secs   integer;
  v_skind  text;
  v_author uuid;
  v_now    timestamptz;
BEGIN
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NULL OR c.conversation_id IS NULL THEN
    RETURN; -- not ended, or the chat is gone: no line
  END IF;
  SELECT cv.kind INTO v_kind FROM public.chat_conversations cv WHERE cv.id = c.conversation_id;
  IF v_kind IS NULL THEN
    RETURN;
  END IF;

  IF v_kind = 'dm' THEN
    v_author := c.started_by; -- the caller, so the caller's own lines never count as unread for them
    IF c.answered_at IS NOT NULL THEN
      v_out := 'answered';
      v_secs := GREATEST(0, floor(extract(epoch FROM c.ended_at - c.answered_at))::integer);
      v_skind := 'call';
    ELSE
      v_out := CASE WHEN c.end_reason IN ('declined', 'cancelled', 'busy') THEN c.end_reason ELSE 'missed' END;
      v_secs := 0;
      v_skind := CASE WHEN v_out = 'declined' THEN 'call' ELSE 'call_unread' END;
    END IF;
  ELSE
    -- A group or event call that nobody ever connected to leaves no trace: no end line, and its start line goes.
    -- The start line cannot be edited or deleted (round 1, M1), so its body still matches exactly.
    -- P1799: chat_call_seen is written once a minute, so a call that began and ended between two checks is not in it. One
    -- that was recorded did connect, and its line is the only place its recording is downloaded or deleted from.
    IF NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM public.call_recordings r WHERE r.call_id = c.id) THEN
      DELETE FROM public.chat_messages m
       WHERE m.conversation_id = c.conversation_id AND m.system_kind = 'call_unread'
         AND m.created_at >= c.started_at - interval '1 minute'
         AND m.body = jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', c.id)::text;
      IF FOUND THEN
        -- Codex 16 / L8: the start line had moved the chat up every member's list; move it back.
        -- Review round 2 (Opus 2): the chat row is locked first, so a message being sent at this moment either commits
        -- before the read below (and is counted) or writes its own time after this one.
        PERFORM 1 FROM public.chat_conversations cv WHERE cv.id = c.conversation_id FOR UPDATE;
        UPDATE public.chat_conversations cv
           SET last_message_at = (SELECT max(m.created_at) FROM public.chat_messages m
                                   WHERE m.conversation_id = c.conversation_id) -- NULL when none remain, as a new chat
         WHERE cv.id = c.conversation_id;
      END IF;
      RETURN;
    END IF;
    v_author := NULL;
    v_out := 'ended';
    v_secs := GREATEST(0, floor(extract(epoch FROM c.ended_at - c.started_at))::integer);
    v_skind := 'call';
  END IF;

  -- L3: the clock time, as forward_chat_message does; a sweep batch's transaction can start well before this line.
  -- Review round 2 (Gemini 3): one clock reading, so the chat's last_message_at equals the line's created_at.
  v_now := clock_timestamp();
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
  VALUES (c.conversation_id, v_author,
          jsonb_build_object('o', v_out, 's', v_secs, 'v', c.video, 'c', c.id)::text, 'message', v_skind,
          v_now);
  -- Review round 3 (Gemini 3): a message sent at this moment may already have moved the chat later; never move it back.
  UPDATE public.chat_conversations cv SET last_message_at = GREATEST(COALESCE(cv.last_message_at, v_now), v_now)
   WHERE cv.id = c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_write_line(uuid) FROM PUBLIC, anon, authenticated;
