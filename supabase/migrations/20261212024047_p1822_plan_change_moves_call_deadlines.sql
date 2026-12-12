-- Migration: P1822 — a plan change moves the host's running call deadlines at once
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- new function: _plan_refresh_call_ends, _plan_refresh_call_ends_row, _plan_refresh_call_ends_all (and their triggers)
--
-- WHAT CHANGES
--   A non-event call's deadline (chat_calls.ends_at) was recomputed from the host's plan only by the sweep. Until the
--   next sweep, two readers used the old value: chat_call_sweep_begin, which ends any call more than 2 minutes past its
--   stored deadline, and chat_call_issue_pass, which refuses a reconnect after it (2026-12-12 review). So a host whose
--   Premium landed just before the 90-minute Free deadline could still lose the call.
--   Now the same recompute the sweep does runs when the plan changes: the plan record written (webhook), the exempt
--   list changed, or the emergency switch flipped. The sweep keeps its recompute as the backstop (time-based expiry).
-- client-safe: no client-callable function changes; three triggers and three internal functions are added.

-- The sweep's own rule for a non-event call, for one host (or every host when p_uid is null): the regular length from
-- the start (or the answer, for a direct call), cut to the Free length while the host is limited. A ringing direct call
-- and an online event meeting are left to the sweep, as there. The deadline moves when the old or the new one is ahead.
CREATE OR REPLACE FUNCTION public._plan_refresh_call_ends(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  l record;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  UPDATE public.chat_calls x
     SET ends_at = t.target
    FROM (
      SELECT c.id,
             LEAST(COALESCE(c.answered_at, c.started_at) + make_interval(mins => l.call_minutes),
                   public._plan_call_end_cap(c.started_by, COALESCE(c.answered_at, c.started_at))) AS target
        FROM public.chat_calls c
       WHERE c.ended_at IS NULL
         AND (p_uid IS NULL OR c.started_by = p_uid)
         AND NOT EXISTS (SELECT 1 FROM public.chat_conversations cv JOIN public.events e ON e.id = cv.event_id
                          WHERE cv.id = c.conversation_id AND cv.kind = 'event' AND e.meeting_mode = 'online_cp')
         AND NOT (c.answered_at IS NULL
                  AND (c.ring_until IS NOT NULL
                       OR COALESCE((SELECT cv.kind = 'dm' FROM public.chat_conversations cv WHERE cv.id = c.conversation_id), false)))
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
  PERFORM public._plan_refresh_call_ends(CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_refresh_call_ends_row() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_refresh_call_ends_all()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._plan_refresh_call_ends(NULL);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_refresh_call_ends_all() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS plan_record_moves_call_ends ON public.user_plans;
CREATE TRIGGER plan_record_moves_call_ends AFTER INSERT OR UPDATE OR DELETE ON public.user_plans
  FOR EACH ROW EXECUTE FUNCTION public._plan_refresh_call_ends_row();
DROP TRIGGER IF EXISTS plan_exempt_moves_call_ends ON public.plan_exempt;
CREATE TRIGGER plan_exempt_moves_call_ends AFTER INSERT OR DELETE ON public.plan_exempt
  FOR EACH ROW EXECUTE FUNCTION public._plan_refresh_call_ends_row();
DROP TRIGGER IF EXISTS plan_switch_moves_call_ends ON public.plan_settings;
CREATE TRIGGER plan_switch_moves_call_ends AFTER UPDATE OF enforce ON public.plan_settings
  FOR EACH ROW WHEN (OLD.enforce IS DISTINCT FROM NEW.enforce) EXECUTE FUNCTION public._plan_refresh_call_ends_all();
