-- P1733 fix round 14: "Show 5 more" on a set that the read no longer shows answers 'gone' before any spend is reserved (Codex r14b #2).
-- client-safe: signature, return shape, security, search_path and grants unchanged; 'gone' is an existing answer (the edge function returns 409).
--
-- diffed against: _clarify_more_begin: 20261127075110_p1733_fix_round_9.sql (the lines marked P1733 r14 changed).
--
-- Since round 13 get_clarify_topics hides a set once a newer press or a newer set of its owner exists in its thread, compared by the press's copied
-- (created_at, id). _clarify_more_begin did not check this, so a second tab still showing the older list could start a charged run whose topics are
-- then hidden. The check is the read's own condition, made under the set's row lock taken just above.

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
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE; -- P1733 r9: own set first, before the sweep holds any other
  IF NOT FOUND OR v_s.owner_id IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- P1733 r14: a set the read no longer shows (a newer press or a newer set of its owner in its thread, as in get_clarify_topics since round 13)
  -- spends nothing: a tab still showing the old list would pay for topics nobody sees (Codex r14b #2)
  IF EXISTS (SELECT 1 FROM public.clarify_drafts n WHERE n.thread_root_id = v_s.thread_root_id AND n.owner_id = v_s.owner_id AND n.is_press -- P1733 r14
               AND (n.created_at, n.id) > (v_s.press_created_at, v_s.press_id)) -- P1733 r14
     OR EXISTS (SELECT 1 FROM public.clarify_topic_sets o WHERE o.thread_root_id = v_s.thread_root_id AND o.owner_id = v_s.owner_id -- P1733 r14
               AND (o.press_created_at, o.press_id) > (v_s.press_created_at, v_s.press_id)) THEN -- P1733 r14
    RETURN jsonb_build_object('status', 'gone'); -- P1733 r14
  END IF; -- P1733 r14
  PERFORM public._clarify_topics_sweep(p_owner); -- P1733 r9: after the own lock; SKIP LOCKED, so it never waits
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set; -- P1733 r9: the sweep may have failed this set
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
