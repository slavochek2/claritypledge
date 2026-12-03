-- P1763: reports. New objects only.
-- client-safe: adds tables and functions; no existing object changes.
--
-- Who may see an item is decided by the item's own row rules: _report_read is owned by a role that has the
-- rights of `authenticated` and cannot bypass row rules, so it sees what the caller sees. Clients cannot
-- call it and cannot read either table; they use submit_report and my_reports.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'report_reader') THEN
    CREATE ROLE report_reader NOLOGIN NOBYPASSRLS INHERIT;
  END IF;
END $$;
GRANT authenticated TO report_reader;
GRANT report_reader TO postgres;

CREATE TABLE public.reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference   text NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)),
  reporter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reported_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  origin_id   uuid REFERENCES public.profiles(id) ON DELETE SET NULL, -- who wrote text that was forwarded
  kind        text NOT NULL CHECK (kind IN ('profile', 'story', 'point', 'chat_message')),
  item_id     uuid,
  reason      text NOT NULL CHECK (reason IN ('spam', 'harassment', 'hate', 'sexual', 'illegal', 'other')),
  note        text CHECK (char_length(note) <= 1000),
  copy        text CHECK (char_length(copy) <= 5000),
  copy_cut    boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'no_action', 'restricted', 'removed', 'already_gone')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  CHECK ((status = 'open') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX reports_one_open ON public.reports (reporter_id, kind, item_id) WHERE status = 'open';
CREATE INDEX reports_reporter ON public.reports (reporter_id);
CREATE INDEX reports_reported ON public.reports (reported_id);
CREATE INDEX reports_origin ON public.reports (origin_id);
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reports FROM PUBLIC, anon, authenticated;

CREATE TABLE public.report_attempts (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX report_attempts_user ON public.report_attempts (user_id, at);
ALTER TABLE public.report_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_attempts FROM PUBLIC, anon, authenticated;

-- Account deletion: the keys above go null. When the reported person leaves, the copy, the note and the item
-- id go too; when the reporter leaves, the note goes.
CREATE FUNCTION public._report_erase() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.reported_id IS NOT NULL AND NEW.reported_id IS NULL THEN
    NEW.copy := NULL; NEW.note := NULL; NEW.item_id := NULL;
    IF NEW.status = 'open' THEN NEW.status := 'already_gone'; NEW.decided_at := now(); END IF;
  END IF;
  IF OLD.origin_id IS NOT NULL AND NEW.origin_id IS NULL THEN
    NEW.copy := NULL; NEW.note := NULL; -- the forwarded writer left; the report about the forwarder stays
  END IF;
  IF OLD.reporter_id IS NOT NULL AND NEW.reporter_id IS NULL THEN
    NEW.note := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._report_erase() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER report_erase BEFORE UPDATE OF reporter_id, reported_id, origin_id ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public._report_erase();

CREATE FUNCTION public._report_read(p_kind text, p_item_id uuid)
RETURNS TABLE (owner_id uuid, origin_id uuid, body text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, NULL::uuid, concat_ws(E'\n', p.name, p.role, p.bio, p.links::text) FROM public.profiles p WHERE p_kind = 'profile' AND p.id = p_item_id
  UNION ALL
  SELECT s.author_id, NULL::uuid, s.content FROM public.stories s WHERE p_kind = 'story' AND s.id = p_item_id
  UNION ALL
  SELECT t.first_validator_id, NULL::uuid, t.statement FROM public.points t WHERE p_kind = 'point' AND t.id = p_item_id
  UNION ALL
  SELECT m.author_id, m.forward_author_id,
         concat_ws(E'\n', m.body, m.transcript, CASE WHEN m.forward_author_id IS NOT NULL THEN m.forward_snapshot ->> 'body' END, '[' || m.attachment_kind || ' ' || m.attachment_id || ']') FROM public.chat_messages m
   WHERE p_kind = 'chat_message' AND m.id = p_item_id AND m.system_kind IS NULL AND m.deleted_at IS NULL
$$;
GRANT CREATE ON SCHEMA public TO report_reader;
ALTER FUNCTION public._report_read(text, uuid) OWNER TO report_reader;
REVOKE CREATE ON SCHEMA public FROM report_reader;
REVOKE ALL ON FUNCTION public._report_read(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._report_read(text, uuid) TO postgres;

CREATE FUNCTION public.submit_report(p_kind text, p_item_id uuid, p_reason text, p_note text DEFAULT NULL)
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
  -- No owner is fine (a public point stays after its writer leaves); no row is not.
  IF NOT FOUND OR v_owner = v_uid THEN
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
    VALUES (v_uid, v_owner, v_orig, p_kind, p_item_id, p_reason, NULLIF(btrim(p_note), ''), left(v_body, 5000), char_length(v_body) > 5000)
    RETURNING reference INTO v_ref;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reference', v_ref, 'code', 'sent');
END $$;
REVOKE ALL ON FUNCTION public.submit_report(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_report(text, uuid, text, text) TO authenticated;

CREATE FUNCTION public.my_reports()
RETURNS TABLE (reference text, reason text, created_at timestamptz, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.reference, r.reason, r.created_at, r.status FROM public.reports r
   WHERE r.reporter_id = auth.uid() ORDER BY COALESCE(r.decided_at, r.created_at) DESC, r.reference LIMIT 200
$$;
REVOKE ALL ON FUNCTION public.my_reports() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_reports() TO authenticated;

CREATE FUNCTION public.admin_list_reports()
RETURNS SETOF public.reports
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  RETURN QUERY SELECT * FROM public.reports r ORDER BY (r.status = 'open') DESC, r.decided_at DESC, r.created_at, r.id LIMIT 500;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_reports() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_reports() TO authenticated;

CREATE FUNCTION public.admin_decide_report(p_id uuid, p_status text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  IF p_status IS NULL OR p_status NOT IN ('open', 'no_action', 'restricted', 'removed') THEN
    RAISE EXCEPTION 'bad status' USING ERRCODE = '22023';
  END IF;
  -- The same lock submit_report takes, so reopening cannot race a new report.
  PERFORM pg_advisory_xact_lock(hashtextextended('report:' || r.reporter_id::text, 0)) FROM public.reports r WHERE r.id = p_id;
  -- The reporter may have reported the same item again since; that newer report is the one to decide.
  IF p_status = 'open' AND EXISTS (
    SELECT 1 FROM public.reports o JOIN public.reports n
      ON n.reporter_id = o.reporter_id AND n.kind = o.kind AND n.item_id = o.item_id AND n.status = 'open' AND n.id <> o.id
     WHERE o.id = p_id) THEN
    RAISE EXCEPTION 'a newer report is open' USING ERRCODE = '23505';
  END IF;
  UPDATE public.reports r SET status = p_status, decided_at = CASE WHEN p_status = 'open' THEN NULL
      WHEN r.status = p_status THEN r.decided_at ELSE now() END
   WHERE r.id = p_id AND r.status <> 'already_gone';
  IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.admin_decide_report(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_report(uuid, text) TO authenticated;
