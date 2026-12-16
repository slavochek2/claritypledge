-- P1632 test (round 11, batch 2): a dead guess run is swept and settled; a capped guess run leaves a mark the read model reports; the owner's own chat messages near a card
-- reach the guess context on place B. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.th(p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.guess_row() RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE d uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Sweep guess ' || gen_random_uuid()::text, false);
  RETURN (pg_temp.pub_point(d, 'private') -> 'offer' ->> 'draft_id')::uuid;
END $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); g uuid; g2 uuid; sp uuid; b jsonb;
BEGIN
  -- 1. a guess run whose call died: older than 5 minutes it ends as the question, and its reservation is charged in full
  g := pg_temp.guess_row();
  b := pg_temp.begin_run(g);
  sp := (pg_temp.d(g)).spend_id;
  PERFORM pg_temp.rec('setup: the guess run is running with a reservation', b ->> 'status' = 'run' AND sp IS NOT NULL AND (SELECT state FROM public.mirror_ai_spend WHERE id = sp) = 'reserved', b::text);
  PERFORM pg_temp.rec('a begin on a running guess answers busy', public._clarify_guess_begin(g) ->> 'status' = 'busy');
  PERFORM public._clarify_sweep(u);
  PERFORM pg_temp.rec('CONTROL: a fresh running guess is left alone', (pg_temp.d(g)).guess_state = 'running' AND (SELECT state FROM public.mirror_ai_spend WHERE id = sp) = 'reserved');
  UPDATE public.clarify_drafts SET updated_at = now() - interval '6 minutes' WHERE id = g;
  PERFORM public._clarify_sweep(u);
  PERFORM pg_temp.rec('a dead guess run is ended as the question', (pg_temp.d(g)).state = 'ask' AND (pg_temp.d(g)).run_kind IS NULL AND (pg_temp.d(g)).guess_state IS NULL, to_jsonb(pg_temp.d(g))::text);
  PERFORM pg_temp.rec('its reservation is settled in full', (SELECT state || '/' || (actual_usd = reserved_usd)::text FROM public.mirror_ai_spend WHERE id = sp) = 'settled/true', (SELECT state FROM public.mirror_ai_spend WHERE id = sp));
  -- CONTROL: an old QUEUED guess (never started) is still waiting, nothing was reserved for it
  g2 := pg_temp.guess_row();
  UPDATE public.clarify_drafts SET updated_at = now() - interval '6 minutes' WHERE id = g2;
  PERFORM public._clarify_sweep(u);
  PERFORM pg_temp.rec('CONTROL: an old queued guess still waits', (pg_temp.d(g2)).guess_state = 'queued' AND (pg_temp.d(g2)).run_kind = 'guess', to_jsonb(pg_temp.d(g2))::text);
  -- and begin itself sweeps: a dead run answers gone, not busy for ever
  g := pg_temp.guess_row();
  PERFORM pg_temp.begin_run(g);
  UPDATE public.clarify_drafts SET updated_at = now() - interval '6 minutes' WHERE id = g;
  PERFORM pg_temp.rec('begin on a dead guess run no longer answers busy', public._clarify_guess_begin(g) ->> 'status' = 'gone', public._clarify_guess_begin(g)::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); g uuid; b jsonb; i integer; e jsonb; root uuid;
BEGIN
  -- 2. a capped guess run: the row says the guesses stopped, so the client offers "Write it myself"
  g := pg_temp.guess_row();
  root := (pg_temp.d(g)).thread_root_id;
  FOR i IN 1..17 LOOP PERFORM public._clarify_file_reserve(u, NULL); END LOOP;
  b := public._clarify_guess_begin(g);
  PERFORM pg_temp.rec('setup: the guess run is capped', b ->> 'status' = 'capped', b::text);
  e := (SELECT x FROM jsonb_array_elements(pg_temp.th(root) -> 'drafts') x WHERE x ->> 'id' = g::text);
  PERFORM pg_temp.rec('the read model says the guesses stopped (capped)', e ->> 'error_code' = 'capped' AND e ->> 'guess_state' IS NULL AND e ->> 'run_kind' = 'guess', e::text);
  PERFORM pg_temp.rec('and the question is still asked', pg_temp.th(root) ->> 'mode' IN ('ask_takeaway', 'ask_reason'), pg_temp.th(root) ->> 'mode');
  DELETE FROM public.mirror_ai_spend WHERE owner_id = u AND bucket = 'canvas';
  -- CONTROL: a guess row that is waiting carries no such mark
  g := pg_temp.guess_row();
  e := (SELECT x FROM jsonb_array_elements(pg_temp.th((pg_temp.d(g)).thread_root_id) -> 'drafts') x WHERE x ->> 'id' = g::text);
  PERFORM pg_temp.rec('CONTROL: a waiting guess row has no capped mark', e ->> 'error_code' IS NULL AND e ->> 'guess_state' = 'queued', e::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; p uuid; card uuid; r jsonb; b jsonb;
BEGIN
  -- 6. place B started from a chat card: the owner's own messages around the card are in the context (not only the owner's replies in the thread)
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Card context r22', false);
  PERFORM pg_temp.pub_point(d, 'private');
  p := (pg_temp.d(d)).point_id;
  card := (SELECT s.message_id FROM public.point_chat_shares s WHERE s.point_id = p ORDER BY s.created_at DESC LIMIT 1);
  PERFORM pg_temp.msg(u, 'The lift was out again so I walked up the stairs r22');
  PERFORM pg_temp.idle();
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L, NULL, NULL, %L)', 'for_point', p, card));
  PERFORM pg_temp.rec('setup: place B from the card', r ->> 'status' = 'started' AND (pg_temp.d((r ->> 'draft_id')::uuid)).guess_place = 'B', r::text);
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('the owner''s own message near the card reaches the run', b::text LIKE '%walked up the stairs%', left(b::text, 400));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
