-- client-safe: no column, name, argument or grant changes; only server bodies change.
-- depends on 20261204130002_p1632_guesses.sql.
-- diffed against: 20261204130002_p1632_guesses.sql (_clarify_guess_context, _clarify_guess_begin) and 20261203163133_p1632_c_existing_functions.sql (_clarify_erase_person).
-- existing function redefined: _clarify_guess_context, _clarify_guess_begin, _clarify_erase_person
-- Migration: P1632 round 16. A guess run takes the same erase guard as a draft run: it locks the rows it reads (an erase or an edit holding one makes it
--   wait), it takes the shared context lock erasure takes exclusively, and it records the refs of every person whose words it read, so erasing that
--   person ends the run, clears stored guesses and charges a run already sent. A guess whose point, story or doc is gone has no usable context.
--   A changed line carries "P1632 r16". Version picked by hand: the real time sorts before 20261204130002.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

CREATE OR REPLACE FUNCTION public._clarify_guess_context(p_d public.clarify_drafts)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_t      public.clarify_thread_starts;
  v_basis  public.clarify_drafts;
  v_place  text := p_d.guess_place;
  v_pid    uuid;
  v_sid    uuid;
  v_ids    uuid[] := '{}';
  v_point  jsonb;
  v_story  jsonb;
  v_doc    jsonb;
  v_rows   jsonb := '[]'::jsonb;
  v_own    jsonb := '[]'::jsonb;
  v_chars  integer := 0;
  v_e      record;
BEGIN
  SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_d.thread_root_id AND t.owner_id = p_d.owner_id;
  IF p_d.basis_draft_id IS NOT NULL THEN
    SELECT b.* INTO v_basis FROM public.clarify_drafts b WHERE b.id = p_d.basis_draft_id AND b.owner_id = p_d.owner_id;
  END IF;
  -- the point and the story
  v_pid := COALESCE(CASE WHEN v_place = 'B' THEN v_t.partner_point_id END, p_d.link_point_id, v_basis.point_id, p_d.point_id);
  v_sid := COALESCE(CASE WHEN v_place = 'D' THEN v_t.partner_story_id END, p_d.link_story_id, v_basis.published_story_id);
  IF v_pid IS NOT NULL AND public._clarify_can_read_point(v_pid, p_d.owner_id) THEN
    SELECT jsonb_build_object('id', p.id, 'text', p.statement) INTO v_point FROM public.points p WHERE p.id = v_pid;
  END IF;
  IF v_sid IS NOT NULL THEN
    SELECT jsonb_build_object('id', s.id, 'text', left(s.content, 10000)) INTO v_story FROM public.stories s WHERE s.id = v_sid AND s.author_id = p_d.owner_id;
  END IF;
  IF COALESCE(v_t.doc_id, p_d.doc_id) IS NOT NULL THEN
    SELECT jsonb_build_object('id', c.id, 'title', c.title, 'stories', COALESCE((SELECT jsonb_agg(left(s.content, 4000) ORDER BY ds.position)
                                FROM public.doc_stories ds JOIN public.stories s ON s.id = ds.story_id AND s.author_id = p_d.owner_id WHERE ds.doc_id = c.id), '[]'::jsonb))
      INTO v_doc FROM public.clarity_docs c WHERE c.id = COALESCE(v_t.doc_id, p_d.doc_id) AND c.owner_id = p_d.owner_id;
  END IF;
  -- the rows the point came from: what the owner's press read (its sent_ids), for the press behind this question or behind the partner point
  IF v_basis.id IS NOT NULL THEN
    v_ids := COALESCE(v_basis.sent_ids, '{}');
  ELSIF v_pid IS NOT NULL THEN
    SELECT COALESCE(x.sent_ids, '{}') INTO v_ids FROM public.clarify_drafts x WHERE x.owner_id = p_d.owner_id AND x.point_id = v_pid AND x.kind = 'point' ORDER BY x.created_at DESC LIMIT 1;
  END IF;
  FOR v_e IN
    SELECT q.id, q.txt, q.at FROM (
      SELECT m.id, public._clarify_row_text(m) AS txt, m.created_at AS at FROM public.chat_messages m
       WHERE m.id = ANY (COALESCE(v_ids, '{}')) AND m.deleted_at IS NULL
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, p_d.owner_id), 'infinity'::timestamptz)
      UNION ALL
      SELECT l.id, l.text, s.created_at FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
       WHERE l.id = ANY (COALESCE(v_ids, '{}')) AND s.owner_id = p_d.owner_id AND s.expires_at > now()) q
     WHERE q.txt IS NOT NULL ORDER BY q.at DESC, q.id LIMIT 100
  LOOP
    EXIT WHEN v_chars + char_length(v_e.txt) > 40000;
    v_chars := v_chars + char_length(v_e.txt);
    v_rows := jsonb_build_array(jsonb_build_object('id', v_e.id, 'text', v_e.txt,
                'who', CASE WHEN public._clarify_line_text(v_e.id::text, p_d.owner_id, p_d) IS NOT NULL THEN 'owner' ELSE 'other' END)) || v_rows; -- oldest first
  END LOOP;
  -- the owner's own earlier replies in this thread
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(m.body, 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_own
    FROM public.chat_messages m WHERE m.thread_root_id = p_d.thread_root_id AND m.author_id = p_d.owner_id AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL;
  RETURN jsonb_build_object('point', v_point, 'story', v_story, 'doc', v_doc, 'rows', v_rows, 'owner_lines', v_own,
    'usable', (v_point IS NOT NULL OR v_story IS NOT NULL OR jsonb_array_length(v_rows) > 0 OR jsonb_array_length(v_own) > 0
               OR jsonb_array_length(COALESCE(v_doc -> 'stories', '[]'::jsonb)) > 0)
              AND CASE v_place WHEN 'A' THEN v_point IS NOT NULL WHEN 'B' THEN v_point IS NOT NULL -- P1632 r16: the thing the question is about must still be there
                               WHEN 'C' THEN v_doc IS NOT NULL WHEN 'D' THEN v_story IS NOT NULL WHEN 'E' THEN v_story IS NOT NULL ELSE true END); -- P1632 r16
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_context(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_guess_begin(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d     public.clarify_drafts;
  v_ctx   jsonb;
  v_usd   numeric;
  v_spend uuid;
  v_ids   uuid[]; -- P1632 r16
  v_lock  uuid[]; -- P1632 r16
  v_refs  text[]; -- P1632 r16
BEGIN
  -- P1632 r16: the same order as _clarify_begin: read the draft unlocked, lock the rows read, take the context lock, then lock the draft
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632 r16
  IF NOT FOUND OR v_d.run_kind IS DISTINCT FROM 'guess' OR v_d.guess_state IS NULL THEN
    RETURN jsonb_build_object('status', 'gone'); -- superseded, or already answered
  END IF;
  v_ctx := public._clarify_guess_context(v_d); -- P1632 r16
  v_ids := ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(COALESCE(v_ctx -> 'rows', '[]') || COALESCE(v_ctx -> 'owner_lines', '[]')) e -- P1632 r16
                  WHERE EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = (e ->> 'id')::uuid)); -- P1632 r16: chat rows; a file's lines are the owner's own
  -- P1632 r16: one lock pass over every chat row read, FOR SHARE SKIP LOCKED: a row an erase or an edit holds makes this run wait (busy), never read
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_lock FROM ( -- P1632 r16
    SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_ids) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q; -- P1632 r16
  IF cardinality(v_lock) < cardinality(v_ids) THEN -- P1632 r16
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1632 r16: the question stays; the guess stays queued
  END IF; -- P1632 r16
  -- P1632 r16: erasure takes this lock exclusively before it scrubs derived work; TRY, never wait
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN -- P1632 r16
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1632 r16
  END IF; -- P1632 r16
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE; -- P1632 r16: again, locked: an answer or an erase may have ended it
  IF NOT FOUND OR v_d.run_kind IS DISTINCT FROM 'guess' OR v_d.guess_state IS NULL THEN -- P1632 r16
    RETURN jsonb_build_object('status', 'gone'); -- P1632 r16
  END IF; -- P1632 r16
  IF v_d.guess_state = 'running' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_ctx := public._clarify_guess_context(v_d); -- P1632 r16: again, now the rows are held: an edit or an erase may have changed them
  -- P1632 r16: every person whose words are in this run: erasing any of them reaches it (_clarify_erase_person finds drafts by derived_refs)
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1632 r16
    SELECT public._chat_author_ref(m.author_id) AS ref FROM public.chat_messages m -- P1632 r16
     WHERE m.id = ANY (ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(COALESCE(v_ctx -> 'rows', '[]') || COALESCE(v_ctx -> 'owner_lines', '[]')) e) ) -- P1632 r16
    UNION SELECT public._chat_author_ref(v_d.owner_id) -- P1632 r16
    UNION SELECT unnest(b.derived_refs) FROM public.clarify_drafts b WHERE b.id = v_d.basis_draft_id AND b.owner_id = v_d.owner_id) r; -- P1632 r16: the press the point came from
  IF NOT (v_ctx ->> 'usable')::boolean THEN
    PERFORM public._clarify_guess_end(v_d.thread_root_id, v_d.owner_id); -- the context is gone since: asked as before
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN -- over the cap: the question stays, without guesses
    UPDATE public.clarify_drafts d SET guess_state = NULL, updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_drafts d SET guess_state = 'running', spend_id = v_spend, updated_at = now(),
         derived_refs = ARRAY(SELECT DISTINCT x FROM unnest(d.derived_refs || COALESCE(v_refs, '{}')) x), -- P1632 r16
         guess_context = ARRAY(SELECT e ->> 'id' FROM jsonb_array_elements(v_ctx -> 'rows') e)
   WHERE d.id = p_draft;
  RETURN jsonb_build_object('status', 'run', 'kind', 'guess', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd,
                            'target', v_d.guess_for, 'place', v_d.guess_place, 'context', v_ctx - 'usable');
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_begin(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_erase_person(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref    text := public._chat_author_ref(p_uid);
  v_points uuid[];
  v_found  boolean; -- P1733 r4
BEGIN
  PERFORM 1 FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] ORDER BY d.id FOR UPDATE;
  v_found := FOUND; -- P1733 r4
  -- P1733: a topic set that read the erased person's words goes whole (its labels and quotes are made from them), and so do the erased person's own sets;
  -- P1733 r4: after the draft lock above, so a press that was finishing (it holds its draft) has committed its set and this statement sees it; the sets are
  -- then locked before their spend rows, the order a "Show 5 more" completion takes them in
  PERFORM 1 FROM public.clarify_topic_sets ts WHERE ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid ORDER BY ts.id FOR UPDATE; -- P1733 r4
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1733: an in-flight "Show 5 more" is charged in full
   WHERE s.state = 'reserved' AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts WHERE (ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid) AND ts.more_state = 'running'); -- P1733
  DELETE FROM public.clarify_topic_sets ts WHERE ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid; -- P1733
  -- P1632: the erased person's own files, pasted conversations and story starts (also gone with their Mirror; explicit, so no copy depends on the order of an erase)
  DELETE FROM public.clarify_sources cs WHERE cs.owner_id = p_uid; -- P1632
  DELETE FROM public.clarify_thread_starts ts WHERE ts.owner_id = p_uid; -- P1632
  IF NOT v_found THEN -- P1733 r4
    RETURN;
  END IF;
  -- P1632 r16: a guess run that read the erased person's words ends: one already sent is charged in full, its stored guesses go (model text made from
  -- those words), and the question stays as it was (a start row of places B, C and D goes). Its late result then finds no running guess and is thrown away.
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1632 r16
   WHERE s.state = 'reserved' AND s.id IN (SELECT d.spend_id FROM public.clarify_drafts d -- P1632 r16
                                           WHERE d.derived_refs @> ARRAY[v_ref] AND d.run_kind = 'guess' AND d.guess_state = 'running' AND d.spend_id IS NOT NULL); -- P1632 r16
  DELETE FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] AND d.run_kind = 'guess' AND d.guess_place IN ('B', 'C', 'D'); -- P1632 r16
  UPDATE public.clarify_drafts d SET state = 'ask', run_kind = NULL, guess_state = NULL, guesses = NULL, spend_id = NULL, guess_context = '{}', -- P1632 r16
         offer_kind = CASE WHEN d.kind = 'story' THEN 'reason' ELSE 'takeaway' END, updated_at = now() -- P1632 r16
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.run_kind = 'guess'; -- P1632 r16
  -- a refused draft's suggestions are model text made from the erased person's words: cleared on every draft that is not in flight (an in-flight draft is failed and cleared below) -- P1631 erase scoped
  UPDATE public.clarify_drafts d SET suggestions = NULL -- P1631 erase scoped
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.suggestions IS NOT NULL AND d.state NOT IN ('queued', 'running'); -- P1631 erase scoped
  -- a draft that read the erased person's words keeps its state and point (the point is its author's sentence): only the ref leaves it, so the statements below see only drafts whose run is in flight -- P1631 erase keeps held points
  -- P1722 S7: except a draft behind a PUBLIC point. That point stays readable (public-point erasure rule), but anyone can read it, so the draft shows as erased and the ref stays for the statements below
  UPDATE public.clarify_drafts d SET derived_refs = array_remove(d.derived_refs, v_ref) -- P1631 erase keeps held points
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.state NOT IN ('queued', 'running') -- P1631 erase keeps held points
     AND NOT EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility); -- P1722 S7
  SELECT COALESCE(array_agg(d.point_id), '{}') INTO v_points
    FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] AND d.point_id IS NOT NULL;
  -- a run in flight is dead: its reservation is charged in full (the model may have been called), as the sweep does; the run's late completion settles nothing twice -- P1631
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1631
   WHERE s.state = 'reserved' AND s.id IN (SELECT d.spend_id FROM public.clarify_drafts d -- P1631
                                           WHERE d.derived_refs @> ARRAY[v_ref] AND d.state = 'running' AND d.spend_id IS NOT NULL); -- P1631
  UPDATE public.clarify_drafts d
     SET state = 'failed', error_code = 'erased',
         point_id = CASE WHEN EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility) THEN d.point_id END, -- P1722 S7: the pointer to a public point stays (the letter guards read it)
         suggestions = NULL, cited = NULL,
         derived_refs = '{}', sent_ids = '{}', updated_at = now()
   WHERE d.derived_refs @> ARRAY[v_ref];
  DELETE FROM public.points p WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility; -- P1631 r2: whoever holds a position on it, it is derived from the erased words; positions go with it
END;
$$;

