-- client-safe: only new objects (functions). No existing function is redefined in this file; the existing ones this feature changes are restated in 20261203163133_p1632_c_existing_functions.sql.
-- new function (client, authenticated): clarify_start_story, clarify_start_file, clarify_tick_lines, clarify_not_you, clarify_story_edit, clarify_story_publish
-- new function (service role, called by the edge function through the existing begin/complete routers): _clarify_begin_file, _clarify_story_begin, _clarify_story_complete
-- new function (internal): _clarify_verified, _clarify_line_text, _clarify_partner_state, _clarify_story_is_latest, _clarify_new_root, _clarify_story_draft_new, _clarify_apply_start,
--   _clarify_story_plan, _clarify_offer_second, _clarify_link_story, _clarify_thread_mode, _clarify_message_limit, _clarify_story_message, _clarify_draft_story_json,
--   _clarify_cited_file_lines, _clarify_source_expire
-- Migration: P1632 step B, the story half of Clarify: starts, runs, plan and offer, publish.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md (Solution 1 to 6)
--
-- Reading guide
--   A story draft is a clarify_drafts row with kind = 'story'. Its states are the point states plus 'ticks' (a tick list waits for the owner) and 'ask' (a question waits for the owner's words).
--   The first half of a pair carries story_plan: 'ready' (the owner's lines are known), 'tick' (the owner picks the lines), 'ask' (no reason from the owner: ask after Publish) or 'none'.
--   The other half is created by _clarify_offer_second, once per first half (offer_state), after Publish or after the first half is deleted.
--   Every function that writes takes the per-owner lock hashtextextended('p1631:clarify:' || owner, 0), as the point functions do.

-- 1. small readers --------------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._clarify_verified(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = p_uid AND pr.is_verified = true);
$function$;
REVOKE ALL ON FUNCTION public._clarify_verified(uuid) FROM PUBLIC, anon, authenticated;

-- The text of one of the owner's lines for a story draft, or NULL. Every path to the owner's lines goes through this proof (spec section 4):
--   * a chat message: typed by the owner (_clarify_owner_line_ok: not a forward, card, agent reply or transcribed recording line, not someone else's);
--   * a line of a file or pasted conversation of the draft's own thread that has not expired: its speaker is the owner's matched label and the source is still "named" (not after "Not you?"), OR the owner ticked it on this
--     draft or on a draft of its chain of corrections (ticked_line_ids). No other line of a source is ever the owner's, whoever uploaded it.
-- An earlier correction (the owner's reply on a draft of the chain) is not handled here: the run reads those from the chain itself.
CREATE OR REPLACE FUNCTION public._clarify_line_text(p_id text, p_owner uuid, p_d public.clarify_drafts)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id  uuid;
  v_txt text;
BEGIN
  IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR p_d.owner_id IS DISTINCT FROM p_owner THEN
    RETURN NULL;
  END IF;
  v_id := p_id::uuid;
  SELECT left(public._clarify_full_text(m, p_owner), 10000) INTO v_txt FROM public.chat_messages m WHERE m.id = v_id AND public._clarify_owner_line_ok(m, p_owner);
  IF v_txt IS NOT NULL THEN
    RETURN CASE WHEN NOT public._clarify_has_label(v_txt) THEN v_txt END; -- a label past the posted 4,000 characters makes it a pasted conversation too
  END IF;
  SELECT l.text INTO v_txt
    FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
   WHERE l.id = v_id AND l.owner_id = p_owner AND s.owner_id = p_owner AND s.expires_at > now() AND s.thread_root_id = p_d.thread_root_id
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages dm WHERE dm.id = s.message_id AND dm.deleted_at IS NOT NULL)
     AND ((s.mode = 'owner_named' AND s.owner_label IS NOT NULL AND l.speaker = public._clarify_name_norm(s.owner_label))
          OR v_id = ANY (COALESCE((WITH RECURSIVE ch AS (
                                      SELECT d.id, d.prior_draft_id, d.ticked_line_ids, 0 AS hop FROM public.clarify_drafts d WHERE d.id = p_d.id AND d.owner_id = p_owner
                                      UNION ALL
                                      SELECT d.id, d.prior_draft_id, d.ticked_line_ids, ch.hop + 1 FROM public.clarify_drafts d JOIN ch ON d.id = ch.prior_draft_id
                                       WHERE d.owner_id = p_owner AND ch.hop < 20)
                                    SELECT array_agg(t) FROM ch, unnest(ch.ticked_line_ids) t), '{}')));
  RETURN v_txt;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_line_text(text, uuid, public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- What a draft's partner is now: {has, gone, vis}. A partner is the point (a story draft), the story (a point draft) or the doc the draft is linked to. "gone" means deleted, or no longer readable
-- (a point the owner cannot read, a story or doc that is not theirs). vis is the partner's visibility as text.
CREATE OR REPLACE FUNCTION public._clarify_partner_state(p_d public.clarify_drafts)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_vis text;
BEGIN
  IF p_d.link_point_id IS NOT NULL THEN
    IF public._clarify_can_read_point(p_d.link_point_id, p_d.owner_id) THEN
      SELECT p.visibility::text INTO v_vis FROM public.points p WHERE p.id = p_d.link_point_id;
      RETURN jsonb_build_object('has', true, 'gone', false, 'vis', v_vis);
    END IF;
    RETURN jsonb_build_object('has', true, 'gone', true, 'vis', NULL);
  ELSIF p_d.link_story_id IS NOT NULL THEN
    SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_d.link_story_id AND s.author_id = p_d.owner_id;
    RETURN jsonb_build_object('has', true, 'gone', v_vis IS NULL, 'vis', v_vis);
  ELSIF p_d.doc_id IS NOT NULL THEN
    SELECT c.visibility::text INTO v_vis FROM public.clarity_docs c WHERE c.id = p_d.doc_id AND c.owner_id = p_d.owner_id;
    RETURN jsonb_build_object('has', true, 'gone', v_vis IS NULL, 'vis', v_vis);
  END IF;
  RETURN jsonb_build_object('has', false, 'gone', false, 'vis', NULL);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_partner_state(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- The story card Publish and the edit belong to: no later story card of the thread, and none that corrects this one (the test _clarify_is_latest applies to points).
CREATE OR REPLACE FUNCTION public._clarify_story_is_latest(p_d public.clarify_drafts)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM public.clarify_drafts r
                      WHERE r.owner_id = p_d.owner_id AND r.id <> p_d.id AND r.kind = 'story' AND r.state = 'done'
                        AND ((r.thread_root_id = p_d.thread_root_id AND (r.created_at, r.id) > (p_d.created_at, p_d.id)) OR r.prior_draft_id = p_d.id));
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_is_latest(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- 2. thread roots and starts ------------------------------------------------------------------------------------------------------------------

-- A root for a thread with no pressed message, exactly as clarify_start_chat makes one for a "New point" in the Mirror. p_extra is merged into its snapshot (a file's name, the start kind).
CREATE OR REPLACE FUNCTION public._clarify_new_root(p_uid uuid, p_extra jsonb)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_conv uuid;
  v_snap jsonb;
  v_row  public.chat_messages;
BEGIN
  SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'mirror' AND c.owner_id = p_uid;
  IF v_conv IS NULL THEN
    RETURN NULL;
  END IF;
  v_snap := jsonb_build_object('scope', 'chat', 'new_point', true, 'conversation_kind', 'mirror',
                               'conversation_title', COALESCE((SELECT c.title FROM public.chat_conversations c WHERE c.id = v_conv), 'Mirror'),
                               'created_at', clock_timestamp()) || COALESCE(p_extra, '{}'::jsonb);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id, forwarded_from_message_id, created_at)
  VALUES (v_conv, p_uid, NULL, 'clarify', v_snap, NULL, NULL, clock_timestamp())
  RETURNING * INTO v_row;
  UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_conv;
  INSERT INTO public.clarify_threads (root_id, owner_id, scope) VALUES (v_row.id, p_uid, 'chat');
  RETURN v_row;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_new_root(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- The story buttons (spec section 2). One server call checks every id, whether a story on this point exists, whether the story is in a doc and whether the account is verified, and
-- starts a thread that waits for the owner's words. Answers:
--   {status:'started', thread_root_id, mirror_conversation_id, start_kind, visibility, visibility_locked}
--   {status:'busy', thread_root_id, mirror_conversation_id}   a draft is already running: open that thread
--   {status:'unverified'}                                      the verify prompt, before any draft is made
--   {status:'existing_story', story_id}                         the owner already has a story on this point: show it, draft nothing
--   {status:'story_in_doc'}                                     the story is in a doc: today's add-a-point form opens
--   {status:'refused', code}                                    an id that is not the caller's to use (one answer for missing and not theirs)
--   {status:'no_mirror'}
-- p_kind: 'story' (Share a Story, no partner), 'for_point' (+ Add a story on a point), 'for_story' (+ Add a point on the owner's own story), 'for_doc' (the story button of a doc).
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
      RETURN jsonb_build_object('status', 'existing_story', 'story_id', v_sid);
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
  RETURN jsonb_build_object('status', 'started', 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'start_kind', p_kind, 'visibility', v_vis, 'visibility_locked', v_locked);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_story(text, uuid, uuid, uuid) TO authenticated;

-- A file: its text (read by the edge function or the client, at most 200,000 characters kept) becomes numbered lines in a source, a thread starts in the Mirror, and a press draft is queued over
-- the whole text. The file's bytes are never stored. Answers: {status:'started', draft_id, thread_root_id, mirror_conversation_id, source_id, mode, cut, chars_kept, chars_total},
-- {status:'busy', thread_root_id}, {status:'empty'}, {status:'no_mirror'}.
CREATE OR REPLACE FUNCTION public.clarify_start_file(p_name text, p_text text, p_truncated boolean DEFAULT false, p_total integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_act  public.clarify_drafts;
  v_root public.chat_messages;
  v_src  uuid;
  v_s    public.clarify_sources;
  v_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_text IS NULL OR char_length(p_text) > 2000000 OR (p_name IS NOT NULL AND char_length(p_name) > 200) THEN
    RAISE EXCEPTION 'clarify: bad file' USING ERRCODE = '22023';
  END IF;
  IF btrim(p_text) = '' THEN
    RETURN jsonb_build_object('status', 'empty');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_act FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running') ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'busy', 'thread_root_id', v_act.thread_root_id, 'mirror_conversation_id', v_act.mirror_conversation_id);
  END IF;
  v_root := public._clarify_new_root(v_uid, jsonb_build_object('file_name', left(COALESCE(NULLIF(btrim(p_name), ''), 'file'), 200)));
  IF v_root.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_mirror');
  END IF;
  v_src := public._clarify_source_make(v_uid, v_root.id, 'file', COALESCE(NULLIF(btrim(p_name), ''), 'file'), p_text, p_truncated, p_total);
  IF v_src IS NULL THEN
    RAISE EXCEPTION 'clarify: bad file' USING ERRCODE = '22023'; -- the root made above is rolled back with the call
  END IF;
  SELECT s.* INTO v_s FROM public.clarify_sources s WHERE s.id = v_src;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, source_file_id)
  VALUES (v_uid, v_root.conversation_id, v_root.id, v_root.conversation_id, v_root.id, v_src)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'source_id', v_src, 'mode', v_s.mode, 'cut', v_s.cut, 'chars_kept', v_s.chars_kept, 'chars_total', v_s.chars_total);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_file(text, text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_file(text, text, boolean, integer) TO authenticated;

-- A file's press run (service role): the whole text, in order, as numbered lines with no speaker label, cut at a character budget with the START kept and the END cut (the edge function's
-- "drop the oldest first" rule is for chats and is never reached: the rows arrive already within the budget). {status:'run', ..., file_cut:{chars_read, chars_total, cut}} like _clarify_begin.
CREATE OR REPLACE FUNCTION public._clarify_begin_file(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  -- tokens, counted as the edge function's estimateTokens counts (a third of the letters and digits, one for every other character) plus 40 a row for its id and quotes: what is left of the
  -- 60,000-token limit after Clarify's own rules (spec section 5: about 23,000), with room left over for the owner's messages on a follow-up run
  c_tokens   constant integer := 21000;
  v_msgs     jsonb;
  v_latest   text;
  v_latest_id uuid;
  v_already  jsonb;
  v_d        public.clarify_drafts;
  v_s        public.clarify_sources;
  v_ids      uuid[];
  v_locked   uuid[];
  v_rows     jsonb;
  v_first    jsonb;
  v_rest     jsonb;
  v_read     integer;
  v_spend    uuid;
  v_usd      numeric;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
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
  SELECT s.* INTO v_s FROM public.clarify_sources s WHERE s.id = v_d.source_file_id AND s.owner_id = v_d.owner_id AND s.expires_at > now();
  IF NOT FOUND THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- the lines that fit: in order, the first one always
  v_ids := ARRAY(SELECT q.id FROM (
                   SELECT t.id, t.n, sum(t.tok) OVER (ORDER BY t.n) AS upto
                     FROM (SELECT l.id, l.n, 40 + char_length(l.text) - (char_length(regexp_replace(l.text, '[^0-9A-Za-z]', '', 'g')) * 2) / 3 AS tok
                             FROM public.clarify_source_lines l WHERE l.source_id = v_s.id) t) q
                  WHERE q.upto <= CASE WHEN v_d.instruction IS NULL THEN c_tokens ELSE c_tokens - 5000 END OR q.n = 1 ORDER BY q.n);
  IF COALESCE(cardinality(v_ids), 0) = 0 THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
    SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) ORDER BY l.n FOR SHARE SKIP LOCKED) q;
  IF cardinality(v_locked) <> cardinality(v_ids) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n), '[]'::jsonb), COALESCE(sum(char_length(l.text)), 0)
    INTO v_rows, v_read FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids);
  v_first := v_rows -> 0;
  v_rest := COALESCE((SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements(v_rows) WITH ORDINALITY x(e, o) WHERE o > 1), '[]'::jsonb);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  -- a typed message or "Another point" in the file's thread: the same file, the owner's directions, the card being changed and the points already made here (as _clarify_begin reads them)
  SELECT p.statement, d3.id INTO v_latest, v_latest_id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id
   WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id
   ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.thread_root_id = v_d.thread_root_id AND d2.state = 'done';
  SELECT COALESCE(jsonb_agg(left(public._clarify_strip_labels(o.body), 500) ORDER BY o.created_at, o.id), '[]'::jsonb) INTO v_msgs FROM (
    SELECT m.body, m.created_at, m.id FROM public.chat_messages m
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL
       AND m.created_at <= v_d.created_at
     ORDER BY m.created_at DESC, m.id DESC LIMIT 20) o;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  -- a file always shows the public warning, in the owner's Mirror too (spec section 4)
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL, derived_refs = '{}', sent_ids = v_ids, updated_at = now(), public_warning_needed = true,
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id END
   WHERE d.id = p_draft;
  RETURN jsonb_build_object(
    'status', 'run', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd,
    'owner_instruction', public._clarify_strip_labels(v_d.instruction),
    'source_message', jsonb_build_object('id', v_first ->> 'id', 'text', v_first ->> 'text', 'is_pressed', true),
    'thread', '[]'::jsonb, 'surrounding_chat', v_rest, 'already_drafted', v_already, 'owner_messages', v_msgs, 'latest_draft', v_latest, 'scope', 'chat',
    'file_cut', jsonb_build_object('chars_read', v_read, 'chars_total', v_s.chars_kept, 'cut', v_read < v_s.chars_kept OR v_s.cut));
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_file(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_begin_file(uuid) TO service_role;

-- 3. story drafts: creation, plan and offer -----------------------------------------------------------------------------------------------------

-- A story-kind draft row for the first half's thread. p_state: 'queued' (to be written), 'ticks' (p_lines are the candidates) or 'ask' (a question). Visibility comes from the caller.
CREATE OR REPLACE FUNCTION public._clarify_story_draft_new(p_basis public.clarify_drafts, p_state text, p_lines uuid[], p_link_point uuid, p_vis text, p_locked boolean, p_offer_kind text, p_doc uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
  v_active boolean := p_state = 'queued' AND EXISTS (SELECT 1 FROM public.clarify_drafts a WHERE a.owner_id = p_basis.owner_id AND a.id <> p_basis.id AND a.state IN ('queued', 'running'));
BEGIN
  -- one run at a time per person: when another draft is being made, the story is kept as a card with Retry, so a Publish never fails because of an unrelated run
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, basis_draft_id,
                                     owner_line_ids, plan_lines, link_point_id, doc_id, visibility, visibility_locked, offer_kind, source_file_id, public_warning_needed,
                                     reason_line_ids, error_code, created_at)
  VALUES (p_basis.owner_id, p_basis.mirror_conversation_id, p_basis.thread_root_id, p_basis.source_conversation_id, p_basis.source_message_id, 'story', CASE WHEN v_active THEN 'failed' ELSE p_state END, p_basis.id,
          CASE WHEN p_state = 'queued' THEN COALESCE(p_lines, '{}') ELSE '{}' END, CASE WHEN p_state = 'ticks' THEN COALESCE(p_lines, '{}') ELSE '{}' END,
          p_link_point, p_doc, COALESCE(p_vis, 'private'), COALESCE(p_locked, false), p_offer_kind,
          CASE WHEN p_state IN ('queued', 'ticks') AND cardinality(COALESCE(p_lines, '{}')) > 0 THEN p_basis.source_file_id END, true,
          p_basis.reason_line_ids, CASE WHEN v_active THEN 'not_started' END, clock_timestamp())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_draft_new(public.clarify_drafts, text, uuid[], uuid, text, boolean, text, uuid) FROM PUBLIC, anon, authenticated;

-- A thread started from a story button carries what the button asked for. A point drafted from "+ Add a point" on the owner's story starts linked to that story with its visibility locked
-- (spec section 3 "Fixed partner"). Called by clarify_message after it inserts the first draft of a thread.
CREATE OR REPLACE FUNCTION public._clarify_apply_start(p_draft uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d public.clarify_drafts;
  v_t public.clarify_thread_starts;
  v_vis text;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = v_d.thread_root_id AND t.owner_id = v_d.owner_id;
  IF NOT FOUND OR v_d.kind <> 'point' THEN
    RETURN;
  END IF;
  IF v_t.start_kind = 'for_story' THEN
    SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = v_t.partner_story_id AND s.author_id = v_d.owner_id;
    IF v_vis IS NOT NULL THEN
      UPDATE public.clarify_drafts d SET link_story_id = v_t.partner_story_id, visibility = v_vis, visibility_locked = true WHERE d.id = p_draft;
    ELSE
      UPDATE public.clarify_drafts d SET link_story_id = v_t.partner_story_id, visibility = 'private', visibility_locked = false WHERE d.id = p_draft; -- the story is gone: private with the normal switch
    END IF;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_apply_start(uuid) FROM PUBLIC, anon, authenticated;

-- The plan for the other half, made when the press has answered (called by _clarify_complete_run, inside its transaction). p_reasons are the rows the model named as holding a reason, already cut
-- to rows this run read. Spec section 4: a chat source's reason rows are kept only where the owner wrote them; a file or pasted conversation follows the source's mode.
-- Returns {plan, found_point, found_story, next_draft_id, next_state}.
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
  RETURN jsonb_build_object('plan', v_plan, 'found_point', v_d.state = 'done', 'found_story', v_plan IN ('ready', 'tick'), 'next_draft_id', v_next, 'next_state', v_nstate);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_plan(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
