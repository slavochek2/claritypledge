-- P1763 review round 8: an expired removal cannot be undone (its words are gone, and copies made since hold none),
-- and the daily job takes the decision lock before it touches any report row.
-- diffed against: 20261205155923_p1763_expiry_locks.sql, 20261205155127_p1763_expired_stays_removed.sql
-- client-safe: replaces two functions; Undo on an expired removal now returns an error the admin page already shows.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.reports_daily() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m public.report_removals;
BEGIN
  -- First, before any report row: admin_decide_report takes this lock, then the report.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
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

CREATE OR REPLACE FUNCTION public.admin_restore_item(p_kind text, p_item_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o jsonb; st public.stories; pt public.points; pr public.profiles; ms public.chat_messages;
BEGIN
  PERFORM public.assert_admin();
  PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
  IF EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = p_kind AND r.item_id = p_item_id AND r.status = 'removed') THEN
    RAISE EXCEPTION 'another decision still removes this item' USING ERRCODE = '22023';
  END IF;
  -- The item first: its author deleting it, or a late transcript, takes the item before the kept original.
  IF p_kind = 'chat_message' THEN PERFORM 1 FROM public.chat_messages m WHERE m.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'story' THEN PERFORM 1 FROM public.stories x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'point' THEN PERFORM 1 FROM public.points x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'letter' THEN PERFORM 1 FROM public.clarity_letters x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'profile' THEN PERFORM 1 FROM public.profiles x WHERE x.id = p_item_id FOR UPDATE; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('removal:' || p_item_id::text, 0));
  SELECT r.original INTO o FROM public.report_removals r WHERE r.kind = p_kind AND r.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  -- 12 months after the decision the words are gone, so the removal is for good (review round 8).
  IF o ? 'expired' THEN
    RAISE EXCEPTION 'removed for good: the original was deleted after 12 months' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  IF p_kind = 'story' THEN
    st := jsonb_populate_record(NULL::public.stories, o->'row');
    UPDATE public.stories s SET content = st.content, image_url = st.image_url, video_url = st.video_url, video_quotes = st.video_quotes, banner_url = st.banner_url WHERE s.id = st.id;
    UPDATE public.stories s SET tags = st.tags WHERE s.id = st.id;
    UPDATE public.story_versions v SET content = o->'versions'->>(v.id::text) WHERE v.story_id = st.id AND o->'versions' ? v.id::text;
  ELSIF p_kind = 'profile' THEN
    pr := jsonb_populate_record(NULL::public.profiles, o->'row');
    UPDATE public.profiles p SET name = pr.name, role = pr.role, bio = pr.bio, links = pr.links, linkedin_url = pr.linkedin_url, reason = pr.reason,
      avatar_url = pr.avatar_url, avatar_provider = pr.avatar_provider, banner_url = pr.banner_url, banner_mobile_url = pr.banner_mobile_url, banner_credit = pr.banner_credit WHERE p.id = pr.id;
  ELSIF p_kind = 'chat_message' THEN
    ms := jsonb_populate_record(NULL::public.chat_messages, o->'row');
    UPDATE public.chat_messages m SET body = ms.body, transcript = ms.transcript WHERE m.id = ms.id AND m.deleted_at IS NULL;
    UPDATE public.transcribe_messages t SET text = o->'heard'->>(t.id::text) WHERE o->'heard' ? t.id::text;
    UPDATE public.canvas_draft_material d SET text = o->'material'->>(d.id::text), chars = char_length(o->'material'->>(d.id::text)) WHERE o->'material' ? d.id::text;
  ELSIF p_kind = 'letter' THEN
    UPDATE public.clarity_docs d SET title = o->>'title' WHERE d.id::text = o->>'doc' AND NOT EXISTS (
      SELECT 1 FROM public.report_removals x WHERE x.kind = 'letter' AND x.item_id <> p_item_id AND x.original->>'doc' = o->>'doc');
  ELSIF p_kind = 'point' THEN
    pt := jsonb_populate_record(NULL::public.points, o->'row');
    UPDATE public.points p SET statement = pt.statement, banner_url = pt.banner_url, tags = pt.tags WHERE p.id = pt.id;
  END IF;
  DELETE FROM public.report_removals r WHERE r.kind = p_kind AND r.item_id = p_item_id;
  PERFORM public._report_redraw(p_kind, p_item_id, o->'row'->>'body', o->>'at', o->>'ref');
  PERFORM set_config('p1763.removing', 'off', true);
END $$;
