-- diffed against: 20261204130002_p1632_guesses.sql (clarify_guess_pick), 20261203170908_p1632_r1_review_fixes.sql (_clarify_story_begin)
-- client-safe: P1632 is unreleased; the only callers of clarify_guess_pick and _clarify_story_begin ship with this branch, and no deployed client calls them.
-- P1632 r19 (decision 30): a tapped guess is an intention. The story it starts is drafted from the intention plus the context: the owner's lines are its source lines,
-- and the story run is told the intention is the topic (owner_topic) with the owner's linked point and vote, not a correction.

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
  v_ctx  jsonb; -- P1632 r19
  v_own  uuid[]; -- P1632 r19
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
  -- P1632 r19 (decision 30): the story is drafted from the intention PLUS the context, so the owner's own lines (rows they wrote, their replies in this thread) are its source lines
  v_ctx := public._clarify_guess_context(v_d); -- P1632 r19: read before the guess row is ended
  v_own := ARRAY(SELECT x.id FROM (SELECT (e ->> 'id')::uuid AS id, 1 AS o, n FROM jsonb_array_elements(v_ctx -> 'rows') WITH ORDINALITY AS r(e, n) WHERE e ->> 'who' = 'owner'
                                     UNION ALL SELECT (e ->> 'id')::uuid, 2, n FROM jsonb_array_elements(v_ctx -> 'owner_lines') WITH ORDINALITY AS l(e, n)) x ORDER BY x.o, x.n LIMIT 100); -- P1632 r19
  v_mode := public._clarify_thread_mode(v_d.thread_root_id, v_uid); -- the guess row reads as its question; _clarify_story_message ends it
  v_res := public._clarify_story_message(v_uid, v_d.thread_root_id, v_text, v_mode);
  IF v_res ->> 'status' = 'started' THEN
    UPDATE public.clarify_drafts d SET guess_picked = p_index, owner_line_ids = COALESCE(v_own, '{}') WHERE d.id = (v_res ->> 'draft_id')::uuid;
  END IF;
  RETURN v_res;
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_guess_pick(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_guess_pick(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public._clarify_story_begin(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_ids    uuid[];
  v_lines  jsonb := '[]'::jsonb;
  v_e      record;
  v_txt    text;
  v_prior  public.clarify_drafts;
  v_prev   text;
  v_prevat timestamptz; -- P1632 r1: when the run that wrote it began
  v_stale  boolean := false; -- P1632 r1
  v_hops  integer := 0;
  v_locked uuid[];
  v_spend  uuid;
  v_usd    numeric;
  v_corr   jsonb := '[]'::jsonb;
  v_sent   uuid[] := '{}';
  v_pick   boolean; -- P1632 r19
  v_pt     jsonb; -- P1632 r19
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND OR v_d.kind <> 'story' THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state IN ('ticks', 'ask') THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  -- an unverified account gets no story: nothing is reserved for a story that cannot be published
  IF NOT public._clarify_verified(v_d.owner_id) THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'unverified', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- an answer or correction someone is editing or erasing now: wait -- P1632 r1
  FOR v_prior IN WITH RECURSIVE ch AS ( -- P1632 r1
                   SELECT d.id, d.prior_draft_id, 0 AS hop FROM public.clarify_drafts d WHERE d.id = p_draft -- P1632 r1
                   UNION ALL SELECT d.id, d.prior_draft_id, ch.hop + 1 FROM public.clarify_drafts d JOIN ch ON d.id = ch.prior_draft_id WHERE ch.hop < 20) -- P1632 r1
                 SELECT d.* FROM ch JOIN public.clarify_drafts d ON d.id = ch.id LOOP -- P1632 r1
    IF public._clarify_reply_held(v_prior) THEN -- P1632 r1
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1632 r1
    END IF; -- P1632 r1
  END LOOP; -- P1632 r1
  -- the owner's lines, in the order the draft keeps them; a line that is no longer the owner's own, or whose source expired, is dropped
  FOR v_e IN SELECT u.id, u.o FROM unnest(v_d.owner_line_ids) WITH ORDINALITY AS u(id, o) ORDER BY u.o LOOP
    v_txt := public._clarify_line_text(v_e.id::text, v_d.owner_id, v_d);
    IF v_txt IS NOT NULL THEN
      v_lines := v_lines || jsonb_build_object('id', v_e.id, 'text', v_txt);
      v_ids := array_append(v_ids, v_e.id);
    END IF;
  END LOOP;
  -- the earlier corrections of this story: each is one of the owner's lines with its own id (the draft that carried it), OLDEST first (the chain is walked newest to oldest, each is put in front)
  v_prior := v_d;
  WHILE v_prior.prior_draft_id IS NOT NULL AND v_hops < 20 LOOP
    SELECT p.* INTO v_prior FROM public.clarify_drafts p WHERE p.id = v_prior.prior_draft_id AND p.owner_id = v_d.owner_id;
    EXIT WHEN NOT FOUND;
    v_hops := v_hops + 1;
    IF v_prev IS NULL AND v_prior.story_text IS NOT NULL THEN -- P1632 r1
      v_prev := v_prior.story_text; -- the newest card that holds a story: a failed or asking run in between holds none
      v_prevat := v_prior.started_at; -- P1632 r1
    END IF; -- P1632 r1
    IF v_prev IS NOT NULL AND (EXISTS ( -- P1632 r1
         SELECT 1 FROM public.chat_messages m WHERE GREATEST(m.edited_at, m.deleted_at) > COALESCE(v_prevat, '-infinity'::timestamptz) -- P1632 r1
            AND (m.id = v_prior.reply_message_id OR m.id = ANY (v_prior.sent_ids) -- P1632 r1
                 OR m.id IN (SELECT s.message_id FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id WHERE l.id = ANY (v_prior.sent_ids)))) -- P1632 r1
       OR (v_prior.reply_message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = v_prior.reply_message_id))) THEN -- P1632 r1
      v_stale := true; -- P1632 r1: a message or paste that story was written from was deleted or edited since: its text is not sent
    END IF; -- P1632 r1
    v_txt := public._clarify_reply_words(v_prior); -- P1632 r1: a deleted correction is not sent, an edited one as edited
    IF v_txt IS NOT NULL THEN -- P1632 r1
      v_corr := jsonb_build_array(jsonb_build_object('id', v_prior.id, 'text', left(v_txt, 10000))) || v_corr; -- P1632 r1
    END IF;
  END LOOP;
  v_lines := v_lines || v_corr;
  v_d.reply_text := public._clarify_reply_words(v_d); -- P1632 r1
  IF jsonb_array_length(v_lines) = 0 AND v_d.reply_text IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'reason', plan_lines = '{}', reply_text = NULL, updated_at = now() WHERE d.id = p_draft AND d.state = 'queued'; -- P1632 r1: no words are left: the question
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- lock the chat rows read, FOR SHARE SKIP LOCKED, as the point run does: a row an erase holds is never read
  IF cardinality(COALESCE(v_ids, '{}')) > 0 THEN
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_ids) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = ANY (v_ids) AND NOT (m.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
    -- a source line a concurrent erase or expiry holds is skipped by SKIP LOCKED: it must not be sent, so the run waits (busy), exactly as for a chat row
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) ORDER BY l.n FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) AND NOT (l.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  v_sent := COALESCE(v_ids, '{}');
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL, derived_refs = '{}', sent_ids = v_sent, updated_at = now()
   WHERE d.id = p_draft;
  -- P1632 r19 (decision 30): a draft made by tapping a guess carries an INTENTION, the topic to expand, never a correction; the point it is linked to goes with the owner's vote
  v_pick := v_d.guess_picked IS NOT NULL; -- P1632 r19
  IF v_pick THEN -- P1632 r19
    v_pt := public._clarify_guess_context(v_d) -> 'point'; -- P1632 r19
    v_pt := CASE WHEN v_pt IS NULL OR v_pt = 'null'::jsonb THEN NULL ELSE jsonb_build_object('text', v_pt ->> 'text', 'owner_position', v_pt -> 'owner_position') END; -- P1632 r19
  END IF; -- P1632 r19
  RETURN jsonb_build_object('status', 'run', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd, 'kind', 'story',
                            'owner_lines', v_lines, 'owner_instruction', CASE WHEN NOT v_pick THEN public._clarify_reply_words(v_d) END, -- P1632 r19
                            'owner_topic', CASE WHEN v_pick THEN public._clarify_reply_words(v_d) END, 'point', v_pt, -- P1632 r19
                            'previous_story', CASE WHEN NOT v_stale THEN v_prev END); -- P1632 r1
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_begin(uuid) FROM PUBLIC, anon, authenticated;
