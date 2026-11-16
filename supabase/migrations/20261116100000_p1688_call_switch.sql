-- P1688 calls, step one: a per-chat switch (off by default) and the one database question the call-pass function asks.
--
-- diffed against: 20261019203000_p1512_clarity_chat.sql (chat_conversations; _chat_assert_can_post, CALLED, never restated),
--   20261027120600_p1576_mirror_voice_and_waveform.sql (chat_voice_check_post: the shape this mirrors).
-- client-safe: purely additive. One new boolean column with a default of false (every existing row reads false; no deployed client
--   names it, and chat_conversations is SELECT-only for clients), and one new function granted to service_role only.
--
-- Who can write the column: nobody but the database owner. chat_conversations is `REVOKE ALL ... FROM PUBLIC, anon, authenticated` followed
-- by `GRANT SELECT ... TO authenticated` (20261019203000_p1512_clarity_chat.sql section 3), and no later migration grants INSERT or UPDATE on
-- it (grepped). RLS has one policy, FOR SELECT. So a client cannot write any column, this one included.

ALTER TABLE public.chat_conversations
  ADD COLUMN IF NOT EXISTS calls_enabled boolean NOT NULL DEFAULT false;

-- This removes any COLUMN grant only. It is not a safeguard against a later table-level UPDATE grant: Postgres checks the
-- table privilege first, and such a grant would make this column writable too. Today clients hold SELECT on this table and
-- nothing else, so no client can write it.
REVOKE INSERT (calls_enabled), UPDATE (calls_enabled) ON public.chat_conversations FROM PUBLIC, anon, authenticated;

-- May p_uid join this chat's call? Same rule as posting (membership, blocks, one message for "no such chat" and "not yours"),
-- plus the switch. A member of a chat whose switch is off gets a DIFFERENT error code (55000) so tests can tell the two apart; the
-- function maps both to the same refusal, and non-members never reach the switch check.
CREATE OR REPLACE FUNCTION public.chat_call_check_join(p_uid uuid, p_conversation uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_assert_can_post(p_conversation, p_uid);
  IF NOT COALESCE((SELECT c.calls_enabled FROM public.chat_conversations c WHERE c.id = p_conversation), false) THEN
    RAISE EXCEPTION 'chat: calls are not available' USING ERRCODE = '55000';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_check_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_check_join(uuid, uuid) TO service_role;
