-- P1763: a kept original is deleted 12 months after the last Remove decision that holds it (founder, 2026-12-03:
-- reports are kept 12 months after the decision). The item keeps the notice; Undo is no longer possible.
-- diffed against: 20261203153300_p1763_report_letters.sql
-- client-safe: replaces a function no client can call; no table, grant or reply changes.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.reports_daily() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- A report whose item is gone has nothing left to act on. Six days are left from when it is first found gone,
  -- so an author who deletes a reported item cannot close the report the same night.
  UPDATE public.reports r SET gone_at = CASE WHEN g.here THEN NULL ELSE now() END
    FROM (SELECT x.id, CASE x.kind
            WHEN 'profile' THEN EXISTS (SELECT 1 FROM public.profiles y WHERE y.id = x.item_id)
            WHEN 'story'   THEN EXISTS (SELECT 1 FROM public.stories y WHERE y.id = x.item_id)
            WHEN 'point'   THEN EXISTS (SELECT 1 FROM public.points y WHERE y.id = x.item_id)
            WHEN 'letter'  THEN EXISTS (SELECT 1 FROM public.clarity_letters y WHERE y.id = x.item_id)
            WHEN 'chat_message' THEN EXISTS (SELECT 1 FROM public.chat_messages y WHERE y.id = x.item_id AND y.deleted_at IS NULL)
            ELSE true END AS here
            FROM public.reports x WHERE x.status = 'open') g
   WHERE r.id = g.id AND r.status = 'open' AND (r.gone_at IS NULL) <> g.here;
  UPDATE public.reports r SET status = 'already_gone', decided_at = now()
   WHERE r.status = 'open' AND r.gone_at < now() - interval '6 days';
  -- Kept originals: 12 months after the last Remove that holds them. Deleting the row runs the same trigger as
  -- account deletion, which seals every copy's base with the notice, so nothing can bring the words back.
  DELETE FROM public.report_removals m
   WHERE m.removed_at < now() - interval '12 months'
     AND NOT EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = m.kind AND r.item_id = m.item_id
                      AND r.status = 'removed' AND r.decided_at >= now() - interval '12 months');
  -- Kept 12 months after the decision (founder, 2026-12-03).
  DELETE FROM public.reports r WHERE r.decided_at < now() - interval '12 months';
  DELETE FROM public.report_attempts a WHERE a.at < now() - interval '1 day';
END $$;
