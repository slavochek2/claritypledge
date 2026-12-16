-- client-safe: new columns are only added; every function keeps its name, arguments and grants. A question that today shows state 'ask' may now first be a
--   queued guess run (run_kind 'guess'); today's client shows it as a running draft. The new client reads guesses (fix15.md contract).
-- depends on 20261204130001_p1632_merge_p1775_round_2.sql (P1775 rounds up to 20261204130000 must ship first or with this).
-- diffed against: 20261204130001_p1632_merge_p1775_round_2.sql; bodies copied from 20261203163133 (_clarify_begin_run), 20261203170908 (_clarify_complete_run),
--   20261204040321 (_clarify_thread_mode, clarify_start_story, get_clarify_thread), 20261204120001 (_clarify_story_message), 20261203163111 (_clarify_story_plan).
--   TEST checked first (2026-12-04 ~12:00 UTC): newest version 20261204130001; none of these bodies was redefined by P1775.
-- existing function redefined: _clarify_begin_run, _clarify_complete_run, _clarify_thread_mode, _clarify_story_message, clarify_start_story, get_clarify_thread, _clarify_story_plan
-- new function (internal): _clarify_guess_context, _clarify_guess_quotes, _clarify_guess_end, _clarify_guess_begin, _clarify_guess_complete, _clarify_drafts_guess (trigger)
-- new function (client): clarify_guess_pick
-- Migration: P1632 round 15, founder decision 26: where the Mirror would ask an open question, a guess run first reads the context and drafts, offers up to 3
--   guesses, or asks as before. A changed line carries "P1632 r15". Version picked by hand: the real time (about 12:00 UTC) sorts before 20261204130001.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- 1. storage ------------------------------------------------------------------------------------------------------------------------------------

ALTER TABLE public.clarify_drafts
  ADD COLUMN IF NOT EXISTS run_kind text CHECK (run_kind IS NULL OR run_kind = 'guess'), -- a guess run, not a draft run
  ADD COLUMN IF NOT EXISTS guess_for text CHECK (guess_for IS NULL OR guess_for IN ('story', 'point')), -- what the answer becomes
  ADD COLUMN IF NOT EXISTS guess_place text CHECK (guess_place IS NULL OR guess_place IN ('A', 'B', 'C', 'D', 'E')), -- where the question was; set once, so a row is guessed for once
  ADD COLUMN IF NOT EXISTS guesses jsonb CHECK (guesses IS NULL OR (jsonb_typeof(guesses) = 'array' AND jsonb_array_length(guesses) BETWEEN 1 AND 3)),
  ADD COLUMN IF NOT EXISTS guess_picked smallint CHECK (guess_picked IS NULL OR guess_picked BETWEEN 0 AND 2), -- this draft was made from that guess
  ADD COLUMN IF NOT EXISTS guess_context text[] NOT NULL DEFAULT '{}', -- server only: the row ids the guess run read
  -- the guess run's own progress. The row's state stays the question's ('ask'), so the question shows at once, the owner may answer at once,
  -- and nothing that checks for a queued or running draft ever waits on a guess
  ADD COLUMN IF NOT EXISTS guess_state text CHECK (guess_state IS NULL OR guess_state IN ('queued', 'running'));
ALTER TABLE public.clarify_drafts DROP CONSTRAINT IF EXISTS clarify_drafts_state_check;
ALTER TABLE public.clarify_drafts ADD CONSTRAINT clarify_drafts_state_check
  CHECK (state IN ('queued', 'running', 'done', 'refused', 'failed', 'capped', 'ticks', 'ask', 'guesses'));
GRANT SELECT (run_kind, guess_for, guess_place, guesses, guess_picked, guess_state) ON public.clarify_drafts TO authenticated;

-- 2. what a guess run reads ----------------------------------------------------------------------------------------------------------------------

-- Everything the guess may read, built here only, every row checked again now: {point, story, doc, rows:[{id,text,who}], owner_lines:[{id,text}], usable}.
-- 'who' is 'owner' only for a line _clarify_line_text proves is the owner's; every other line is 'other' (model input only, never stored as the owner's).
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
    'usable', v_point IS NOT NULL OR v_story IS NOT NULL OR jsonb_array_length(v_rows) > 0 OR jsonb_array_length(v_own) > 0
              OR jsonb_array_length(COALESCE(v_doc -> 'stories', '[]'::jsonb)) > 0);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_context(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- Whether a guess quotes another person: 8 or more words in a row shared with any 'other' row (lowercase, punctuation ignored), or a speaker label.
CREATE OR REPLACE FUNCTION public._clarify_guess_quotes(p_guess text, p_rows jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  WITH g AS (SELECT regexp_split_to_array(btrim(regexp_replace(lower(p_guess), '[^[:alnum:]]+', ' ', 'g')), ' ') AS w),
       grams AS (SELECT array_to_string(g.w[i:i + 7], ' ') AS k FROM g, generate_series(1, GREATEST(cardinality(g.w) - 7, 0)) i)
  SELECT public._clarify_has_label(p_guess)
      OR EXISTS (SELECT 1 FROM grams, jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
                  WHERE r ->> 'who' = 'other'
                    AND (' ' || btrim(regexp_replace(lower(r ->> 'text'), '[^[:alnum:]]+', ' ', 'g')) || ' ') LIKE '% ' || grams.k || ' %');
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_quotes(text, jsonb) FROM PUBLIC, anon, authenticated;

-- Places A and E: a row that becomes an open question ('ask') gets a guess run when it has context and the owner is verified. The row stays 'ask'
-- (guess_state carries the run), so the question shows and may be answered at once. guess_place is set once, so a row is guessed for once.
-- Any other draft of the owner's becoming queued (a press, a tick, an answer) supersedes the owner's waiting or running guess runs.
CREATE OR REPLACE FUNCTION public._clarify_drafts_guess()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.run_kind = 'guess' THEN
    NEW.is_press := false; -- a guess run is never a press (clarify_drafts_mark_press runs first)
  END IF;
  IF NEW.state = 'ask' AND NEW.guess_place IS NULL AND NEW.run_kind IS NULL AND NOT NEW.waiting
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'ask' OR OLD.waiting)
     AND public._clarify_verified(NEW.owner_id) THEN
    NEW.guess_place := CASE WHEN NEW.kind = 'story' THEN 'A' ELSE 'E' END;
    IF (public._clarify_guess_context(NEW) ->> 'usable')::boolean THEN
      NEW.run_kind := 'guess';
      NEW.guess_state := 'queued';
      NEW.guess_for := NEW.kind;
      NEW.spend_id := NULL;
      NEW.is_press := false;
    ELSE
      NEW.guess_place := NULL; -- no context: asked as before
    END IF;
  END IF;
  IF NEW.state = 'queued' AND NEW.run_kind IS NULL AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'queued') THEN
    PERFORM public._clarify_guess_end(NULL, NEW.owner_id, NEW.id); -- the owner moved on: cancel guess runs still waiting or running
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_drafts_guess() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clarify_drafts_zguess ON public.clarify_drafts; -- "z": after clarify_drafts_mark_press, so is_press stays false for a guess
CREATE TRIGGER clarify_drafts_zguess BEFORE INSERT OR UPDATE OF state, waiting ON public.clarify_drafts FOR EACH ROW EXECUTE FUNCTION public._clarify_drafts_guess();

-- Ends guess runs. With p_root: the owner answered in that thread (typed, ticked or picked): every guess row there ends. Without p_root: the owner
-- moved on elsewhere: only runs still queued or running end. A run not yet sent holds no reservation; one already sent is charged in full, as the sweep
-- does, and its late result is thrown away (_clarify_guess_complete finds guess_state no longer 'running').
-- A question of place A or E stays today's question ('ask'); a start row of B, C or D goes.
CREATE OR REPLACE FUNCTION public._clarify_guess_end(p_root uuid, p_owner uuid, p_except uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_g public.clarify_drafts;
BEGIN
  FOR v_g IN SELECT d.* FROM public.clarify_drafts d
              WHERE d.owner_id = p_owner AND d.run_kind = 'guess' AND d.id IS DISTINCT FROM p_except
                AND (d.thread_root_id = p_root OR (p_root IS NULL AND d.guess_state IS NOT NULL))
              FOR UPDATE LOOP
    IF v_g.guess_state = 'running' AND v_g.spend_id IS NOT NULL THEN
      UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() WHERE s.id = v_g.spend_id AND s.state = 'reserved';
    END IF;
    IF v_g.guess_place IN ('B', 'C', 'D') THEN
      DELETE FROM public.clarify_drafts d WHERE d.id = v_g.id;
    ELSE
      UPDATE public.clarify_drafts d SET state = 'ask', run_kind = NULL, guess_state = NULL, guesses = NULL, spend_id = NULL,
             offer_kind = CASE WHEN d.kind = 'story' THEN 'reason' ELSE 'takeaway' END, updated_at = now()
       WHERE d.id = v_g.id;
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_end(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 3. the run (reached through _clarify_begin_run and _clarify_complete_run) --------------------------------------------------------------------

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
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR v_d.run_kind IS DISTINCT FROM 'guess' OR v_d.guess_state IS NULL THEN
    RETURN jsonb_build_object('status', 'gone'); -- superseded, or already answered
  END IF;
  IF v_d.guess_state = 'running' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_ctx := public._clarify_guess_context(v_d);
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
         guess_context = ARRAY(SELECT e ->> 'id' FROM jsonb_array_elements(v_ctx -> 'rows') e)
   WHERE d.id = p_draft;
  RETURN jsonb_build_object('status', 'run', 'kind', 'guess', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd,
                            'target', v_d.guess_for, 'place', v_d.guess_place, 'context', v_ctx - 'usable');
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_begin(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_guess_complete(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_charge numeric := COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run));
  v_ctx    jsonb;
  v_dec    text := CASE WHEN jsonb_typeof(p_result) = 'object' THEN p_result ->> 'decision' END;
  v_keep   jsonb := '[]'::jsonb;
  v_drop   integer := 0;
  v_g      jsonb;
  v_txt    text;
  v_own    uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR v_d.run_kind IS DISTINCT FROM 'guess' OR v_d.guess_state IS DISTINCT FROM 'running' OR v_d.spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, v_charge); -- a no-op when the cancel already settled it
    END IF;
    RETURN jsonb_build_object('status', 'gone'); -- a late result: thrown away, never stored over the owner's answer
  END IF;
  PERFORM public._mirror_settle(p_run, v_charge);
  v_ctx := public._clarify_guess_context(v_d);
  IF v_dec = 'guesses' AND jsonb_typeof(p_result -> 'guesses') = 'array' THEN
    FOR v_g IN SELECT e FROM jsonb_array_elements(p_result -> 'guesses') e LOOP
      v_txt := CASE WHEN jsonb_typeof(v_g) = 'string' THEN NULLIF(btrim(left(v_g #>> '{}', 300)), '') END;
      IF v_txt IS NULL OR public._clarify_guess_quotes(v_txt, v_ctx -> 'rows') OR jsonb_array_length(v_keep) >= 3 THEN
        v_drop := v_drop + 1;
      ELSE
        v_keep := v_keep || to_jsonb(v_txt);
      END IF;
    END LOOP;
    IF jsonb_array_length(v_keep) > 0 THEN
      UPDATE public.clarify_drafts d SET state = 'guesses', guess_state = NULL, guesses = v_keep, updated_at = now() WHERE d.id = v_d.id;
      RETURN jsonb_build_object('status', 'guesses', 'draft_id', v_d.id, 'guesses', v_keep, 'dropped', v_drop);
    END IF;
  ELSIF v_dec = 'draft' AND v_d.guess_for = 'story' AND v_d.guess_place IN ('A', 'E')
        AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts x WHERE x.owner_id = v_d.owner_id AND x.state IN ('queued', 'running')) THEN
    v_own := ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_ctx -> 'rows') e WHERE e ->> 'who' = 'owner');
    IF cardinality(v_own) > 0 THEN -- a story from the owner's own lines only: an ordinary story run on this row
      UPDATE public.clarify_drafts d SET state = 'queued', run_kind = NULL, guess_state = NULL, guesses = NULL, owner_line_ids = v_own, spend_id = NULL,
             started_at = NULL, offer_kind = NULL, updated_at = now() WHERE d.id = v_d.id;
      RETURN jsonb_build_object('status', 'queued', 'draft_id', v_d.id);
    END IF;
  END IF;
  -- 'ask', a 'draft' that cannot be one, nothing left after the checks, or a bad answer: the question stays, without guesses
  UPDATE public.clarify_drafts d SET guess_state = NULL, guesses = NULL, updated_at = now() WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'ask', 'draft_id', v_d.id, 'dropped', v_drop);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_complete(uuid, jsonb, numeric, uuid) FROM PUBLIC, anon, authenticated;

-- 4. picking a guess (owner only) -----------------------------------------------------------------------------------------------------------------

-- Does exactly what typing that text as the answer does, and marks the draft it makes with the guess's number.
CREATE OR REPLACE FUNCTION public.clarify_guess_pick(p_draft uuid, p_index integer, p_text text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_d    public.clarify_drafts;
  v_text text;
  v_mode text;
  v_res  jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'guesses' OR v_d.run_kind IS DISTINCT FROM 'guess' THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'not_guesses');
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts x WHERE x.thread_root_id = v_d.thread_root_id AND x.owner_id = v_uid AND NOT x.waiting AND x.id <> v_d.id
              AND (x.created_at, x.id) > (v_d.created_at, v_d.id)) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  IF p_index IS NULL OR p_index < 0 OR p_index >= jsonb_array_length(v_d.guesses) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'bad_index');
  END IF;
  v_text := NULLIF(btrim(COALESCE(p_text, v_d.guesses ->> p_index)), '');
  IF v_text IS NULL OR char_length(v_text) > 10000 THEN
    RAISE EXCEPTION 'clarify: bad message' USING ERRCODE = '22023';
  END IF;
  v_mode := public._clarify_thread_mode(v_d.thread_root_id, v_uid); -- the guess row reads as its question; _clarify_story_message ends it
  v_res := public._clarify_story_message(v_uid, v_d.thread_root_id, v_text, v_mode);
  IF v_res ->> 'status' = 'started' THEN
    UPDATE public.clarify_drafts d SET guess_picked = p_index WHERE d.id = (v_res ->> 'draft_id')::uuid;
  END IF;
  RETURN v_res;
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_guess_pick(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_guess_pick(uuid, integer, text) TO authenticated;

-- 5. existing functions, copied, changed lines marked "P1632 r15" -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
  v_rd  public.clarify_drafts; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632
  IF v_rd.run_kind = 'guess' THEN -- P1632 r15
    RETURN public._clarify_guess_begin(p_draft); -- P1632 r15
  END IF; -- P1632 r15
  -- P1733 r4: a pick is routed by the draft's own mark, not by its topic still existing: _clarify_begin_topic fails it source_gone when the topic is gone
  -- (erasure deleted the set), so a pick never falls through to an ordinary draft on the current window
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_draft AND d.topic_pick) -- P1733 r4
     OR EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    v_out := public._clarify_begin_topic(p_draft); -- P1733 r5
  ELSE -- P1733 r5
    IF v_rd.kind = 'story' THEN -- P1632
      v_out := public._clarify_story_begin(p_draft); -- P1632
    ELSIF EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = v_rd.source_file_id AND s.kind = 'file') -- P1632: a paste is split inside _clarify_begin
       OR (v_rd.source_file_id IS NULL AND v_rd.is_press AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = v_rd.thread_root_id AND r.forward_snapshot ? 'file_expired')) THEN -- P1632: an expired file's press never reads anything else
      v_out := public._clarify_begin_file(p_draft); -- P1632
    ELSE -- P1632
      v_out := public._clarify_begin(p_draft);
    END IF; -- P1632
    IF v_out ->> 'status' = 'run' AND COALESCE(v_rd.is_press, false) THEN -- P1632: read once, above
      v_out := v_out || jsonb_build_object('want_topics', true);
      IF public._clarify_verified(v_rd.owner_id) THEN -- P1632: an unverified account is offered no story
        v_out := v_out || jsonb_build_object('want_reasons', true); -- P1632
      END IF; -- P1632
    END IF;
  END IF; -- P1733 r5
  -- P1733 r4: an abandoned "Show 5 more" of this owner is settled at their next press too, not only at their next "Show 5 more".
  -- P1733 r5: after the begin, which holds the draft: drafts, then sets, then spend rows, the order erasure takes them in
  PERFORM public._clarify_topics_sweep(d.owner_id) FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1733 r5
  RETURN v_out;
END;
$function$;
;

CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out  jsonb;
  v_conv uuid;
  v_root uuid;
  v_rd   public.clarify_drafts; -- P1632
  v_ids  uuid[] := '{}'; -- P1632
  v_plan jsonb; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632: no lock, the kind never changes
  IF v_rd.run_kind = 'guess' THEN -- P1632 r15
    RETURN public._clarify_guess_complete(p_draft, p_result, p_usd, p_run); -- P1632 r15
  END IF; -- P1632 r15
  IF v_rd.kind = 'story' THEN -- P1632
    RETURN public._clarify_story_complete(p_draft, p_result, p_usd, p_run); -- P1632
  END IF; -- P1632
  IF p_topics IS NOT NULL THEN -- P1733 r9: only a run that may store a set inserts rows referencing the Mirror conversation
    SELECT d.mirror_conversation_id, d.thread_root_id INTO v_conv, v_root FROM public.clarify_drafts d WHERE d.id = p_draft; -- no lock: read only to name the rows
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9: before _clarify_complete locks the draft
  END IF;
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
      v_out := v_out || jsonb_build_object('topics_error', SQLSTATE); -- P1733 r4: the edge function logs this code; the draft is unaffected
    END;
  END IF;
  -- P1632: the plan for the other half. Reasons come from the topic the draft is about: the picked topic's stored ones, or a press's drafted topic, else the first topic that has any.
  IF v_out ->> 'status' IN ('done', 'refused') AND ( -- P1632
       (v_rd.topic_pick AND EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets ts ON ts.id = t.set_id WHERE t.draft_id = p_draft AND ts.has_reasons)) -- P1632 r1: only when the run asked for reasons
       OR (v_rd.is_press AND NOT v_rd.topic_pick AND (EXISTS (SELECT 1 FROM public.clarify_thread_starts st WHERE st.root_id = v_rd.thread_root_id) -- P1632 r1: a thread started by the new screen
           OR (jsonb_typeof(p_topics) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_topics) = 'array' THEN p_topics ELSE '[]'::jsonb END) e -- P1632 r1
                WHERE jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'reason_row_ids') = 'array'))))) THEN -- P1632 r1: the edge function of before this spec sends no such list: nothing new is planned
    BEGIN -- P1632
      IF v_rd.topic_pick THEN -- P1632
        SELECT t.reason_ids INTO v_ids FROM public.clarify_topics t WHERE t.draft_id = p_draft LIMIT 1; -- P1632
      ELSIF jsonb_typeof(p_topics) = 'array' THEN -- P1632
        SELECT ARRAY(SELECT CASE WHEN jsonb_typeof(r) = 'string' AND (r #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r #>> '{}')::uuid END -- P1632
                       FROM jsonb_array_elements(x.e -> 'reason_row_ids') r) INTO v_ids -- P1632
          FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) -- P1632
         WHERE jsonb_typeof(x.e) = 'object' AND jsonb_typeof(x.e -> 'reason_row_ids') = 'array' -- P1632
           AND (COALESCE(x.e -> 'drafted' = 'true'::jsonb, false) -- P1632: a drafted topic without reasons means none: another topic's reason is not this point's
                OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) z WHERE jsonb_typeof(z) = 'object' AND z -> 'drafted' = 'true'::jsonb)) -- P1632
         ORDER BY jsonb_array_length(x.e -> 'reason_row_ids') = 0, x.o LIMIT 1; -- P1632
      END IF; -- P1632
      v_ids := ARRAY(SELECT u FROM unnest(COALESCE(v_ids, '{}')) WITH ORDINALITY AS q(u, o) -- P1632: only rows this run read and kept
                      WHERE u IS NOT NULL AND u = ANY (COALESCE((SELECT d.sent_ids FROM public.clarify_drafts d WHERE d.id = p_draft), '{}')) AND (p_kept IS NULL OR u = ANY (p_kept)) ORDER BY o); -- P1632
      v_plan := public._clarify_story_plan(p_draft, v_ids); -- P1632
      v_out := v_out || jsonb_build_object('found_point', v_plan -> 'found_point', 'found_story', v_plan -> 'found_story', -- P1632
                                           'next_draft_id', v_plan -> 'next_draft_id', 'next_state', v_plan -> 'next_state'); -- P1632
    EXCEPTION WHEN OTHERS THEN -- P1632: the paid draft is never lost to its other half
      RAISE WARNING 'clarify story plan: failed (%)', SQLSTATE; -- P1632
      v_out := v_out || jsonb_build_object('plan_error', SQLSTATE); -- P1632
    END; -- P1632
  END IF; -- P1632
  RETURN v_out;
END;
$function$;
;

CREATE OR REPLACE FUNCTION public._clarify_thread_mode(p_root uuid, p_owner uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_l public.clarify_drafts;
  v_t public.clarify_thread_starts;
BEGIN
  SELECT d.* INTO v_l FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_root AND d.owner_id = p_owner AND NOT d.waiting ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN
    SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_root AND t.owner_id = p_owner;
    IF public._clarify_existing_story(p_root, p_owner) IS NOT NULL THEN RETURN 'existing_story'; END IF; -- P1632 ts: nothing is drafted here
    RETURN CASE WHEN v_t.start_kind IN ('for_point', 'for_doc') THEN 'story_new' WHEN v_t.start_kind = 'story' THEN 'story_first' WHEN v_t.start_kind = 'for_story' THEN 'point_new' ELSE 'point' END;
  END IF;
  IF v_l.run_kind = 'guess' THEN -- P1632 r15: a guess run reads as the question it stands for, whatever its state, so the box and its limit stay
    RETURN CASE v_l.guess_place WHEN 'A' THEN 'ask_reason' WHEN 'B' THEN 'story_new' WHEN 'C' THEN 'story_new' WHEN 'D' THEN 'point_new' ELSE 'ask_takeaway' END; -- P1632 r15
  END IF; -- P1632 r15
  IF v_l.kind = 'story' THEN
    IF v_l.state = 'ask' THEN RETURN 'ask_reason'; END IF;
    IF v_l.state = 'ticks' THEN RETURN 'ticks'; END IF;
    IF v_l.story_published_at IS NOT NULL THEN RETURN 'point'; END IF;
    RETURN 'story';
  END IF;
  IF v_l.kind = 'point' AND v_l.state = 'ask' THEN
    RETURN 'ask_takeaway';
  END IF;
  RETURN 'point';
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_thread_mode(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_story_message(p_uid uuid, p_root uuid, p_text text, p_mode text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_l      public.clarify_drafts;
  v_t      public.clarify_thread_starts;
  v_msg    public.chat_messages;
  v_conv   uuid;
  v_id     uuid;
  v_noanchor boolean := false;
  v_ps     jsonb;
  v_vis    text;
  v_reply  text := p_text;
  v_src    uuid;
  v_ticks  uuid[] := '{}';
  v_state  text := 'queued';
  v_list   boolean := false; -- P1632 r1: the question answered was a tick list
  v_other  uuid[]; -- P1632 r1
BEGIN
  IF p_mode = 'existing_story' THEN -- P1632 ts: refused before anything is posted or drafted; the words stay in the box
    RETURN jsonb_build_object('status', 'refused', 'code', 'existing_story', 'story_id', public._clarify_existing_story(p_root, p_uid)); -- P1632 ts
  END IF; -- P1632 ts
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = p_uid AND d.state IN ('queued', 'running')
              AND NOT (d.thread_root_id = p_root AND d.run_kind IS NOT DISTINCT FROM 'guess')) THEN -- P1632 r15: this thread's own guess run does not make the owner busy
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  PERFORM public._clarify_guess_end(p_root, p_uid); -- P1632 r15: the owner's answer ends this thread's guess run; the question it stood for takes the answer
  SELECT d.* INTO v_l FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_root AND d.owner_id = p_uid AND NOT d.waiting ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  SELECT r.conversation_id INTO v_conv FROM public.chat_messages r WHERE r.id = p_root AND r.deleted_at IS NULL;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  SELECT true INTO v_noanchor FROM public.chat_messages r WHERE r.id = p_root AND r.kind = 'clarify' AND r.forwarded_from_message_id IS NULL;
  v_noanchor := COALESCE(v_noanchor, false);
  v_msg := public.send_chat_message(v_conv, left(p_text, 4000), NULL, p_root);

  -- an answer that is a pasted conversation follows the file rules (spec section 4): the named owner's lines, or a tick list. A correction follows the same rules. -- P1632 r1
  IF p_mode IN ('story_new', 'ask_reason', 'ticks', 'story', 'story_first') AND public._clarify_has_label(p_text) THEN -- P1632 r1; P1632 r13: Share a Story too
    v_src := public._clarify_source_make(p_uid, p_root, 'paste', NULL, p_text, false, NULL, v_msg.id);
    v_reply := CASE WHEN v_src IS NULL THEN p_text END; -- P1632 r1: a labelled text is never one line of the owner's; with no words in it, it is the owner's own message
  END IF;
  IF v_src IS NOT NULL THEN
    v_ticks := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
    v_state := 'ticks';
  END IF;

  IF p_mode = 'story_first' AND v_src IS NOT NULL THEN -- P1632 r13: a pasted conversation to Share a Story is the story's tick list at once (spec section 4); no point press reads it
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, visibility, owes_takeaway, public_warning_needed) -- P1632 r13
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, 'story', v_reply, 'public', true, true) -- P1632 r13: public as Share a Story's other stories; no point was found, so Publish asks what they took from it
    RETURNING id INTO v_id; -- P1632 r13
  ELSIF p_mode IN ('story_first', 'point_new') THEN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, CASE WHEN p_mode = 'point_new' THEN left(p_text, 500) END, p_text)
    RETURNING id INTO v_id;
    PERFORM public._clarify_apply_start(v_id);
  ELSIF p_mode = 'story_new' THEN
    SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_root AND t.owner_id = p_uid;
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, link_point_id, doc_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, 'story', v_reply, v_t.partner_point_id, v_t.doc_id, true)
    RETURNING id INTO v_id;
    -- the partner fixes the visibility from the start; a partner that is gone leaves a private draft with the normal switch
    SELECT d.* INTO v_l FROM public.clarify_drafts d WHERE d.id = v_id;
    v_ps := public._clarify_partner_state(v_l);
    IF (v_ps ->> 'has')::boolean AND NOT (v_ps ->> 'gone')::boolean THEN
      UPDATE public.clarify_drafts d SET visibility = v_ps ->> 'vis', visibility_locked = true WHERE d.id = v_id;
    ELSE
      UPDATE public.clarify_drafts d SET visibility = 'private', visibility_locked = false WHERE d.id = v_id;
    END IF;
  ELSIF p_mode = 'ask_takeaway' THEN
    -- the answer always makes a point draft, as an instruction does today; the story it follows fixes the visibility
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text, refine_target_id,
                                       link_story_id, visibility, visibility_locked, basis_draft_id)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, left(p_text, 500), p_text, NULL,
            v_l.link_story_id, v_l.visibility, v_l.visibility_locked, v_l.basis_draft_id)
    RETURNING id INTO v_id;
    UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_root AND s.owner_id = p_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632 r1: in a file's thread the run reads the file, as clarify_message does
     WHERE d.id = v_id; -- P1632 r1
    DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id; -- the question is answered
  ELSIF p_mode = 'story' THEN
    -- a correction: a new card, and the old one reads "Earlier version"; what the earlier corrections added is kept (they are lines of the next run)
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id, prior_draft_id,
                                       owes_takeaway, -- P1632 r1
                                       owner_line_ids, ticked_line_ids, link_point_id, doc_id, visibility, visibility_locked, source_file_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id, v_l.id,
            v_l.owes_takeaway, -- P1632 r1
            v_l.owner_line_ids, v_l.ticked_line_ids, v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, v_l.source_file_id, true)
    RETURNING id INTO v_id;
  ELSE
    -- an answer to a question, or "none of these, here are my own words" on a tick list: a story from the owner's words alone
    v_list := v_l.state = 'ticks' OR cardinality(v_l.plan_lines) > 0; -- P1632 r1: ticking none turns the list into the question and leaves plan_lines
    v_other := public._clarify_other_ticks(v_l.ticked_line_ids, v_l.plan_lines); -- P1632 r1
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id,
                                       prior_draft_id, owner_line_ids, ticked_line_ids, source_file_id, -- P1632 r1: the tick list of a correction, answered with own words, keeps the story it corrects
                                       owes_takeaway, -- P1632 r1
                                       link_point_id, doc_id, visibility, visibility_locked, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id,
            CASE WHEN public._clarify_reply_words(v_l) IS NOT NULL THEN v_l.id ELSE v_l.prior_draft_id END, CASE WHEN v_list THEN ARRAY(SELECT u FROM unnest(v_l.owner_line_ids) WITH ORDINALITY AS q(u, o) WHERE u = ANY (v_other) ORDER BY o) ELSE v_l.owner_line_ids END, -- P1632 r1: "none of these": no line of any list or earlier story, but
            CASE WHEN v_list THEN v_other ELSE v_l.ticked_line_ids END, COALESCE(CASE WHEN NOT v_list AND v_src IS NULL THEN v_l.source_file_id END, (SELECT -- P1632 r1: the lines ticked in another source; a plain question keeps the file it was asked about
 p.source_file_id FROM public.clarify_drafts p WHERE p.id = v_l.prior_draft_id)), -- P1632 r1
            v_l.owes_takeaway, -- P1632 r1
            v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, true)
    RETURNING id INTO v_id;
    IF public._clarify_reply_words(v_l) IS NULL THEN -- P1632 r1
      DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id;
    ELSE -- P1632 r1: the question holds words the owner typed: it stays in the chain, hidden
      UPDATE public.clarify_drafts d SET waiting = true, state = 'failed', error_code = 'erased' WHERE d.id = v_l.id; -- P1632 r1
    END IF; -- P1632 r1
  END IF;
  IF v_src IS NOT NULL THEN
    UPDATE public.clarify_drafts d SET plan_lines = v_ticks, source_file_id = COALESCE(d.source_file_id, v_src), state = v_state, offer_kind = 'ticks' WHERE d.id = v_id; -- P1632 r1
  END IF;
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp(), reply_message_id = v_msg.id WHERE d.id = v_id; -- P1632 r1
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', p_root, 'mirror_conversation_id', v_conv,
                            'kind', CASE WHEN p_mode = 'story_first' AND v_src IS NOT NULL THEN 'story' -- P1632 r13
                                         WHEN p_mode IN ('ask_takeaway', 'story_first', 'point_new') THEN 'point' ELSE 'story' END, 'state', v_state);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_start_story(p_kind text, p_point uuid DEFAULT NULL, p_story uuid DEFAULT NULL, p_doc uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_vis    text := 'public';
  v_locked boolean := false;
  v_act    public.clarify_drafts;
  v_root   public.chat_messages;
  v_sid    uuid;
  v_g      public.clarify_drafts; -- P1632 r15
  v_gid    uuid; -- P1632 r15
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('story', 'for_point', 'for_story', 'for_doc') THEN
    RAISE EXCEPTION 'clarify: bad start' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  -- every id is checked here, at the start, because Clarify's functions skip the normal read rules; Publish checks them again
  IF p_kind = 'for_point' THEN
    IF p_point IS NULL OR NOT public._clarify_can_read_point(p_point, v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    SELECT sp.story_id INTO v_sid FROM public.story_points sp WHERE sp.point_id = p_point AND sp.author_id = v_uid LIMIT 1;
    IF v_sid IS NOT NULL THEN
      -- P1632 ts: a thread of its own shows that story; it drafts nothing, so it needs no verified account and waits for no run. A thread of this point that holds no draft is used again.
      SELECT m.* INTO v_root FROM public.clarify_thread_starts t JOIN public.chat_messages m ON m.id = t.root_id AND m.deleted_at IS NULL -- P1632 ts
       WHERE t.owner_id = v_uid AND t.start_kind = 'for_point' AND t.partner_point_id = p_point -- P1632 ts
         AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.thread_root_id = t.root_id) -- P1632 ts
       ORDER BY t.created_at DESC, t.root_id LIMIT 1; -- P1632 ts
      IF NOT FOUND THEN -- P1632 ts
        v_root := public._clarify_new_root(v_uid, jsonb_build_object('start_kind', p_kind)); -- P1632 ts
        IF v_root.id IS NOT NULL THEN -- P1632 ts: with no Mirror the two ids are null and the story is still named
          INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind, partner_point_id) VALUES (v_root.id, v_uid, p_kind, p_point); -- P1632 ts
        END IF; -- P1632 ts
      END IF; -- P1632 ts
      RETURN jsonb_build_object('status', 'existing_story', 'story_id', v_sid, 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id); -- P1632 ts
    END IF;
    SELECT p.visibility::text INTO v_vis FROM public.points p WHERE p.id = p_point;
    v_locked := true;
  ELSIF p_kind = 'for_story' THEN
    SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story AND s.author_id = v_uid;
    IF v_vis IS NULL THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    IF EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = p_story) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'chat_bound'); -- a story bound to a chat card can never have a second point (P1631)
    END IF;
    IF EXISTS (SELECT 1 FROM public.doc_stories ds WHERE ds.story_id = p_story) THEN
      RETURN jsonb_build_object('status', 'story_in_doc');
    END IF;
    v_locked := true;
  ELSIF p_kind = 'for_doc' THEN
    SELECT c.visibility::text INTO v_vis FROM public.clarity_docs c WHERE c.id = p_doc AND c.owner_id = v_uid;
    IF v_vis IS NULL THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'not_available');
    END IF;
    v_locked := true;
  END IF;
  SELECT d.* INTO v_act FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running') ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'busy', 'thread_root_id', v_act.thread_root_id, 'mirror_conversation_id', v_act.mirror_conversation_id);
  END IF;
  IF NOT public._clarify_verified(v_uid) THEN
    RETURN jsonb_build_object('status', 'unverified');
  END IF;
  v_root := public._clarify_new_root(v_uid, jsonb_build_object('start_kind', p_kind));
  IF v_root.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_mirror');
  END IF;
  INSERT INTO public.clarify_thread_starts (root_id, owner_id, start_kind, partner_point_id, partner_story_id, doc_id)
  VALUES (v_root.id, v_uid, p_kind, CASE WHEN p_kind = 'for_point' THEN p_point END, CASE WHEN p_kind = 'for_story' THEN p_story END, CASE WHEN p_kind = 'for_doc' THEN p_doc END);
  -- P1632 r15: places B, C and D: with context, a guess run comes before the question
  IF p_kind <> 'story' THEN -- P1632 r15
    v_g.owner_id := v_uid; v_g.thread_root_id := v_root.id; v_g.guess_place := CASE p_kind WHEN 'for_point' THEN 'B' WHEN 'for_doc' THEN 'C' ELSE 'D' END; -- P1632 r15
    IF (public._clarify_guess_context(v_g) ->> 'usable')::boolean THEN -- P1632 r15
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, guess_state, run_kind, guess_for, guess_place, -- P1632 r15
                                         link_point_id, link_story_id, doc_id, visibility, visibility_locked, public_warning_needed) -- P1632 r15
      VALUES (v_uid, v_root.conversation_id, v_root.id, v_root.conversation_id, v_root.id, CASE WHEN p_kind = 'for_story' THEN 'point' ELSE 'story' END, 'ask', 'queued', 'guess', -- P1632 r15: the question shows at once
              CASE WHEN p_kind = 'for_story' THEN 'point' ELSE 'story' END, v_g.guess_place, -- P1632 r15
              CASE WHEN p_kind = 'for_point' THEN p_point END, CASE WHEN p_kind = 'for_story' THEN p_story END, CASE WHEN p_kind = 'for_doc' THEN p_doc END, -- P1632 r15
              v_vis, v_locked, true) -- P1632 r15: the partner's visibility, as the story_new path sets it
      RETURNING id INTO v_gid; -- P1632 r15
    END IF; -- P1632 r15
  END IF; -- P1632 r15
  RETURN jsonb_build_object('status', 'started', 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'start_kind', p_kind, 'visibility', v_vis, 'visibility_locked', v_locked,
                            'draft_id', v_gid, 'state', CASE WHEN v_gid IS NOT NULL THEN 'queued' END); -- P1632 r15: a guess run to start
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_clarify_thread(p_thread_root uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'thread_root_id', p_thread_root,
    'drafts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id,
        'state', CASE WHEN (d.state = 'running' AND d.started_at < now() - interval '5 minutes')
                        OR (d.state = 'queued' AND d.updated_at < now() - interval '5 minutes') THEN 'failed' ELSE d.state END,
        'error_code', CASE WHEN (d.state = 'running' AND d.started_at < now() - interval '5 minutes')
                        OR (d.state = 'queued' AND d.updated_at < now() - interval '5 minutes') THEN 'abandoned' ELSE d.error_code END,
        'instruction', d.instruction,
        'created_at', d.created_at,
        'refine_target_id', d.refine_target_id, -- P1631 r5: the card this card replaced, when it did
        'run_kind', d.run_kind, 'guess_for', d.guess_for, 'guess_place', d.guess_place, 'guess_picked', d.guess_picked, 'guess_state', d.guess_state, -- P1632 r15
        'guesses', CASE WHEN d.state = 'guesses' THEN d.guesses END, -- P1632 r15
        'source_kind', (SELECT c.kind FROM public.chat_conversations c WHERE c.id = d.source_conversation_id), -- P1631 publish: a Mirror-sourced card has no chat to publish into
        'published', COALESCE((SELECT jsonb_agg(jsonb_build_object('conversation_id', s.conversation_id, 'message_id', s.message_id) ORDER BY s.created_at) -- P1631 publish
                                 FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 publish
                                WHERE s.point_id = p.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id), '[]'::jsonb), -- P1631 publish
        'visibility', d.visibility, -- P1722: the owner's choice for this card, private until they switch it
        'ever_published', (d.first_published_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.point_chat_shares s2 WHERE s2.point_id = d.point_id)), -- P1722: a card of a draft that was ever posted can no longer change visibility
        'is_latest', public._clarify_is_latest(d), -- P1722 S5: the card Publish and the visibility switch belong to, the same test set_visibility and publish refuse earlier_version by
        'public_warning', d.public_warning_needed, -- P1722: server-derived; false only for a draft read from the owner's own typed words in the owner's Mirror
        'point', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object(
                   'id', p.id, 'statement', p.statement, 'tags', to_jsonb(COALESCE(p.tags, '{}'::text[])), 'point_visibility', p.visibility::text,
                   'owner_position', (SELECT pp.position::text FROM public.point_positions pp WHERE pp.point_id = p.id AND pp.user_id = v_uid)) END,
        'suggestions', d.suggestions,
        'cited', CASE WHEN d.cited IS NULL THEN NULL ELSE jsonb_build_object(
          'a', public._clarify_cited_rows(d.cited -> 'a', v_uid) || public._clarify_cited_recording_rows(d.cited -> 'a', v_uid) || public._clarify_cited_file_lines(d.cited -> 'a', v_uid), -- P1631 recording; P1632
          'b', public._clarify_cited_rows(d.cited -> 'b', v_uid) || public._clarify_cited_recording_rows(d.cited -> 'b', v_uid) || public._clarify_cited_file_lines(d.cited -> 'b', v_uid)) END -- P1631 recording; P1632
      ) || public._clarify_draft_story_json(d, v_uid) -- P1632: the story fields
       ORDER BY d.created_at, d.id)
      FROM public.clarify_drafts d
      LEFT JOIN public.points p ON p.id = d.point_id AND p.first_validator_id = v_uid
     WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting), '[]'::jsonb), -- P1632: a point saved for later is not shown yet
    'mode', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_thread_mode(p_thread_root, v_uid) END, -- P1632
    'message_limit', CASE WHEN EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN public._clarify_message_limit(p_thread_root, v_uid) END, -- P1632
    'start', (SELECT jsonb_build_object('kind', s.start_kind, 'point_id', s.partner_point_id, 'story_id', s.partner_story_id, 'doc_id', s.doc_id, -- P1632 ts: null when no story button started it
                                        'existing_story_id', public._clarify_existing_story(p_thread_root, v_uid)) -- P1632 ts
                FROM public.clarify_thread_starts s WHERE s.root_id = p_thread_root AND s.owner_id = v_uid)); -- P1632 ts
END;
$function$;
;

CREATE OR REPLACE FUNCTION public._clarify_story_plan(p_draft uuid, p_reasons uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_t      public.clarify_thread_starts;
  v_raw    uuid[] :=COALESCE(p_reasons, '{}');
  v_cand   uuid[] := '{}';
  v_plan   text := 'none';
  v_next   uuid;
  v_nstate text;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR v_d.kind <> 'point' OR v_d.state NOT IN ('done', 'refused') THEN
    RETURN jsonb_build_object('plan', 'none');
  END IF;
  IF NOT public._clarify_verified(v_d.owner_id) THEN
    RETURN jsonb_build_object('plan', 'none', 'found_point', v_d.state = 'done', 'found_story', false);
  END IF;
  IF v_d.link_story_id IS NOT NULL THEN
    RETURN jsonb_build_object('plan', 'none', 'found_point', v_d.state = 'done', 'found_story', false); -- the story exists already
  END IF;
  v_raw := public._clarify_reason_rows(v_raw, v_d.owner_id, v_d.thread_root_id);
  -- the owner's known lines, in the order the model named them: their chat lines, and the lines under their name in a file or pasted conversation that names them. _clarify_line_text is the proof.
  v_cand := ARRAY(SELECT u.id FROM unnest(v_raw) WITH ORDINALITY AS u(id, o) WHERE public._clarify_line_text(u.id::text, v_d.owner_id, v_d) IS NOT NULL ORDER BY u.o);
  IF cardinality(v_cand) > 0 THEN
    v_plan := 'ready';
  ELSE
    -- otherwise the lines of a source that does not say who the owner is: the owner ticks them. A source that names the owner offers nothing of the other speakers.
    v_cand := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id WHERE l.id = ANY (v_raw) AND s.mode = 'tick' ORDER BY s.created_at, s.id, l.n);
    v_plan := CASE WHEN cardinality(v_cand) > 0 THEN 'tick' ELSE 'ask' END;
  END IF;
  -- the source the lines come from, when they come from one (the screen shows its name and "Not you?")
  SELECT COALESCE(v_d.source_file_id, (SELECT l.source_id FROM public.clarify_source_lines l WHERE l.id = ANY (v_cand) LIMIT 1)) INTO v_d.source_file_id;
  v_d.reason_line_ids := v_raw;
  UPDATE public.clarify_drafts d SET story_plan = v_plan, reason_line_ids = v_raw, plan_lines = v_cand, source_file_id = v_d.source_file_id WHERE d.id = p_draft;
  SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = v_d.thread_root_id AND t.owner_id = v_d.owner_id;
  -- the story comes first when the press found no point (a reason and no claim), or when the owner pressed Share a Story; the point found is then saved as the waiting second draft
  IF v_d.state = 'refused' AND v_plan IN ('ready', 'tick') THEN
    IF v_plan = 'ready' THEN
      v_next := public._clarify_story_draft_new(v_d, 'queued', v_cand, NULL, CASE WHEN v_t.start_kind = 'story' THEN 'public' ELSE 'private' END, false, NULL, NULL);
      v_nstate := 'queued';
    ELSE
      v_next := public._clarify_story_draft_new(v_d, 'ticks', v_cand, NULL, CASE WHEN v_t.start_kind = 'story' THEN 'public' ELSE 'private' END, false, 'ticks', NULL);
      v_nstate := 'ticks';
    END IF;
    UPDATE public.clarify_drafts d SET offer_state = 'offered' WHERE d.id = p_draft;
  ELSIF v_d.state = 'done' AND v_t.start_kind = 'story' THEN
    UPDATE public.clarify_drafts d SET waiting = true, offer_state = 'offered' WHERE d.id = p_draft;
    IF v_plan = 'ready' THEN
      v_next := public._clarify_story_draft_new(v_d, 'queued', v_cand, NULL, 'public', false, NULL, NULL);
      v_nstate := 'queued';
    ELSIF v_plan = 'tick' THEN
      v_next := public._clarify_story_draft_new(v_d, 'ticks', v_cand, NULL, 'public', false, 'ticks', NULL);
      v_nstate := 'ticks';
    ELSE
      v_next := public._clarify_story_draft_new(v_d, 'ask', '{}', NULL, 'public', false, 'reason', NULL);
      v_nstate := 'ask';
    END IF;
  END IF;
  IF v_next IS NOT NULL THEN -- P1632 r15: a question with context became a queued guess run (trigger clarify_drafts_zguess): say so, so the edge function runs it
    SELECT COALESCE(d.guess_state, d.state) INTO v_nstate FROM public.clarify_drafts d WHERE d.id = v_next; -- P1632 r15
  END IF; -- P1632 r15
  RETURN jsonb_build_object('plan', v_plan, 'found_point', v_d.state = 'done', 'found_story', v_plan IN ('ready', 'tick'), 'next_draft_id', v_next, 'next_state', v_nstate);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_plan(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

