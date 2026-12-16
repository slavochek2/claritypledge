-- P1632 test: the spend of reading an uploaded file. Same caps as a Clarify run, release and settle rules, service-role only. Needs p1632_helpers.sql first.
DO $t$
DECLARE
  u uuid := pg_temp.u(); o uuid := pg_temp.o(); r jsonb; d uuid; res uuid; res2 uuid; n int; i int; row_ public.mirror_ai_spend; ok boolean; e text; b jsonb; fn text;
BEGIN
  PERFORM pg_temp.chk('two accounts', u IS NOT NULL AND o IS NOT NULL AND u <> o);

  -- 1. who may call
  FOREACH fn IN ARRAY ARRAY['public._clarify_file_reserve(uuid, numeric)', 'public._clarify_file_settle(uuid, uuid, numeric)'] LOOP
    PERFORM pg_temp.chk('service_role may run ' || fn, has_function_privilege('service_role', fn, 'EXECUTE'));
    PERFORM pg_temp.chk('authenticated may not run ' || fn, NOT has_function_privilege('authenticated', fn, 'EXECUTE'));
    PERFORM pg_temp.chk('anon may not run ' || fn, NOT has_function_privilege('anon', fn, 'EXECUTE'));
  END LOOP;
  PERFORM pg_temp.chk('a signed-in person calling reserve is refused', pg_temp.err(u, format('public._clarify_file_reserve(%L, 0.35)', u)) LIKE '42501%');
  PERFORM pg_temp.chk('a signed-in person calling settle is refused', pg_temp.err(u, format('public._clarify_file_settle(%L, %L, 0.1)', u, gen_random_uuid())) LIKE '42501%');
  PERFORM pg_temp.chk('both are security definer with an empty search_path', (SELECT count(*) FROM pg_proc p WHERE p.proname IN ('_clarify_file_reserve', '_clarify_file_settle') AND p.prosecdef
      AND p.proconfig IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')) = 2);

  -- 2. reserve: one row in the canvas bucket at the extraction price
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';
  res := public._clarify_file_reserve(u, NULL);
  PERFORM pg_temp.chk('reserve gives an id', res IS NOT NULL);
  SELECT s.* INTO row_ FROM public.mirror_ai_spend s WHERE s.id = res;
  PERFORM pg_temp.chk('the row is the owner''s, canvas, reserved at extract_max_usd', row_.owner_id = u AND row_.bucket = 'canvas' AND row_.state = 'reserved'
     AND row_.reserved_usd = (public._mirror_limits() ->> 'extract_max_usd')::numeric AND row_.actual_usd IS NULL, row_::text);
  res2 := public._clarify_file_reserve(u, 0.1);
  PERFORM pg_temp.chk('an explicit lower price is honoured', (SELECT reserved_usd FROM public.mirror_ai_spend WHERE id = res2) = 0.1);

  -- 3. bad arguments
  FOREACH fn IN ARRAY ARRAY['0', '-1', '0.36', '100'] LOOP
    e := '';
    BEGIN PERFORM public._clarify_file_reserve(u, fn::numeric); EXCEPTION WHEN OTHERS THEN e := SQLSTATE; END;
    PERFORM pg_temp.chk('reserve of ' || fn || ' is refused (22023)', e = '22023', e);
  END LOOP;
  e := '';
  BEGIN PERFORM public._clarify_file_reserve(NULL, 0.1); EXCEPTION WHEN OTHERS THEN e := SQLSTATE; END;
  PERFORM pg_temp.chk('reserve for nobody is refused', e = '22023', e);

  -- 4. settle: charged what it cost, once
  PERFORM pg_temp.chk('settle says it settled', public._clarify_file_settle(u, res, 0.12) IS TRUE);
  SELECT s.* INTO row_ FROM public.mirror_ai_spend s WHERE s.id = res;
  PERFORM pg_temp.chk('settled at the actual cost', row_.state = 'settled' AND row_.actual_usd = 0.12 AND row_.settled_at IS NOT NULL, row_::text);
  PERFORM pg_temp.chk('settling again changes nothing and says so', public._clarify_file_settle(u, res, 0.30) IS FALSE
     AND (SELECT actual_usd FROM public.mirror_ai_spend WHERE id = res) = 0.12);
  PERFORM pg_temp.chk('another person cannot settle it (CONTROL: the owner could, above)', public._clarify_file_settle(o, res2, 0.05) IS FALSE
     AND (SELECT state FROM public.mirror_ai_spend WHERE id = res2) = 'reserved');
  PERFORM pg_temp.chk('an unknown id settles nothing', public._clarify_file_settle(u, gen_random_uuid(), 0.05) IS FALSE);
  -- the function and the read are separate statements: a subquery in the same statement reads the snapshot from before the function wrote
  ok := public._clarify_file_settle(u, res2, NULL);
  PERFORM pg_temp.chk('release (NULL): the call never went out', ok IS TRUE
     AND (SELECT state || coalesce(actual_usd::text, '-') FROM public.mirror_ai_spend WHERE id = res2) = 'released-');
  res2 := public._clarify_file_reserve(u, 0.2);
  ok := public._clarify_file_settle(u, res2, -5);
  PERFORM pg_temp.chk('a negative cost is charged as 0, never a credit', ok IS TRUE
     AND (SELECT actual_usd FROM public.mirror_ai_spend WHERE id = res2) = 0);
  -- a draft run's reservation belongs to the draft's own functions
  r := pg_temp.rpc(u, $q$public.clarify_start_file('a.txt', E'one line\n\nanother line')$q$);
  d := (r ->> 'draft_id')::uuid;
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';
  b := public._clarify_begin_run(d);
  PERFORM pg_temp.chk('setup: the draft runs', b ->> 'status' = 'run', b::text);
  PERFORM pg_temp.chk('a draft run''s reservation is not settled through the file function', public._clarify_file_settle(u, (b ->> 'run_token')::uuid, 0.01) IS FALSE
     AND (SELECT state FROM public.mirror_ai_spend WHERE id = (b ->> 'run_token')::uuid) = 'reserved');
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = d;
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';

  -- 5. the caps are the runs' caps. Per person: $6.00 a day (17 x 0.35 = 5.95 fits, an 18th does not)
  FOR i IN 1..17 LOOP
    res := public._clarify_file_reserve(u, NULL);
    PERFORM pg_temp.chk('reservation ' || i || ' of 17 fits', res IS NOT NULL);
  END LOOP;
  PERFORM pg_temp.chk('the 18th is refused (the $6.00 a day)', public._clarify_file_reserve(u, NULL) IS NULL);
  PERFORM pg_temp.chk('CONTROL: a small one still fits under the cap', public._clarify_file_reserve(u, 0.05) IS NOT NULL);
  PERFORM pg_temp.chk('another person is not held by this person''s cap', public._clarify_file_reserve(o, NULL) IS NOT NULL);
  -- a Clarify run for the same person is held by the same sum (extraction spend counts against runs)
  r := pg_temp.rpc(u, $q$public.clarify_start_file('b.txt', E'one line\n\nanother line')$q$);
  d := (r ->> 'draft_id')::uuid;
  b := public._clarify_begin_run(d);
  PERFORM pg_temp.chk('the run is capped by what extraction already reserved', b ->> 'status' = 'capped', b::text);
  -- ... and an abandoned reservation (never settled) still counts at its full price, as an abandoned run does after _clarify_sweep
  PERFORM pg_temp.chk('the reservations were never settled, yet counted', (SELECT count(*) FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas' AND state = 'reserved') = 18);
  -- releasing frees the room: the same run, after releasing one reservation, is not capped
  PERFORM public._clarify_file_settle(u, (SELECT id FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas' AND reserved_usd = 0.35 LIMIT 1), NULL);
  PERFORM public._clarify_file_settle(u, (SELECT id FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas' AND reserved_usd = 0.35 AND state = 'reserved' LIMIT 1), NULL);
  r := pg_temp.rpc(u, $q$public.clarify_start_file('c.txt', E'one line\n\nanother line')$q$);
  PERFORM pg_temp.chk('CONTROL: after two releases a run is accepted', r ->> 'status' = 'started', r::text);
  b := public._clarify_begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.chk('CONTROL: after two releases the run is not capped', b ->> 'status' = 'run', b::text);
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state IN ('queued', 'running', 'capped');

  -- 6. the count: 60 a day, a settled one counts, a released one does not
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';
  FOR i IN 1..60 LOOP
    res := public._clarify_file_reserve(u, 0.01);
    PERFORM pg_temp.chk('count ' || i || ' of 60 fits', res IS NOT NULL);
  END LOOP;
  PERFORM pg_temp.chk('the 61st is refused (60 a day)', public._clarify_file_reserve(u, 0.01) IS NULL);
  PERFORM public._clarify_file_settle(u, res, 0.01);
  PERFORM pg_temp.chk('a settled one still counts', public._clarify_file_reserve(u, 0.01) IS NULL);
  PERFORM public._clarify_file_settle(u, (SELECT id FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas' AND state = 'reserved' LIMIT 1), NULL);
  PERFORM pg_temp.chk('a released one does not count: one more fits', public._clarify_file_reserve(u, 0.01) IS NOT NULL);
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';
  DELETE FROM public.mirror_ai_spend WHERE owner_id = o AND bucket = 'canvas';
END
$t$;
