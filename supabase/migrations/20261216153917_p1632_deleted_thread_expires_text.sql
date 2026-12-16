-- P1632: deleting a Clarify thread, or the message a conversation was pasted in, ends the stored text with it.
--
-- new function body: _clarify_source_expire_on_delete() (trigger function; nobody may call it).
-- A chat message is deleted softly (delete_chat_message sets deleted_at), so the ON DELETE CASCADE on clarify_sources never fires
-- and the text stayed until its 30 days were over, while the spec (section 5) says it is deleted with the thread.
-- The trigger only moves expires_at to now: every reader already refuses an expired source, and the existing hourly job
-- (_canvas_draft_material_expire -> _clarify_source_expire) removes the lines, topics, ticks and unpublished drafts as it does at 30 days.
-- diffed against: 20261203170908_p1632_r1_review_fixes.sql - _clarify_source_expire() with one condition added. Without it, one expired file
-- whose thread was deleted raised 23514 inside the job, whose caller only warns, so from then on nothing expired for anybody.
-- client-safe: no signature, grant or answer changes.
CREATE OR REPLACE FUNCTION public._clarify_source_expire_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.clarify_sources s SET expires_at = now() - interval '1 second' -- past, so the job's "< now()" takes it whenever it runs
   WHERE (s.thread_root_id = NEW.id OR s.message_id = NEW.id) AND s.expires_at > now();
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._clarify_source_expire_on_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_clarify_source_expire ON public.chat_messages;
CREATE TRIGGER chat_messages_clarify_source_expire
  AFTER UPDATE OF deleted_at ON public.chat_messages
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public._clarify_source_expire_on_delete();

CREATE OR REPLACE FUNCTION public._clarify_source_expire()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '500ms' -- P1632 r1: below deadlock_timeout (1 s), so in any lock cycle it is this job that gives up, never a person's call
AS $function$
DECLARE
  v_ids    uuid[];
  v_roots  uuid[];
  v_points uuid[];
  v_own    uuid; -- P1632 r1
  v_lines  uuid[]; -- P1632 r1
  v_all    uuid[] := ARRAY(SELECT s.id FROM public.clarify_sources s WHERE s.expires_at < now() ORDER BY s.id); -- P1632 r1: the sources of this run, read once
  v_n      integer := 0; -- P1632 r1
BEGIN
  -- P1632 r1: one owner at a time, each in its own block: an owner whose lock or rows are busy is skipped until the next hour and the others still expire.
  -- The order of locks: the owner's lock, topic sets, lines, drafts, sources (_clarify_more_begin takes its set, then lines).
  FOR v_own IN SELECT DISTINCT s.owner_id FROM public.clarify_sources s WHERE s.id = ANY (v_all) ORDER BY 1 LOOP -- P1632 r1
  BEGIN -- P1632 r1
  CONTINUE WHEN NOT pg_try_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_own::text, 0)); -- P1632 r1
  v_ids := ARRAY(SELECT s.id FROM public.clarify_sources s WHERE s.id = ANY (v_all) AND s.owner_id = v_own); -- P1632 r1
  v_lines := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = ANY (v_ids)); -- P1632 r1
  PERFORM t.id FROM public.clarify_topic_sets t WHERE t.owner_id = v_own AND (t.source_id = ANY (v_ids) OR t.read_ids && v_lines) ORDER BY t.id FOR UPDATE; -- P1632 r1
  PERFORM l.id FROM public.clarify_source_lines l WHERE l.source_id = ANY (v_ids) ORDER BY l.source_id, l.n FOR UPDATE; -- P1632 r1
  PERFORM d.id FROM public.clarify_drafts d WHERE d.owner_id = v_own AND d.source_ids && v_ids ORDER BY d.id FOR UPDATE; -- P1632 r1
  SELECT COALESCE(array_agg(q.id), '{}'), COALESCE(array_agg(q.thread_root_id) FILTER (WHERE q.kind = 'file'), '{}') INTO v_ids, v_roots FROM (
    SELECT s.id, s.thread_root_id, s.kind FROM public.clarify_sources s WHERE s.id = ANY (v_ids) ORDER BY s.id FOR UPDATE) q; -- P1632 r1
  DELETE FROM public.clarify_topic_sets t WHERE t.owner_id = v_own AND (t.source_id = ANY (v_ids) OR t.read_ids && v_lines); -- P1632 r1: a set that read two sources goes with either
  -- an answer to "What did you take from it?" that has not run yet holds only the owner's own words: it runs on them alone (as _clarify_begin_file does when the run comes first) -- P1632 r1
  UPDATE public.clarify_drafts d SET source_file_id = NULL, source_ids = ARRAY(SELECT u FROM unnest(d.source_ids) u WHERE NOT (u = ANY (v_ids))) -- P1632 r1
   WHERE d.owner_id = v_own AND d.source_file_id = ANY (v_ids) AND d.kind = 'point' AND d.state = 'queued' AND d.reply_message_id IS NOT NULL AND d.basis_draft_id IS NOT NULL -- P1632 r1
     AND NOT EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = ANY (v_ids) AND s.message_id = d.reply_message_id); -- P1632 r1
  -- an unpublished draft goes: a story draft not yet published, a point draft whose point was never posted or made public. Its private point goes too, as an erase deletes it (the point
  -- holds the file's words); a point a story of the owner's is linked to stays, and so does any point with a live card or a public one (those drafts are not doomed).
  SELECT COALESCE(array_agg(d.point_id) FILTER (WHERE d.point_id IS NOT NULL), '{}') INTO v_points FROM public.clarify_drafts d
   WHERE d.owner_id = v_own AND d.source_ids && v_ids AND d.story_published_at IS NULL AND d.first_published_at IS NULL -- P1632 r1
     AND (d.point_id IS NULL OR (NOT public._point_has_live_share(d.point_id)
                                 AND NOT EXISTS (SELECT 1 FROM public.points p WHERE p.id = d.point_id AND p.visibility = 'public'::public.content_visibility)));
  DELETE FROM public.clarify_drafts d
   WHERE d.owner_id = v_own AND d.source_ids && v_ids AND d.story_published_at IS NULL AND d.first_published_at IS NULL -- P1632 r1
     AND (d.point_id IS NULL OR d.point_id = ANY (v_points));
  DELETE FROM public.points p
   WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility AND NOT public._point_has_live_share(p.id)
     AND NOT EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = p.id);
  -- what stays (a draft behind a published point or story) loses only what the expired source gave it: those lines, the model's suggestions, and typed words that are that paste -- P1632 r1
  UPDATE public.clarify_drafts d
     SET plan_lines = ARRAY(SELECT u FROM unnest(d.plan_lines) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         reason_line_ids = ARRAY(SELECT u FROM unnest(d.reason_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         ticked_line_ids = ARRAY(SELECT u FROM unnest(d.ticked_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         owner_line_ids = ARRAY(SELECT u FROM unnest(d.owner_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         cited_line_ids = ARRAY(SELECT u FROM unnest(d.cited_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines::text[])) ORDER BY o), -- P1632 r1
         suggestions = NULL,
         cited = CASE WHEN jsonb_typeof(d.cited) = 'object' AND NOT EXISTS (SELECT 1 FROM jsonb_each(d.cited) k, LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.value) = 'array' THEN k.value ELSE '[]'::jsonb END) e -- P1632 r1
                             WHERE NOT ((e #>> '{}') = ANY (v_lines::text[]))) THEN NULL -- P1632 r1: nothing it cites is left
                      WHEN EXISTS (SELECT 1 FROM unnest(v_lines) z WHERE strpos(d.cited::text, z::text) > 0) THEN -- P1632 r1: {a: [ids], b: [ids]} without the expired ids
                   (SELECT jsonb_object_agg(k.key, CASE WHEN jsonb_typeof(k.value) = 'array' THEN COALESCE((SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements(k.value) WITH ORDINALITY AS q(e, o) -- P1632 r1
                             WHERE NOT ((e #>> '{}') = ANY (v_lines::text[]))), '[]'::jsonb) ELSE k.value END) FROM jsonb_each(d.cited) k) ELSE d.cited END, -- P1632 r1
         reply_text = CASE WHEN EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = ANY (v_ids) AND s.message_id IN (d.reply_message_id, d.source_message_id)) THEN NULL ELSE d.reply_text END, -- P1632 r1
         source_file_id = CASE WHEN d.source_file_id = ANY (v_ids) THEN NULL ELSE d.source_file_id END, -- P1632 r1
         sent_ids = ARRAY(SELECT u FROM unnest(d.sent_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         source_ids = ARRAY(SELECT u FROM unnest(d.source_ids) u WHERE NOT (u = ANY (v_ids))), updated_at = now() -- P1632 r1
   WHERE d.owner_id = v_own AND d.source_ids && v_ids; -- P1632 r1
  UPDATE public.chat_messages m
     SET forward_snapshot = (COALESCE(m.forward_snapshot, '{}'::jsonb) - 'file_name') || jsonb_build_object('file_expired', true)
   WHERE m.id = ANY (v_roots) AND m.kind = 'clarify' AND m.deleted_at IS NULL; -- P1632: a deleted message must stay empty (chat_messages_deleted_is_empty); this line used to abort the whole run
  DELETE FROM public.clarify_sources s WHERE s.id = ANY (v_ids);
  v_n := v_n + cardinality(v_ids); -- P1632 r1
  EXCEPTION WHEN lock_not_available OR deadlock_detected THEN -- P1632 r1: this owner's rows are in use: nothing of it changed, the next hour tries again
    RAISE WARNING 'clarify source expiry: an owner was busy (%)', SQLSTATE; -- P1632 r1
  END; -- P1632 r1
  END LOOP; -- P1632 r1
  RETURN v_n; -- P1632 r1
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_source_expire() FROM PUBLIC, anon, authenticated;
