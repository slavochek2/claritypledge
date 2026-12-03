-- P1763: the daily clean-up of reports. Also: only a point may be reported with no owner.
-- diffed against: 20261203125040_p1763_reports.sql
-- client-safe: same signature and replies for submit_report; one new function no client can call, one cron job.
CREATE FUNCTION public.reports_daily() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- A report whose item is gone has nothing left to decide. Six days are left for the founder, who may have
  -- removed the item and not marked the decision yet.
  UPDATE public.reports r SET status = 'already_gone', decided_at = now()
   WHERE r.status = 'open' AND r.created_at < now() - interval '6 days' AND NOT CASE r.kind
     WHEN 'profile' THEN EXISTS (SELECT 1 FROM public.profiles x WHERE x.id = r.item_id)
     WHEN 'story'   THEN EXISTS (SELECT 1 FROM public.stories x WHERE x.id = r.item_id)
     WHEN 'point'   THEN EXISTS (SELECT 1 FROM public.points x WHERE x.id = r.item_id)
     WHEN 'chat_message' THEN EXISTS (SELECT 1 FROM public.chat_messages x WHERE x.id = r.item_id AND x.deleted_at IS NULL)
     ELSE true END;
  -- Kept 12 months after the decision (founder, 2026-12-03).
  DELETE FROM public.reports r WHERE r.decided_at < now() - interval '12 months';
  DELETE FROM public.report_attempts a WHERE a.at < now() - interval '1 day';
END $$;
REVOKE ALL ON FUNCTION public.reports_daily() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('reports_daily', '23 3 * * *', 'SELECT public.reports_daily()');
  ELSE
    RAISE WARNING 'reports_daily: pg_cron is missing, the job is not scheduled';
  END IF;
END $$;

-- A public point outlives its writer, so its report stays open; only the copied text and the note go.
CREATE OR REPLACE FUNCTION public._report_erase() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.reported_id IS NOT NULL AND NEW.reported_id IS NULL THEN
    NEW.copy := NULL; NEW.note := NULL;
    IF NEW.kind <> 'point' THEN
      NEW.item_id := NULL;
      IF NEW.status = 'open' THEN NEW.status := 'already_gone'; NEW.decided_at := now(); END IF;
    END IF;
  END IF;
  IF OLD.origin_id IS NOT NULL AND NEW.origin_id IS NULL THEN
    NEW.copy := NULL; NEW.note := NULL; -- the forwarded writer left; the report about the forwarder stays
  END IF;
  IF OLD.reporter_id IS NOT NULL AND NEW.reporter_id IS NULL THEN
    NEW.note := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.submit_report(p_kind text, p_item_id uuid, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_orig  uuid;
  v_body  text;
  v_ref   text;
  v_no    jsonb := jsonb_build_object('ok', false, 'reference', NULL, 'code', 'not_available');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = '42501';
  END IF;
  -- One report at a time per person, so the cap and the repeat check cannot race.
  PERFORM pg_advisory_xact_lock(hashtextextended('report:' || v_uid::text, 0));
  DELETE FROM public.report_attempts a WHERE a.user_id = v_uid AND a.at < now() - interval '1 day';
  IF (SELECT count(*) FROM public.report_attempts a WHERE a.user_id = v_uid) >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reference', NULL, 'code', 'daily_limit');
  END IF;
  PERFORM 1 FROM public.profiles p WHERE p.id = v_uid FOR KEY SHARE;
  IF NOT FOUND THEN RETURN v_no; END IF; -- signed in, but the account was just deleted
  INSERT INTO public.report_attempts (user_id) VALUES (v_uid);

  -- From here every refusal returns, never raises, so the attempt stays counted.
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'hate', 'sexual', 'illegal', 'other')
     OR char_length(p_note) > 1000 THEN
    RETURN v_no;
  END IF;
  SELECT r.owner_id, r.origin_id, r.body INTO v_owner, v_orig, v_body FROM public._report_read(p_kind, p_item_id) r;
  -- Only a point may have no owner (it stays public after its writer leaves). Any other text with no owner,
  -- such as an AI reply, could not be erased with anyone's account.
  IF NOT FOUND OR v_owner = v_uid OR (v_owner IS NULL AND p_kind <> 'point') THEN
    RETURN v_no;
  END IF;
  SELECT r.reference INTO v_ref FROM public.reports r
   WHERE r.reporter_id = v_uid AND r.kind = p_kind AND r.item_id = p_item_id AND r.status = 'open';
  IF v_ref IS NULL THEN
    -- Holds the rows of the people involved, so a deletion under way cannot leave a copy behind.
    IF v_owner IS NOT NULL THEN
      PERFORM 1 FROM public.profiles p WHERE p.id = v_owner FOR KEY SHARE;
      IF NOT FOUND THEN RETURN v_no; END IF;
    END IF;
    IF v_orig IS NOT NULL THEN
      PERFORM 1 FROM public.profiles p WHERE p.id = v_orig FOR KEY SHARE;
      IF NOT FOUND THEN RETURN v_no; END IF;
    END IF;
    INSERT INTO public.reports (reporter_id, reported_id, origin_id, kind, item_id, reason, note, copy, copy_cut)
    VALUES (v_uid, v_owner, v_orig, p_kind, p_item_id, p_reason, CASE WHEN v_owner IS NOT NULL THEN NULLIF(btrim(p_note), '') END, 
            CASE WHEN v_owner IS NOT NULL THEN left(v_body, 5000) END, v_owner IS NOT NULL AND char_length(v_body) > 5000)
    RETURNING reference INTO v_ref;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reference', v_ref, 'code', 'sent');
END $$;
-- create or replace keeps the grants of 20261203125040.
