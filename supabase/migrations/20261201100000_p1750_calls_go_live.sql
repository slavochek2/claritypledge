-- P1750: open in-app calls to every signed-in user (the P1711 go-live, design D9).
--
-- diffed against: 20261116100000_p1688_call_switch.sql (chat_conversations.calls_enabled, default false),
--   20261124060810_p1711_room_calls_round4.sql (chat_call_offered, chat_call_issue_pass: both read chat_call_settings.founder_only
--   and chat_call_allow; NOT changed here), 20261019203000_p1512_clarity_chat.sql (chat_conversations, kinds).
-- client-safe: no table a client reads changes shape; no function signature or grant changes. A client that creates a chat
--   (start_dm, the lazy group/event/mirror creation) now gets calls_enabled set by a trigger; clients never wrote that column.
--
-- What it does, in order, idempotent:
--   1. A mirror chat never has calls: fix any such row, then add a CHECK so no path can ever write one.
--   2. A BEFORE INSERT trigger sets calls_enabled for every NEW chat (true except mirror). Insert only: no UPDATE trigger, so
--      a per-chat off switch set later by the database owner still holds. The column default stays false.
--   3. Backfill every existing dm, group and event chat to true.
--   4. Lift the founder-only gate: chat_call_settings.founder_only = false (a one-row singleton; exactly one row must change).
-- Rollback (prod, founder approval): UPDATE public.chat_call_settings SET founder_only = true;  chat_call_allow is untouched.

-- 1. Mirror chats: clear, then constrain.
UPDATE public.chat_conversations SET calls_enabled = false WHERE kind = 'mirror' AND calls_enabled;

ALTER TABLE public.chat_conversations DROP CONSTRAINT IF EXISTS chat_conversations_mirror_no_calls;
ALTER TABLE public.chat_conversations
  ADD CONSTRAINT chat_conversations_mirror_no_calls CHECK (NOT (kind = 'mirror' AND calls_enabled));

-- 2. New chats start with calls on (except mirror). Overrides whatever the insert passed.
CREATE OR REPLACE FUNCTION public._chat_conversations_set_calls_enabled()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.calls_enabled := (NEW.kind <> 'mirror');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_conversations_set_calls_enabled() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_conversations_set_calls_enabled ON public.chat_conversations;
CREATE TRIGGER chat_conversations_set_calls_enabled
  BEFORE INSERT ON public.chat_conversations
  FOR EACH ROW EXECUTE FUNCTION public._chat_conversations_set_calls_enabled();

-- 3. Backfill existing chats.
UPDATE public.chat_conversations SET calls_enabled = true
 WHERE kind IN ('dm', 'group', 'event') AND NOT calls_enabled;

-- 4. Lift the gate; the singleton must have exactly one row.
DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.chat_call_settings SET founder_only = false WHERE id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION 'P1750: expected exactly 1 chat_call_settings row, updated %', n;
  END IF;
END;
$$;
