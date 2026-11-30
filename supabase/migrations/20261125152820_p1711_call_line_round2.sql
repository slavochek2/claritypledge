-- P1711 review round 2: the call line writer, redefined from 20261125151453_p1711_call_ringing_round1.sql.
-- diffed against: 20261125151453_p1711_call_ringing_round1.sql
-- client-safe: every REVOKE is on a function this file re-creates, followed by the same grants it had before (internal
-- helpers stay ungranted); no signature or return type changes. Call lines exist only once calls ship, with this client.
--   * Gemini 2: removing an unjoined group call's start line from a chat with no other message sets last_message_at
--     back to NULL (a new chat's value), not to the removed line's time, so the chat no longer stays at the top.
--   * Gemini 3: the line's created_at and the chat's last_message_at come from one clock reading.
-- No other function changes. No BEGIN/COMMIT: migrate.sh wraps the file.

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
    IF NOT EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id) THEN
      DELETE FROM public.chat_messages m
       WHERE m.conversation_id = c.conversation_id AND m.system_kind = 'call_unread'
         AND m.created_at >= c.started_at - interval '1 minute'
         AND m.body = jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', c.id)::text;
      IF FOUND THEN
        -- Codex 16 / L8: the start line had moved the chat up every member's list; move it back.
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
  UPDATE public.chat_conversations cv SET last_message_at = v_now WHERE cv.id = c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_write_line(uuid) FROM PUBLIC, anon, authenticated;
