-- P1632 test: round 13 (browser bugs): a story-button thread reads only its own rows; a pasted answer is always split. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
DO $t$
DECLARE u uuid := pg_temp.u(); old uuid; r jsonb; root uuid; d uuid; b jsonb; x public.clarify_drafts; k text; paste text;
BEGIN
  -- 1: an older Mirror message with a reason is not read by a story-button thread
  PERFORM pg_temp.idle();
  old := pg_temp.msg(u, 'STUB-REASON an older unrelated message r13');
  FOREACH k IN ARRAY ARRAY['story', 'for_point'] LOOP
    PERFORM pg_temp.idle();
    r := CASE k WHEN 'story' THEN pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ELSE pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', k, pg_temp.point(u, 'private', 'P1632 r13 ' || k))) END;
    root := (r ->> 'thread_root_id')::uuid;
    r := pg_temp.say(root, 'Just my own words here r13');
    d := (r ->> 'draft_id')::uuid;
    b := CASE WHEN (pg_temp.d(d)).kind = 'point' THEN pg_temp.begin_run(d) ELSE public._clarify_begin_run(d) END;
    PERFORM pg_temp.rec('1 no older row: ' || k, b::text NOT LIKE '%older unrelated%' AND NOT (old = ANY (COALESCE((pg_temp.d(d)).sent_ids, '{}'))), left(b::text, 300));
  END LOOP;
  -- 1 CONTROL: a plain Mirror New point still reads the Mirror
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, 'public.clarify_start_chat(' || quote_literal(pg_temp.conv()) || ')');
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('1 CONTROL a whole-Mirror press reads the Mirror', b::text LIKE '%older unrelated%', left(b::text, 300));

  -- 2: the browser's paste, and variants of its random token: always split into lines, as on the other paths
  FOREACH k IN ARRAY ARRAY['mx8nb510jb5', 'ab12', 'x9', '10:30', 'mx8lx43lpro', ''] LOOP
    PERFORM pg_temp.idle();
    paste := format(E'Anna: STUB-REASON I moved our standup to async notes %s\nBob: STUB-REASON That was a mistake\nAnna: STUB-REASON Later I moved our standup to async notes %s\nBob: STUB-REASON Then nobody read the notes for a month %s', k, k, k);
    root := (pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ->> 'thread_root_id')::uuid;
    r := pg_temp.say(root, paste);
    d := (r ->> 'draft_id')::uuid;
    x := pg_temp.d(d);
    -- 2 and 3: a pasted answer to Share a Story is a tick list of its own lines at once; no point press runs, so nothing else is read
    PERFORM pg_temp.rec('3 ticks at once: ' || k, r ->> 'kind' = 'story' AND r ->> 'state' = 'ticks' AND x.kind = 'story' AND x.state = 'ticks' AND cardinality(x.plan_lines) = 4
                        AND x.source_file_id IS NOT NULL AND x.visibility = 'public' AND x.owes_takeaway
                        AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts p WHERE p.thread_root_id = root AND p.kind = 'point'), r::text);
    PERFORM pg_temp.rec('3 the thread asks for ticks: ' || k, pg_temp.rpc(u, format('public.get_clarify_thread(%L)', root)) ->> 'mode' = 'ticks');
  END LOOP;
  -- 3 CONTROL: plain words to Share a Story still go to the point press, as before
  PERFORM pg_temp.idle();
  root := (pg_temp.rpc(u, 'public.clarify_start_story(''story'')') ->> 'thread_root_id')::uuid;
  r := pg_temp.say(root, 'I moved our standup to async notes because nobody listened r13');
  PERFORM pg_temp.rec('3 CONTROL plain words make a point press', r ->> 'kind' = 'point' AND (pg_temp.d((r ->> 'draft_id')::uuid)).state = 'queued', r::text);
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok),
      substr((SELECT string_agg(name || CASE WHEN current_setting('p1632.info', true) = 'on' THEN ' {' || info || '}' ELSE '' END, ' | ') FROM t_fail), COALESCE(NULLIF(current_setting('p1632.off', true), '')::int, 1), 560);
  END IF;
END $t$;
