-- P1763 review round 8: the daily expiry takes the locks an admin decision takes, in the same order, and reads
-- each removal again under them, so a concurrent Undo or decision cannot deadlock with it or be overwritten.
-- diffed against: 20261205155127_p1763_expired_stays_removed.sql
-- client-safe: replaces a function no client can call.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.reports_daily() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m public.report_removals;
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
  -- Kept originals: 12 months after the last Remove that holds them. The row is deleted through the same trigger as
  -- account deletion, which seals every copy with the notice, then put back with no words, so the item stays removed:
  -- its author still cannot edit it, and Undo lifts only that guard.
  FOR m IN SELECT x.* FROM public.report_removals x
            WHERE x.removed_at < now() - interval '12 months' AND NOT (x.original ? 'expired')
              AND NOT EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = x.kind AND r.item_id = x.item_id
                               AND r.status = 'removed' AND r.decided_at >= now() - interval '12 months')
  LOOP
    -- The same locks, in the same order, as an admin decision or Undo (admin_restore_item), so they queue, never deadlock.
    PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
    IF m.kind = 'chat_message' THEN PERFORM 1 FROM public.chat_messages y WHERE y.id = m.item_id FOR UPDATE;
    ELSIF m.kind = 'story' THEN PERFORM 1 FROM public.stories y WHERE y.id = m.item_id FOR UPDATE;
    ELSIF m.kind = 'point' THEN PERFORM 1 FROM public.points y WHERE y.id = m.item_id FOR UPDATE;
    ELSIF m.kind = 'letter' THEN PERFORM 1 FROM public.clarity_letters y WHERE y.id = m.item_id FOR UPDATE;
    ELSIF m.kind = 'profile' THEN PERFORM 1 FROM public.profiles y WHERE y.id = m.item_id FOR UPDATE; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('removal:' || m.item_id::text, 0));
    -- Read again under the locks: an Undo or a new decision may have run while this waited.
    SELECT x.* INTO m FROM public.report_removals x WHERE x.kind = m.kind AND x.item_id = m.item_id FOR UPDATE;
    CONTINUE WHEN NOT FOUND OR m.original ? 'expired' OR m.removed_at >= now() - interval '12 months'
      OR EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = m.kind AND r.item_id = m.item_id
                  AND r.status = 'removed' AND r.decided_at >= now() - interval '12 months');
    DELETE FROM public.report_removals x WHERE x.kind = m.kind AND x.item_id = m.item_id;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original, removed_at)
    VALUES (m.kind, m.item_id, m.owner_id,
            jsonb_strip_nulls(jsonb_build_object('expired', true, 'doc', m.original->'doc', 'at', m.original->'at', 'ref', m.original->'ref')),
            m.removed_at);
  END LOOP;
  -- Kept 12 months after the decision (founder, 2026-12-03).
  DELETE FROM public.reports r WHERE r.decided_at < now() - interval '12 months';
  DELETE FROM public.report_attempts a WHERE a.at < now() - interval '1 day';
END $$;
