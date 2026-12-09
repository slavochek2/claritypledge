-- P1805 review round 2: a pass that STARTS a call counts the calls this person started, as spec S2 says.
-- Spec: features/p1805_call_too_many_tries_dead_end.md (S2).
--
-- diffed against: 20261209083823_p1805_rate_retry_review_fixes.sql (_chat_call_rate_retry, its latest definition)
-- client-safe: signatures, grants and return shapes unchanged; only which calls one count includes.
--
-- Round 1 counted the calls a person started only on a ring (p_ring), so the pass that answers a call-back is never
-- refused by them. That also left them out of a pass that starts a NEW group or event call (no running call, p_call
-- NULL): six unanswered rings, then a group call started at once, seven different calls in 5 minutes (review round 2,
-- Gemini; reproduced on TEST by e2e/integration/p1805-call-rate-limits.spec.ts test 6). The condition becomes
-- (p_ring OR p_call IS NULL): a ring, or a pass that starts a call. Joining a running call still counts only passes.
-- Revert: re-create _chat_call_rate_retry from 20261209083823.

-- NULL when nothing refuses; otherwise the whole seconds (at least 1) until every count that refuses is back under
-- its line. Called with the pass lock held (both callers take it first).
--   p_call:          the running call this request would join (a pass), or NULL (a ring, or a pass that starts a call);
--                    it is left out of the different-calls count, so joining it again is free.
--   p_conversation:  read only for a ring (p_ring), for the unanswered rule.
--   p_ring:          a ring: the unanswered rule applies.
--   The calls this person STARTED count toward the different-calls rate on a ring, and on a pass that starts a call
--   (p_call NULL); never on a pass that joins a running call, the one place F1's dead end could happen.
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

  -- S2: different calls in the last 5 minutes, each dated by its latest pass (or start, unless this pass joins a running
  -- call), the call being joined left out.
  SELECT count(*) INTO v_n
    FROM (SELECT t.id FROM (
            SELECT p.call_id AS id FROM public.chat_call_passes p
             WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
            UNION
            SELECT c.id FROM public.chat_calls c
             WHERE (p_ring OR p_call IS NULL) AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
           WHERE t.id IS DISTINCT FROM p_call) d;
  IF v_n >= l.passes_per_5min THEN
    SELECT d.item_at INTO v_at
      FROM (SELECT t.id, max(t.item_at) AS item_at FROM (
              SELECT p.call_id AS id, p.issued_at AS item_at FROM public.chat_call_passes p
               WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
              UNION ALL
              SELECT c.id, c.started_at FROM public.chat_calls c
               WHERE (p_ring OR p_call IS NULL) AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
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
