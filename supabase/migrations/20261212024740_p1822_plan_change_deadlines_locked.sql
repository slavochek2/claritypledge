-- Migration: P1822 — plan-change deadline refresh: takes the pass lock, covers event meetings and exempt updates
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261212024047_p1822_plan_change_moves_call_deadlines.sql (_plan_refresh_call_ends,
--   _plan_refresh_call_ends_row, plan_exempt_moves_call_ends); the meeting formula is the one in
--   20261212023529_p1822_sweep_upgrade_after_deadline.sql (chat_call_sweep_call).
--
-- WHAT CHANGES (2026-12-12 review)
--   1. The refresh takes the pass lock the sweep and chat_call_issue_pass take, so a sweep cannot compute a Free
--      deadline and end the call around an upgrade that commits in between, and two plan changes (a downgrade and the
--      switch going off) run one after the other, each seeing the other's committed result.
--   2. Online event meetings are included, matched on the meeting's host, with the sweep's own meeting formula.
--   3. An UPDATE on plan_exempt refreshes both the old and the new person.
-- client-safe: no client-callable function changes.

CREATE OR REPLACE FUNCTION public._plan_refresh_call_ends(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  l record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT * INTO l FROM public._chat_call_limits();
  UPDATE public.chat_calls x
     SET ends_at = t.target
    FROM (
      SELECT c.id,
             CASE WHEN e.id IS NOT NULL THEN
               -- An online event meeting: its schedule, cut to the Free length from its start while its host is limited.
               LEAST(CASE WHEN e.duration_minutes IS NOT NULL AND e.duration_minutes > 0 THEN
                            LEAST(e.datetime + make_interval(mins => e.duration_minutes) + l.event_grace_after,
                                  e.datetime + l.event_max_duration)
                          ELSE e.datetime + l.event_max_duration END,
                     public._plan_call_end_cap(e.host_id, c.started_at))
             ELSE
               LEAST(COALESCE(c.answered_at, c.started_at) + make_interval(mins => l.call_minutes),
                     public._plan_call_end_cap(c.started_by, COALESCE(c.answered_at, c.started_at)))
             END AS target
        FROM public.chat_calls c
        LEFT JOIN public.chat_conversations cv ON cv.id = c.conversation_id
        LEFT JOIN public.events e ON cv.kind = 'event' AND e.id = cv.event_id AND e.meeting_mode = 'online_cp'
       WHERE c.ended_at IS NULL
         AND (p_uid IS NULL OR (e.id IS NOT NULL AND e.host_id = p_uid) OR (e.id IS NULL AND c.started_by = p_uid))
         -- A ringing direct call is left to the sweep, as there.
         AND NOT (e.id IS NULL AND c.answered_at IS NULL AND (c.ring_until IS NOT NULL OR COALESCE(cv.kind = 'dm', false)))
    ) t
   WHERE x.id = t.id
     AND x.ends_at IS DISTINCT FROM t.target
     AND (x.ends_at > now() OR t.target > now());
END;
$$;
REVOKE ALL ON FUNCTION public._plan_refresh_call_ends(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_refresh_call_ends_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public._plan_refresh_call_ends(OLD.user_id);
  END IF;
  -- AFTER the row change, so the refresh above already sees the new plan; a second run only for a different person.
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    PERFORM public._plan_refresh_call_ends(NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_refresh_call_ends_row() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS plan_exempt_moves_call_ends ON public.plan_exempt;
CREATE TRIGGER plan_exempt_moves_call_ends AFTER INSERT OR UPDATE OR DELETE ON public.plan_exempt
  FOR EACH ROW EXECUTE FUNCTION public._plan_refresh_call_ends_row();
