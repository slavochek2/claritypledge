-- P1733 round 1: a topic pick and "Show 5 more" send the set's rows in time order.
-- client-safe: redefines two service-role functions with the same signatures and grants; no table or grant changes.
--
-- diffed against: _clarify_begin_topic: 20261127052608_p1733_clarify_topics.sql (its newest definition): the context rows keep the source row, so the model reads one time-ordered list.
-- diffed against: _clarify_more_begin: 20261127052608_p1733_clarify_topics.sql (its newest definition): the same.
--
-- Before: `surrounding_chat` left out the source row, and the edge function put the source row last. A picked topic's newest row is often
-- not the set's newest row, so the model read the rows out of order. Now `surrounding_chat` is every row of the set, oldest first, and
-- `source_message` names the topic's newest row (the edge function no longer appends it for these two scopes).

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
    'picked_topic', jsonb_build_object('label', v_t.label, 'quote', v_t.quote));
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_topic(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_more_begin(p_set uuid, p_owner uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s     public.clarify_topic_sets;
  v_r     jsonb;
  v_src   jsonb;
  v_chat  jsonb;
  v_shown jsonb;
  v_usd   numeric;
  v_spend uuid;
BEGIN
  PERFORM public._clarify_topics_sweep(p_owner);
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.owner_id IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_s.more_state = 'running' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  IF v_s.more_state = 'exhausted' THEN
    RETURN jsonb_build_object('status', 'exhausted');
  END IF;
  IF v_s.more_runs >= 3 THEN
    RETURN jsonb_build_object('status', 'cap_reached');
  END IF;
  v_r := public._clarify_topic_rows(p_set);
  IF v_r ->> 'status' = 'busy' OR (v_r ->> 'status' = 'ok' AND jsonb_array_length(v_r -> 'rows') = 0 AND jsonb_array_length(v_r -> 'live') > 0) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' OR jsonb_array_length(v_r -> 'rows') = 0 THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('label', t.label, 'row_ids', to_jsonb(t.row_ids)) ORDER BY t.position), '[]'::jsonb)
    INTO v_shown FROM public.clarify_topics t WHERE t.set_id = p_set;
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(p_owner, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_topic_sets s SET more_state = 'capped', more_error = 'cap', updated_at = now() WHERE s.id = p_set;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = 'running', more_spend_id = v_spend, more_started_at = now(), more_error = NULL, updated_at = now()
   WHERE s.id = p_set;
  RETURN jsonb_build_object(
    'status', 'run',
    'set_id', p_set,
    'draft_id', p_set,
    'run_token', v_spend,
    'owner_id', p_owner,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', '[]'::jsonb,
    'scope', 'topics_more',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'shown_topics', v_shown);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_begin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_begin(uuid, uuid) TO service_role;
