-- P1733 fix round 4: the end-of-build review (Gemini, GLM, Codex, an Opus adversary) on 20261127052608 and its fix rounds 1-3.
-- client-safe: every function keeps its signature, return type, security, search_path and grants. clarify_drafts gains topic_pick (NOT NULL, default false,
-- written only by clarify_topic_pick); _clarify_complete_run's answer can carry one more key (topics_error), which the edge function reads and older callers
-- ignore. The rest changes only which rows, counts and states are written.
--
-- diffed against: the files below (each body copied whole, only the lines marked P1733 r4 changed)
--   _clarify_draft_mark_press, _clarify_topics_store, _clarify_topics_sweep, _clarify_begin_run, _clarify_complete_run, clarify_topic_pick, _clarify_more_fail,
--   _clarify_erase_person: 20261127052608_p1733_clarify_topics.sql
--   _clarify_begin_topic: 20261127053428_p1733_fix_round_1.sql
--
-- The findings, each checked against the source before this fix (and the first five reproduced in a rolled-back dry run, with and without this migration):
-- 1. Erasure could leave a whole topic set behind (Opus). It deleted the sets before taking the draft lock that waits for a finishing run, so a set a press
--    was inserting at that moment was invisible to the DELETE and survived with its labels and the erased person's ref. The sets now go after that lock.
-- 2. Erasure and a "Show 5 more" completion locked in opposite orders (Codex, Opus): completion locks the set and then settles its spend row; erasure settled
--    the spend rows and then deleted the sets, so the two could deadlock and PostgreSQL would abort one (an erasure, or a paid result). Erasure and the
--    abandoned-run sweep now lock the sets first.
-- 3. A picked topic whose topic was gone ran as an ordinary draft on the current window (Codex, Opus): _clarify_begin_run routed a pick only while its topic
--    row existed, so after erasure deleted the set a queued or retried pick read past the set's stored read set. A pick is now marked on the draft
--    (topic_pick) and routed by that mark, and _clarify_begin_topic fails it source_gone. The mark also keeps a pick from being taken for a press when no
--    other draft is left in the thread (_clarify_draft_mark_press), which asked for a new topic set.
--    This also settles a pick still queued when erasure deletes its set (Codex): it fails source_gone when it is begun, as a queued ordinary draft
--    whose source is erased does, so erasure itself writes nothing more.
-- 4. A picked topic resent a quote the owner could no longer read (Codex). Since r2 get_clarify_topics hides a quote once no readable row holds it, but
--    _clarify_begin_topic still sent the stored quote whenever one of the topic's rows survived. It now applies the same rule to the rows it reads.
-- 5. A charged failure did not count toward the 3 "Show 5 more" presses (Codex): more_runs grew only on a completion, so failures charged at cost could
--    repeat inside the spend caps without end. A charged failure (p_usd not NULL) and an abandoned run (charged in full by the sweep) now count; a run the
--    model never reached (p_usd NULL) does not.
-- 6. An abandoned "Show 5 more" was settled only by the owner's next "Show 5 more" (Opus), though get_clarify_topics' comment says the next press settles it.
--    _clarify_begin_run now runs the same sweep.
-- 7. A message press never said its read was partial (GLM, Codex). Spec Solution 6 asks for the line whenever the read window or the trim dropped lines, in
--    every scope; the message scope now gets "Read the latest N messages." on the rule a thread or a whole chat uses.
-- 8. A failure storing the topics was a server WARNING only (Gemini). The draft is kept apart from it on purpose, but nothing reached the edge logs; the
--    answer now carries the SQLSTATE, and the edge function logs it as a fixed code.

ALTER TABLE public.clarify_drafts ADD COLUMN IF NOT EXISTS topic_pick boolean NOT NULL DEFAULT false; -- P1733 r4
-- P1733 r4: picks made before this column existed (TEST only: P1733 is not on prod) are marked by the link that routed them until now
UPDATE public.clarify_drafts d SET topic_pick = true
 WHERE NOT d.topic_pick AND EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
                                    WHERE t.draft_id = d.id AND s.press_draft_id IS DISTINCT FROM d.id);

CREATE OR REPLACE FUNCTION public._clarify_draft_mark_press()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- at insert a follow-up draft (Another point, a typed message, a topic pick) carries no rec_* yet; only a recording press does
  NEW.is_press := NEW.instruction IS NULL AND NOT NEW.topic_pick -- P1733 r4: a topic pick is never a press, even when no other draft is left
    AND (NEW.rec_kind IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.thread_root_id = NEW.thread_root_id));
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_mark_press() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_topics_store(p_draft uuid, p_run uuid, p_topics jsonb, p_kept uuid[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_scope  text;
  v_room   uuid;
  v_read   uuid[];
  v_start  timestamptz;
  v_oldest timestamptz;
  v_newest timestamptz;
  v_seat   uuid;
  v_since  timestamptz;
  v_pm     integer;
  v_pn     integer;
  v_set    uuid;
  v_cited  uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR NOT v_d.is_press OR v_d.spend_id IS DISTINCT FROM p_run OR v_d.state NOT IN ('done', 'refused') THEN
    RETURN NULL;
  END IF;
  IF p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' OR jsonb_array_length(p_topics) = 0 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_topic_sets s WHERE s.press_draft_id = p_draft) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(t.scope, 'message'), t.recording_room_id INTO v_scope, v_room FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id;
  v_scope := COALESCE(v_scope, 'message');
  v_read := CASE WHEN p_kept IS NULL THEN v_d.sent_ids ELSE ARRAY(SELECT u FROM unnest(v_d.sent_ids) u WHERE u = ANY (p_kept)) END;
  IF COALESCE(cardinality(v_read), 0) = 0 THEN
    RETURN NULL;
  END IF;

  -- the partial-read line (spec Solution 6): only where older lines existed and were not read. It may over-report (an older line the press would not have read
  -- anyway), never under-report; the sentence stays true either way ("Read the last ~N minutes." / "Read the latest N messages.").
  IF v_scope = 'recording' THEN
    IF v_room IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT min(x.spoken_at) INTO v_start FROM public.transcribe_messages x WHERE x.room_id = v_room;
    SELECT min(x.spoken_at), max(x.spoken_at) INTO v_oldest, v_newest FROM public.transcribe_messages x WHERE x.id = ANY (v_read);
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_room AND m.profile_id = v_d.owner_id;
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.transcribe_messages x
          WHERE x.room_id = v_room AND x.spoken_at < v_oldest AND NULLIF(btrim(x.text), '') IS NOT NULL
            AND ((v_d.rec_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_d.rec_round_id AND x.dest_table_no = v_d.rec_table_no)
                 OR (v_d.rec_kind = 'own' AND x.member_id = v_seat)
                 OR v_d.rec_kind = 'room')) THEN
      v_pm := GREATEST(1, ceil(extract(epoch FROM (v_newest - v_oldest)) / 60))::integer;
    END IF;
  ELSIF v_scope IN ('chat', 'thread', 'message') THEN -- P1733 r4: a message press reads its surrounding chat too, and the trim can drop it
    SELECT min(m.created_at) INTO v_oldest FROM public.chat_messages m WHERE m.id = ANY (v_read);
    v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.chat_messages x
          WHERE x.conversation_id = v_d.source_conversation_id AND x.kind = 'message' AND x.deleted_at IS NULL
            AND x.created_at < v_oldest AND (v_since IS NULL OR x.created_at >= v_since)) THEN
      v_pn := cardinality(v_read);
    END IF;
  END IF;

  INSERT INTO public.clarify_topic_sets (owner_id, thread_root_id, press_draft_id, mirror_conversation_id, source_conversation_id, source_message_id, scope,
                                          room_id, rec_start, read_ids, derived_refs, partial_minutes, partial_messages)
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn)
  RETURNING id INTO v_set;
  PERFORM public._clarify_topics_add(v_set, p_topics, 0, CASE WHEN v_d.state = 'done' THEN v_d.id END);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = v_set) THEN
    DELETE FROM public.clarify_topic_sets s WHERE s.id = v_set; -- the set this call just made, empty
    RETURN NULL;
  END IF;
  -- the drafted point is one of the topics: when the model marked none, it is the topic that shares the most rows with the draft's cited lines
  IF v_d.state = 'done' AND NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.draft_id = v_d.id) THEN
    v_cited := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_d.cited -> 'a', '[]'::jsonb) || COALESCE(v_d.cited -> 'b', '[]'::jsonb)) e);
    UPDATE public.clarify_topics t SET draft_id = v_d.id
     WHERE t.id = (SELECT c.id FROM public.clarify_topics c
                    WHERE c.set_id = v_set AND c.row_ids && v_cited
                    ORDER BY (SELECT count(*) FROM unnest(c.row_ids) u WHERE u = ANY (v_cited)) DESC, c.position
                    LIMIT 1);
  END IF;
  RETURN v_set;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_store(uuid, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_topics_sweep(p_owner uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- P1733 r4: the sets first, then their spend rows: the order _clarify_more_complete and _clarify_more_fail take them in
  PERFORM 1 FROM public.clarify_topic_sets ts
   WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes' ORDER BY ts.id FOR UPDATE; -- P1733 r4
  UPDATE public.mirror_ai_spend s
     SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now()
   WHERE s.state = 'reserved'
     AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts
                   WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes');
  UPDATE public.clarify_topic_sets ts
     SET more_state = 'failed', more_error = 'abandoned', more_runs = LEAST(ts.more_runs + 1, 3), updated_at = now() -- P1733 r4: charged in full, so it counts toward the 3
   WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes';
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_sweep(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_begin_topic(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_t       public.clarify_topics;
  v_s       public.clarify_topic_sets;
  v_r       jsonb;
  v_ids     uuid[];
  v_live    uuid[];
  v_focus   uuid[];
  v_src     jsonb;
  v_chat    jsonb;
  v_already jsonb;
  v_refs    text[];
  v_usd     numeric;
  v_spend   uuid;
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

  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.draft_id = p_draft;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_d.owner_id THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  v_r := public._clarify_topic_rows(v_s.id);
  IF v_r ->> 'status' = 'busy' THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = COALESCE(v_r ->> 'code', 'source_gone'), updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_ids  := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'ids') e);
  v_live := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'live') e);
  v_focus := ARRAY(SELECT u FROM unnest(v_t.row_ids) u WHERE u = ANY (v_ids));
  IF cardinality(v_focus) = 0 THEN
    IF v_t.row_ids && v_live THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- an erase or an edit holds the topic's rows
    END IF;
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  -- the newest of the topic's rows is the source row; every other row of the set is context, oldest first
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE (x.e ->> 'id')::uuid = ANY (v_focus) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

  -- the points this presser already made from this conversation: not to be repeated; their refs are this run's refs too (as in _clarify_begin)
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done';
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT jsonb_array_elements_text(v_r -> 'refs') AS ref
    UNION
    SELECT unnest(d2.derived_refs) AS ref
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r;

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
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), sent_ids = v_ids, updated_at = now(),
         public_warning_needed = COALESCE((v_r ->> 'warn')::boolean, true), refine_target_id = NULL
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend,
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', '[]'::jsonb,
    'latest_draft', NULL,
    'scope', 'topic',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'focus_ids', to_jsonb(v_focus),
    -- P1733 r4: the quote only while one of the topic's rows read now still holds it (get_clarify_topics' rule since r2); otherwise the label goes alone
    'picked_topic', jsonb_build_object('label', v_t.label, 'quote', CASE WHEN v_t.quote IS NOT NULL AND EXISTS ( -- P1733 r4
                      SELECT 1 FROM jsonb_array_elements(v_r -> 'rows') AS x(e) -- P1733 r4
                       WHERE (x.e ->> 'id')::uuid = ANY (v_focus) AND strpos(x.e ->> 'text', v_t.quote) > 0) THEN v_t.quote END)); -- P1733 r4
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_topic(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  -- P1733 r4: an abandoned "Show 5 more" of this owner is settled at their next press too, not only at their next "Show 5 more"
  PERFORM public._clarify_topics_sweep(d.owner_id) FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1733 r4
  -- P1733 r4: a pick is routed by the draft's own mark, not by its topic still existing: _clarify_begin_topic fails it source_gone when the topic is gone
  -- (erasure deleted the set), so a pick never falls through to an ordinary draft on the current window
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_draft AND d.topic_pick) -- P1733 r4
     OR EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    RETURN public._clarify_begin_topic(p_draft);
  END IF;
  v_out := public._clarify_begin(p_draft);
  IF v_out ->> 'status' = 'run' AND COALESCE((SELECT d.is_press FROM public.clarify_drafts d WHERE d.id = p_draft), false) THEN
    v_out := v_out || jsonb_build_object('want_topics', true);
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_begin_run(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
      v_out := v_out || jsonb_build_object('topics_error', SQLSTATE); -- P1733 r4: the edge function logs this code; the draft is unaffected
    END;
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.clarify_topic_pick(p_topic uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_t   public.clarify_topics;
  v_s   public.clarify_topic_sets;
  v_st  text;
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.id = p_topic FOR UPDATE;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'clarify: topic not available' USING ERRCODE = '42501';
  END IF;
  IF v_t.draft_id IS NOT NULL THEN
    SELECT d.state INTO v_st FROM public.clarify_drafts d WHERE d.id = v_t.draft_id;
    RETURN jsonb_build_object('status', 'open', 'draft_id', v_t.draft_id, 'state', v_st);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, topic_pick) -- P1733 r4
    VALUES (v_uid, v_s.mirror_conversation_id, v_s.thread_root_id, v_s.source_conversation_id, v_s.source_message_id, true) -- P1733 r4
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  UPDATE public.clarify_topics t SET draft_id = v_id WHERE t.id = v_t.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_topic_pick(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clarify_topic_pick(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public._clarify_more_fail(p_set uuid, p_run uuid, p_code text, p_usd numeric)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s public.clarify_topic_sets;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.more_state <> 'running' OR v_s.more_spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, p_usd);
    END IF;
    RETURN false;
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = CASE WHEN p_code = 'cap' THEN 'capped' ELSE 'failed' END,
         more_error = left(COALESCE(NULLIF(btrim(p_code), ''), 'error'), 40),
         more_runs = CASE WHEN p_usd IS NOT NULL THEN LEAST(s.more_runs + 1, 3) ELSE s.more_runs END, -- P1733 r4: a charged failure counts toward the 3
         updated_at = now()
   WHERE s.id = p_set;
  PERFORM public._mirror_settle(p_run, p_usd);
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) TO service_role;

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
  IF NOT v_found THEN -- P1733 r4
    RETURN;
  END IF;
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
REVOKE ALL ON FUNCTION public._clarify_erase_person(uuid) FROM PUBLIC, anon, authenticated;
