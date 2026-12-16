-- P1632 test (round 11): the answer to the takeaway question (thread mode ask_takeaway) is the owner's answer: up to 10,000 characters (spec section "What a typed message does"), and the
-- point run it starts receives it WHOLE, not cut to 500. A typed point instruction still stops at 500. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.th(p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; root uuid; r jsonb; nd uuid; b jsonb; long2k text := repeat('word ', 400); long9k text := repeat('abcd ', 1800); n integer;
BEGIN
  -- a press thread in "point" mode: 500
  d := pg_temp.press('STUB-TOPICS Takeaway limit r21', false);
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.rec('point mode: 500', public._clarify_message_limit(root, u) = 500);
  -- the point draft asks "What did you take from it?" (its latest draft is a point in state ask)
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Takeaway ask r21', false);
  UPDATE public.clarify_drafts SET state = 'ask' WHERE id = d;
  root := (pg_temp.d(d)).thread_root_id;
  PERFORM pg_temp.rec('setup: mode is ask_takeaway', public._clarify_thread_mode(root, u) = 'ask_takeaway');
  PERFORM pg_temp.rec('ask_takeaway shows 10000 to the client', public._clarify_message_limit(root, u) = 10000 AND (pg_temp.th(root) ->> 'message_limit')::int = 10000, pg_temp.th(root)::text);
  -- an answer of 2,000 characters is accepted and the run gets it whole
  r := pg_temp.say(root, long2k);
  nd := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('2000 characters accepted', r ->> 'status' = 'started', left(r::text, 150));
  b := pg_temp.begin_run(nd);
  PERFORM pg_temp.rec('the point run begins', b ->> 'status' = 'run', left(b::text, 150));
  PERFORM pg_temp.rec('the run gets all 2000 characters', char_length(b ->> 'owner_instruction') >= char_length(btrim(long2k)), char_length(b ->> 'owner_instruction')::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; root uuid; r jsonb; nd uuid; b jsonb; long9k text := repeat('abcd ', 1800); n integer;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Takeaway nine k r21', false);
  UPDATE public.clarify_drafts SET state = 'ask' WHERE id = d;
  root := (pg_temp.d(d)).thread_root_id;
  r := pg_temp.say(root, long9k);
  nd := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(nd);
  n := char_length(b ->> 'owner_instruction');
  PERFORM pg_temp.rec('9000 characters reach the run whole', r ->> 'status' = 'started' AND n >= char_length(btrim(long9k)), n::text);
  PERFORM pg_temp.rec('10001 is refused', pg_temp.err(u, format('public.clarify_message(%L, %L)', root, repeat('x', 10001))) LIKE '22023%' OR pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, repeat('x', 10001))) ->> 'status' = 'refused');
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; root uuid; r jsonb; nd uuid; b jsonb;
BEGIN
  -- CONTROL: a typed point instruction (a refine in point mode, 500 allowed) is not changed, and a longer one is refused in point mode
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Typed instruction r21', false);
  root := (pg_temp.d(d)).thread_root_id;
  r := pg_temp.say(root, repeat('y', 500));
  nd := (r ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(nd);
  PERFORM pg_temp.rec('CONTROL: a 500-character typed instruction reaches the run as typed', char_length(b ->> 'owner_instruction') = 500, char_length(COALESCE(b ->> 'owner_instruction', ''))::text);
  PERFORM pg_temp.rec('CONTROL: 501 characters are refused in point mode', pg_temp.err(u, format('public.clarify_message(%L, %L)', root, repeat('y', 501))) LIKE '22023%', pg_temp.err(u, format('public.clarify_message(%L, %L)', root, repeat('y', 501))));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
