-- P1632 test (r17, decision 28): _clarify_topics_no_more marks an idle set exhausted, by press id or set id, and touches nothing else. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;

DO $t$
DECLARE d uuid; d2 uuid; s uuid; s2 uuid;
BEGIN
  d := pg_temp.press('STUB-TOPICS One topic r17n', false);
  SELECT id INTO s FROM public.clarify_topic_sets WHERE press_draft_id = d;
  PERFORM pg_temp.rec('a press makes an idle set', (SELECT more_state FROM public.clarify_topic_sets WHERE id = s) = 'idle');
  PERFORM public._clarify_topics_no_more(d);
  PERFORM pg_temp.rec('by press id: exhausted', (SELECT more_state FROM public.clarify_topic_sets WHERE id = s) = 'exhausted');
  PERFORM public._clarify_topics_no_more(d);
  PERFORM pg_temp.rec('a repeat changes nothing', (SELECT more_state FROM public.clarify_topic_sets WHERE id = s) = 'exhausted');

  d2 := pg_temp.press('STUB-TOPICS Another topic r17n', false);
  SELECT id INTO s2 FROM public.clarify_topic_sets WHERE press_draft_id = d2;
  UPDATE public.clarify_topic_sets SET more_state = 'running' WHERE id = s2;
  PERFORM public._clarify_topics_no_more(s2);
  PERFORM pg_temp.rec('a running set is never touched', (SELECT more_state FROM public.clarify_topic_sets WHERE id = s2) = 'running');
  UPDATE public.clarify_topic_sets SET more_state = 'idle' WHERE id = s2;
  PERFORM public._clarify_topics_no_more(s2);
  PERFORM pg_temp.rec('by set id: exhausted', (SELECT more_state FROM public.clarify_topic_sets WHERE id = s2) = 'exhausted');
  PERFORM public._clarify_topics_no_more(gen_random_uuid());
  PERFORM pg_temp.rec('an unknown id does nothing', true);
  PERFORM pg_temp.rec('the client roles cannot call it', NOT has_function_privilege('authenticated', 'public._clarify_topics_no_more(uuid)', 'EXECUTE')
                      AND NOT has_function_privilege('anon', 'public._clarify_topics_no_more(uuid)', 'EXECUTE'));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
