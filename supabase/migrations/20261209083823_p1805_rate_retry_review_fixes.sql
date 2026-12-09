-- P1805 review round 1: two fixes to the rate helper added by 20261209071914_p1805_call_rate_limits.sql.
-- Spec: features/p1805_call_too_many_tries_dead_end.md.
--
-- diffed against: 20261209071914_p1805_call_rate_limits.sql (_chat_call_rate_retry, its only definition)
-- client-safe: signatures, grants and return shapes unchanged; a pass is refused in fewer cases than before this file.
--
-- 1. Calls a person STARTED count toward the different-calls rate only on the RING path. On the pass path they made a
--    new dead end: someone with six unanswered rings in 5 minutes who answered a call-back (Accept has no rate check)
--    was refused the pass for that call, after the other person saw it answered (review F1, Opus; reproduced on TEST
--    by e2e/integration/p1805-call-rate-limits.spec.ts test 6). A ring that goes ahead still counts every call this
--    person started; a pass counts the calls this person holds a pass for, as P1711's pass rule did.
-- 2. An index for the ring's "latest answered call in this chat" read, which scanned chat_calls under the site-wide
--    pass lock (review, Opus F2). Partial: only answered calls.
-- Also: the column alias `at` becomes `item_at` (reads like the AT keyword; review, migrations criteria).
-- Revert: re-create _chat_call_rate_retry from 20261209071914 and drop the index.

CREATE INDEX IF NOT EXISTS chat_calls_answered_in_chat
  ON public.chat_calls (conversation_id, answered_at) WHERE answered_at IS NOT NULL;

-- NULL when nothing refuses; otherwise the whole seconds (at least 1) until every count that refuses is back under
-- its line. Called with the pass lock held (both callers take it first).
--   p_call:          the running call this request would join (a pass), or NULL (a ring, or a pass that starts a call);
--                    it is left out of the different-calls count, so joining it again is free.
--   p_conversation:  read only for a ring (p_ring), for the unanswered rule.
--   p_ring:          a ring: the calls this person started count too, and the unanswered rule applies.
--   A count of N against ceiling L (refused while N >= L) drops below L when its (N-L+1)-th oldest item leaves its
--   window: OFFSET N-L in ascending order.
CREATE OR REPLACE FUNCTION public._chat_call_rate_retry(p_uid uuid, p_conversation uuid, p_call uuid, p_ring boolean)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  l       record;
  r       record;
  v_n     integer;
  v_at    timestamptz;
  v_clear timestamptz;
  v_since timestamptz;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT * INTO r FROM public._chat_call_rate_limits();

  -- S2: different calls in the last 5 minutes, each dated by its latest pass (or start, on a ring), the call being
  -- joined left out.
  SELECT count(*) INTO v_n
    FROM (SELECT t.id FROM (
            SELECT p.call_id AS id FROM public.chat_call_passes p
             WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
            UNION
            SELECT c.id FROM public.chat_calls c
             WHERE p_ring AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
           WHERE t.id IS DISTINCT FROM p_call) d;
  IF v_n >= l.passes_per_5min THEN
    SELECT d.item_at INTO v_at
      FROM (SELECT t.id, max(t.item_at) AS item_at FROM (
              SELECT p.call_id AS id, p.issued_at AS item_at FROM public.chat_call_passes p
               WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
              UNION ALL
              SELECT c.id, c.started_at FROM public.chat_calls c
               WHERE p_ring AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
             WHERE t.id IS DISTINCT FROM p_call
             GROUP BY t.id) d
     ORDER BY d.item_at
     OFFSET v_n - l.passes_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S2 backstop: every pass in the last 5 minutes, rejoins included.
  SELECT count(*) INTO v_n FROM public.chat_call_passes p
   WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes';
  IF v_n >= r.passes_all_per_5min THEN
    SELECT p.issued_at INTO v_at FROM public.chat_call_passes p
     WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
     ORDER BY p.issued_at
     OFFSET v_n - r.passes_all_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S1 (ring only): this caller's unanswered rings in this chat since the later of the window's start and the chat's
  -- latest answered call. Only an answer resets it; a call-back that is missed, declined or busy does not.
  IF p_ring THEN
    v_since := GREATEST(now() - r.ring_window,
                        COALESCE((SELECT max(c.answered_at) FROM public.chat_calls c
                                   WHERE c.conversation_id = p_conversation AND c.answered_at IS NOT NULL),
                                 '-infinity'::timestamptz));
    SELECT count(*) INTO v_n FROM public.chat_calls c
     WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
       AND c.started_at > v_since;
    IF v_n >= r.unanswered_rings THEN
      SELECT c.started_at INTO v_at FROM public.chat_calls c
       WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
         AND c.started_at > v_since
       ORDER BY c.started_at
       OFFSET v_n - r.unanswered_rings LIMIT 1;
      v_clear := GREATEST(v_clear, v_at + r.ring_window);
    END IF;
  END IF;

  IF v_clear IS NULL THEN
    RETURN NULL;
  END IF;
  -- Rounded up, plus one second, never below 1: a press at the end of the wait is let through.
  RETURN GREATEST(1, ceil(extract(epoch FROM (v_clear - now())))::integer + 1);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_rate_retry(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public._chat_call_rate_retry(uuid, uuid, uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._chat_call_rate_retry(uuid, uuid, uuid, boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1805: _chat_call_rate_retry must not be callable by a client';
  END IF;
END;
$$;
