-- P1632 test (r18): the guess context carries the owner's vote on the point, and the owner's own lines are not crowded out by other people's. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); d uuid; g uuid; b jsonb; n_own integer; n_all integer;
BEGIN
  -- the owner's vote travels with the point
  d := pg_temp.press('STUB-TOPICS Vote travels r18', false);
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  UPDATE public.point_positions SET "position" = 'somewhat_disagree' WHERE point_id = (pg_temp.d(d)).point_id AND user_id = u;
  b := pg_temp.begin_run(g);
  PERFORM pg_temp.rec('begins', b ->> 'status' = 'run', b::text);
  PERFORM pg_temp.rec('somewhat disagree reads as disagree', b -> 'context' -> 'point' ->> 'owner_position' = 'disagree', (b -> 'context' -> 'point')::text);

END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); d uuid; g uuid; b jsonb; n_own integer; n_all integer; ids uuid[];
BEGIN
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state IN ('queued', 'running');
  d := pg_temp.press('STUB-TOPICS Crowd r18', false);
  -- 70 older lines by the owner, then 150 newer lines by someone else: the newest 100 would all be the other person's
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at)
  SELECT pg_temp.conv(), u, 'owner line ' || i || ' about the topic r18', 'message', clock_timestamp() - interval '2 hours' + (i || ' seconds')::interval FROM generate_series(1, 70) i;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, created_at)
  SELECT pg_temp.conv(), o, 'other line ' || i || ' says something else r18', 'message', clock_timestamp() - interval '1 hour' + (i || ' seconds')::interval FROM generate_series(1, 150) i;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at) VALUES (pg_temp.conv(), o, 'session|2026-01-01T00:00:00Z|1 r18', 'message', 'outside_rounds', clock_timestamp());
  SELECT array_agg(m.id) INTO ids FROM public.chat_messages m WHERE m.conversation_id = pg_temp.conv() AND m.body LIKE '%r18';
  UPDATE public.clarify_drafts SET sent_ids = sent_ids || ids WHERE id = d;
  g := (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(g);
  SELECT count(*) FILTER (WHERE e ->> 'who' = 'owner'), count(*) INTO n_own, n_all FROM jsonb_array_elements(b -> 'context' -> 'rows') e;
  PERFORM pg_temp.rec('the run holds at most 100 rows', n_all <= 100 AND n_all > 0, n_all::text);
  PERFORM pg_temp.rec('a session marker row is no row of the context', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b -> 'context' -> 'rows') e WHERE e ->> 'text' LIKE 'session|%'), left(b::text, 100));
  PERFORM pg_temp.rec('the owner keeps at least 60 places', n_own >= 60, format('owner %s of %s', n_own, n_all));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
