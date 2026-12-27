#!/bin/bash
# scripts/test-p1908-breakouts.sh — P1908: breakout rooms on the real functions, with a set clock.
# Runs on the active TEST server inside ONE transaction that is always rolled back (the P1892 harness's shape): the people,
# chats, calls and settings it changes exist only there.
#
#   scripts/test-p1908-breakouts.sh                      the functions as deployed on TEST
#   scripts/test-p1908-breakouts.sh --with FILE.sql ...  apply these (not yet deployed) migrations first, same rollback
#
# now() stands still inside a transaction, so time passes by moving the call's timestamps back (age).
# Exit 0 = every check passed; 1 = a check failed or the SQL did not run.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
PRE=()
if [ "${1:-}" = "--with" ]; then shift; PRE=("$@"); fi
checks() { cat <<'SQL'
SET LOCAL lock_timeout = '20s';
CREATE TEMP TABLE chk(n serial, ok boolean, what text, got text) ON COMMIT DROP;
CREATE TEMP TABLE me(i int PRIMARY KEY, id uuid DEFAULT gen_random_uuid(), ses uuid DEFAULT gen_random_uuid()) ON COMMIT DROP;
GRANT SELECT ON me TO authenticated;
INSERT INTO me(i) SELECT generate_series(1, 40);
INSERT INTO auth.users(id, email, aud, role, is_anonymous)
  SELECT id, 'p1908-' || id || '@example.invalid', 'authenticated', 'authenticated', false FROM me;
INSERT INTO auth.sessions(id, user_id) SELECT ses, id FROM me;
INSERT INTO public.profiles(id, name, slug, email) SELECT id, 'P1908 ' || i, 'p1908-' || id, 'p1908-' || id || '@example.invalid' FROM me ON CONFLICT (id) DO NOTHING;
UPDATE public.chat_call_settings SET founder_only = false WHERE id;
UPDATE public.plan_settings SET enforce = true, free_length_from = now() - interval '1 day';
UPDATE public.chat_call_meter SET minutes = 0, mb = 0 WHERE month = public._chat_call_month();
UPDATE public.chat_call_sweep_state SET last_ok_at = now(), lease_id = '00000000-0000-4000-8000-000000001908', lease_until = now() + interval '1 hour' WHERE id;
UPDATE public.transcribe_channel_posting SET enabled_at = now() - interval '1 day' WHERE singleton;

CREATE FUNCTION pg_temp.u(int) RETURNS uuid LANGUAGE sql AS 'SELECT id FROM me WHERE i = $1';
CREATE FUNCTION pg_temp.is(text, text, text) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO chk(ok, what, got) VALUES ($2 IS NOT DISTINCT FROM $3, $1, format('got %s, want %s', $2, $3)) $f$;
-- Runs SQL as a signed-in browser would (role and token); 'ok' or the SQLSTATE.
CREATE FUNCTION pg_temp.by(int, text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE r text := 'ok'; BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', id, 'role', 'authenticated', 'session_id', ses)::text, true) FROM me WHERE i = $1;
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE $2; EXCEPTION WHEN OTHERS THEN r := SQLSTATE; END;
  RESET ROLE; RETURN r; END $f$;
CREATE FUNCTION pg_temp.pass(p_who int, p_conv uuid, p_room uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS
  $f$ BEGIN RETURN public.chat_call_issue_pass(pg_temp.u(p_who), p_conv, (SELECT ses FROM me WHERE i = p_who), p_room);
  EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('err', SQLSTATE); END $f$;
CREATE FUNCTION pg_temp.missed(p_who int, p_conv uuid, p_call uuid) RETURNS jsonb LANGUAGE plpgsql AS
  $f$ BEGIN RETURN public.chat_call_issue_pass_missed(pg_temp.u(p_who), p_conv, (SELECT ses FROM me WHERE i = p_who), p_call);
  EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('err', SQLSTATE); END $f$;
-- Where someone is, the room they are given, and whether they are asked: 'main,2,true'.
CREATE FUNCTION pg_temp.at_(p_conv uuid, p_who int) RETURNS text LANGUAGE sql AS
  $f$ SELECT COALESCE((SELECT r.position::text FROM public.chat_breakout_rooms r WHERE r.id = p.current_room), 'main') || ','
          || COALESCE((SELECT r.position::text FROM public.chat_breakout_rooms r WHERE r.id = p.assigned_room), 'none') || ',' || p.prompt
        FROM public.chat_breakout_people p JOIN public.chat_breakout_sessions s ON s.id = p.session_id JOIN public.chat_calls c ON c.id = s.call_id
       WHERE c.conversation_id = p_conv AND p.user_id = pg_temp.u(p_who) ORDER BY s.opened_at DESC LIMIT 1 $f$;
CREATE FUNCTION pg_temp.k(uuid) RETURNS uuid LANGUAGE sql AS 'SELECT id FROM public.chat_calls WHERE conversation_id = $1 ORDER BY (ended_at IS NULL) DESC, started_at DESC LIMIT 1';
CREATE FUNCTION pg_temp.b(uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT breakout FROM public.chat_calls WHERE id = pg_temp.k($1)';
CREATE FUNCTION pg_temp.r(p_conv uuid, p_n int) RETURNS uuid LANGUAGE sql AS 'SELECT CASE WHEN p_n > 0 THEN (pg_temp.b(p_conv) #>> ARRAY[''rooms'', (p_n - 1)::text, ''id''])::uuid END';
CREATE FUNCTION pg_temp.no(p_conv uuid, p_room text) RETURNS text LANGUAGE sql AS
  $f$ SELECT COALESCE((SELECT n::text FROM jsonb_array_elements(pg_temp.b(p_conv) -> 'rooms') WITH ORDINALITY q(x, n) WHERE x ->> 'id' = p_room), CASE WHEN p_room IS NULL THEN '0' ELSE '?' END) $f$;
-- "assigned/current/prompt/present", rooms by their number, 0 = main.
CREATE FUNCTION pg_temp.at(p_who int, p_conv uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT concat_ws('/', pg_temp.no(p_conv, p ->> 'assigned'), pg_temp.no(p_conv, p ->> 'current'), p ->> 'prompt', p ->> 'present')
    FROM (SELECT pg_temp.b(p_conv) -> 'people' -> pg_temp.u(p_who)::text AS p) x WHERE p IS NOT NULL $f$;
CREATE FUNCTION pg_temp.rooms(int) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_agg(jsonb_build_object('name', 'Breakout ' || n)) FROM generate_series(1, $1) n $f$;
CREATE FUNCTION pg_temp.keep(uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT jsonb_agg(jsonb_build_object('id', x ->> 'id', 'name', x ->> 'name')) FROM jsonb_array_elements(pg_temp.b($1) -> 'rooms') x $f$;
CREATE FUNCTION pg_temp.ppl(VARIADIC int[]) RETURNS jsonb LANGUAGE sql AS   -- who, room number (0 = main), ...
  $f$ SELECT jsonb_object_agg(pg_temp.u($1[n]), CASE WHEN $1[n + 1] > 0 THEN $1[n + 1] - 1 END) FROM generate_series(1, cardinality($1), 2) n $f$;
CREATE FUNCTION pg_temp.open_(p_who int, p_conv uuid, p_rooms int, p_people jsonb DEFAULT '{}', p_seconds int DEFAULT NULL) RETURNS text LANGUAGE sql AS
  $f$ SELECT pg_temp.by(p_who, format('SELECT public.chat_call_breakout_open(%L, %L, %L, %L)', pg_temp.k(p_conv), pg_temp.rooms(p_rooms), p_people, p_seconds)) $f$;
CREATE FUNCTION pg_temp.edit(p_who int, p_conv uuid, p_rooms jsonb, p_people jsonb DEFAULT '{}', p_timer boolean DEFAULT false, p_seconds int DEFAULT NULL) RETURNS text LANGUAGE sql AS
  $f$ SELECT pg_temp.by(p_who, format('SELECT public.chat_call_breakout_edit(%L, %L, %L, %L, %L)', pg_temp.k(p_conv), p_rooms, p_people, p_timer, p_seconds)) $f$;
CREATE FUNCTION pg_temp.close_(p_who int, p_conv uuid, p_now boolean DEFAULT false) RETURNS text LANGUAGE sql AS
  $f$ SELECT pg_temp.by(p_who, format('SELECT public.chat_call_breakout_close(%L, %L)', pg_temp.k(p_conv), p_now)) $f$;
CREATE FUNCTION pg_temp.age(p_conv uuid, p_by interval) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  UPDATE public.chat_calls SET started_at = started_at - p_by, ends_at = ends_at - p_by WHERE conversation_id = p_conv AND ended_at IS NULL;
  UPDATE public.chat_call_watch w SET counted_at = counted_at - p_by, heard_at = heard_at - p_by, alone_since = alone_since - p_by, empty_since = empty_since - p_by
    FROM public.chat_calls c WHERE c.id = w.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_call_seen s SET joined_at = joined_at - p_by, last_seen = last_seen - p_by, gone_at = gone_at - p_by FROM public.chat_calls c WHERE c.id = s.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_call_passes p SET issued_at = issued_at - p_by FROM public.chat_calls c WHERE c.id = p.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_breakout_sessions s SET opened_at = opened_at - p_by, timer_ends_at = timer_ends_at - p_by, close_at = close_at - p_by, host_gone_at = host_gone_at - p_by,
         host_missed_at = host_missed_at - p_by, closed_at = closed_at - p_by FROM public.chat_calls c WHERE c.id = s.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_breakout_people p SET moved_at = moved_at - p_by, muted_at = muted_at - p_by FROM public.chat_breakout_sessions s, public.chat_calls c
   WHERE s.id = p.session_id AND c.id = s.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_breakout_stays t SET started_at = t.started_at - p_by, ended_at = t.ended_at - p_by FROM public.chat_calls c WHERE c.id = t.call_id AND c.conversation_id = p_conv;
END $f$;
-- One sweep; p_who = person, room number (0 = main), ...; a person listed twice is on two connections.
CREATE FUNCTION pg_temp.sweep(p_conv uuid, VARIADIC p_who int[]) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE j jsonb; x uuid := pg_temp.k(p_conv); BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('identity', m.id, 'sid', 'S' || m.i || 'R' || p_who[n + 1], 'session', m.ses, 'camera', false, 'room', pg_temp.r(p_conv, p_who[n + 1]),
           'joined_at', extract(epoch FROM COALESCE((SELECT s.joined_at FROM public.chat_call_seen s WHERE s.call_id = x AND s.sid = 'S' || m.i || 'R' || p_who[n + 1]), now())))), '[]')
    INTO j FROM generate_series(1, cardinality(p_who), 2) n JOIN me m ON m.i = p_who[n];
  RETURN public.chat_call_sweep_calls('00000000-0000-4000-8000-000000001908', jsonb_build_array(jsonb_build_object('call_id', x, 'room_exists', true, 'participants', j))) -> x::text;
END $f$;
CREATE FUNCTION pg_temp.premium(int) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO public.user_plans(user_id, status, current_period_end, stripe_customer_id, stripe_subscription_id) VALUES (pg_temp.u($1), 'active', now() + interval '20 days', 'cus_p1908_' || $1, 'sub_p1908_' || $1) $f$;
CREATE FUNCTION pg_temp.circle(p_host int, p_members int[]) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE c uuid; BEGIN
  INSERT INTO public.chat_conversations(kind, created_by, calls_enabled) VALUES ('circle', pg_temp.u(p_host), true) RETURNING id INTO c;
  INSERT INTO public.chat_circle_members(conversation_id, profile_id, way) SELECT c, id, CASE WHEN i = p_host THEN 'host' ELSE 'added' END FROM me WHERE i = p_host OR i = ANY (p_members);
  INSERT INTO public.chat_circle_links(conversation_id, code) VALUES (c, public._circle_new_code());
  RETURN c; END $f$;
CREATE FUNCTION pg_temp.event(p_host int, p_guests int[]) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE e uuid; c uuid; BEGIN
  INSERT INTO public.events(slug, title, description, datetime, duration_minutes, location, meeting_mode, host_id, preparation_enabled)
    VALUES ('p1908-' || gen_random_uuid(), 'P1908', 'P1908', now(), 60, 'Online on Clarity Pledge', 'online_cp', pg_temp.u(p_host), false) RETURNING id INTO e;
  INSERT INTO public.event_rsvps(event_id, profile_id) SELECT e, id FROM me WHERE i = p_host OR i = ANY (p_guests) ON CONFLICT DO NOTHING;
  SELECT id INTO c FROM public.chat_conversations WHERE event_id = e;
  IF c IS NULL THEN INSERT INTO public.chat_conversations(kind, event_id) VALUES ('event', e) RETURNING id INTO c; END IF;
  UPDATE public.chat_conversations SET calls_enabled = true WHERE id = c;
  RETURN c; END $f$;
CREATE FUNCTION pg_temp.join_(p_conv uuid, VARIADIC p_who int[]) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE w int; BEGIN
  FOREACH w IN ARRAY p_who LOOP IF pg_temp.pass(w, p_conv) ? 'err' THEN RAISE EXCEPTION 'join % failed: %', w, pg_temp.pass(w, p_conv); END IF; END LOOP; END $f$;
CREATE FUNCTION pg_temp.act(p_who int, p_conv uuid, p_action text, p_target int) RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN
  RETURN public.chat_call_host_act(pg_temp.u(p_who), pg_temp.k(p_conv), p_action, pg_temp.u(p_target));
  EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('err', SQLSTATE); END $f$;
CREATE FUNCTION pg_temp.left_(p_conv uuid, p_col text) RETURNS text LANGUAGE sql AS
  $f$ SELECT round(extract(epoch FROM (pg_temp.b(p_conv) ->> p_col)::timestamptz - now()))::text $f$;

DO $t$
DECLARE c uuid; d uuid; j jsonb; k uuid; r1 uuid; r2 uuid; n int; txt text; o uuid; m uuid[]; t0 timestamptz; job uuid; sess uuid; x uuid;
BEGIN
  -- 1. Open: who may, how many, who is asked.
  PERFORM pg_temp.premium(1);
  c := pg_temp.circle(1, ARRAY[2,3,4,5]);
  PERFORM pg_temp.join_(c, 1);
  PERFORM pg_temp.is('1 the host alone opens rooms', pg_temp.open_(1, c, 3, '{}', 1800), 'ok');
  PERFORM pg_temp.is('1 three rooms', jsonb_array_length(pg_temp.b(c) -> 'rooms')::text, '3');
  PERFORM pg_temp.is('1 the timer', pg_temp.left_(c, 'timer_ends_at'), '1800');
  PERFORM pg_temp.is('1 one root per room, readable as it stands', (SELECT string_agg(body, ',' ORDER BY created_at) FROM public.chat_messages WHERE conversation_id = c AND system_kind = 'breakout_room'),
    '''Breakout 1'' · breakout room,''Breakout 2'' · breakout room,''Breakout 3'' · breakout room');
  PERFORM pg_temp.is('1 opening twice is refused', pg_temp.open_(1, c, 3), 'CC041');
  PERFORM pg_temp.join_(c, 2);
  PERFORM pg_temp.is('1 a later arrival is in the main call', pg_temp.at(2, c), '0/0/false/true');
  PERFORM pg_temp.is('1 a guest cannot edit', pg_temp.edit(2, c, pg_temp.keep(c)), '42501');
  PERFORM pg_temp.is('1 nor close', pg_temp.close_(2, c), '42501');
  PERFORM pg_temp.is('1 a room pass with no place in it', pg_temp.pass(2, c, pg_temp.r(c, 1)) ->> 'err', 'CC040');
  PERFORM pg_temp.is('1 one room is too few', pg_temp.open_(1, c, 1), '22023');
  PERFORM pg_temp.is('1 sixteen too many', pg_temp.open_(1, c, 16), '22023');
  PERFORM pg_temp.is('1 recording cannot start', (SELECT string_agg(p.prosrc, '') LIKE '%breakouts%' FROM pg_proc p WHERE p.proname = 'call_recording_start')::text, 'true');

  -- 2. Moves: prompt, join, return, refresh, the host's edits.
  PERFORM pg_temp.join_(c, 3, 4);
  PERFORM pg_temp.is('2 the host places people', pg_temp.edit(1, c, pg_temp.keep(c), pg_temp.ppl(2,1, 3,2)), 'ok');
  PERFORM pg_temp.is('2 they are asked', pg_temp.at(2, c), '1/0/true/true');
  PERFORM pg_temp.is('2 the others are not', pg_temp.at(4, c), '0/0/false/true');
  PERFORM pg_temp.is('2 Not now', pg_temp.by(3, format('SELECT public.chat_call_breakout_prompt(%L)', pg_temp.k(c))), 'ok');
  PERFORM pg_temp.is('2 leaves the place, drops the question', pg_temp.at(3, c), '2/0/false/true');
  PERFORM pg_temp.pass(3, c);
  PERFORM pg_temp.is('2 and a refresh does not bring it back', pg_temp.at(3, c), '2/0/false/true');
  j := pg_temp.pass(2, c, pg_temp.r(c, 1));
  PERFORM pg_temp.is('2 joining answers with the room', j #>> '{breakout,room}', pg_temp.r(c, 1)::text);
  PERFORM pg_temp.is('2 joined', pg_temp.at(2, c), '1/1/false/true');
  PERFORM pg_temp.is('2 the answer names the opening', j #>> '{breakout,session}', pg_temp.b(c) ->> 'session');
  PERFORM pg_temp.is('2 and the pass, as the copy has it', j #>> '{breakout,seat}', pg_temp.b(c) #>> ARRAY['people', pg_temp.u(2)::text, 'seat']);
  n := (j #>> '{breakout,seat}')::int;
  j := pg_temp.pass(2, c, pg_temp.r(c, 1));
  PERFORM pg_temp.is('2 the same room again is a later pass', j #>> '{breakout,seat}', (n + 1)::text);
  PERFORM pg_temp.is('2 and the copy says so', pg_temp.b(c) #>> ARRAY['people', pg_temp.u(2)::text, 'seat'], (n + 1)::text);
  PERFORM pg_temp.is('2 another''s room is refused', pg_temp.pass(2, c, pg_temp.r(c, 2)) ->> 'err', 'CC040');
  PERFORM pg_temp.edit(1, c, pg_temp.keep(c), pg_temp.ppl(2,2));
  PERFORM pg_temp.is('2 moved on while inside: stays, and is asked', pg_temp.at(2, c), '2/1/true/true');
  PERFORM pg_temp.is('2 a move by the host is no pass', pg_temp.b(c) #>> ARRAY['people', pg_temp.u(2)::text, 'seat'], (n + 1)::text);
  j := pg_temp.pass(2, c, pg_temp.r(c, 1));
  PERFORM pg_temp.is('2 a refresh then keeps the room and the question', pg_temp.at(2, c), '2/1/true/true');
  PERFORM pg_temp.pass(2, c, pg_temp.k(c));
  PERFORM pg_temp.is('2 Return to main call is their own choice', pg_temp.at(2, c), '0/0/false/true');
  PERFORM pg_temp.is('2 so the room is closed to them now', pg_temp.pass(2, c, pg_temp.r(c, 1)) ->> 'err', 'CC040');
  PERFORM pg_temp.is('2 the host enters any room', (pg_temp.pass(1, c, pg_temp.r(c, 3)) ? 'err')::text, 'false');
  PERFORM pg_temp.is('2 the main call is still open to all', (pg_temp.pass(1, c) ? 'err')::text, 'false');

  -- 3. Editing: rename, add, delete an occupied room.
  PERFORM pg_temp.edit(1, c, pg_temp.keep(c), pg_temp.ppl(2,1, 3,1)); PERFORM pg_temp.pass(2, c, pg_temp.r(c, 1)); PERFORM pg_temp.pass(3, c, pg_temp.r(c, 1));
  r1 := pg_temp.r(c, 1); r2 := pg_temp.r(c, 2);
  PERFORM pg_temp.is('3 rename, add', pg_temp.edit(1, c, jsonb_set(pg_temp.keep(c), '{1,name}', '"  Second   table "') || '[{"id":null,"name":"New"}]'), 'ok');
  PERFORM pg_temp.is('3 the root is retitled', (SELECT m1.body FROM public.chat_messages m1 JOIN public.chat_breakout_rooms b ON b.root_message_id = m1.id WHERE b.id = r2), '''Second table'' · breakout room');
  PERFORM pg_temp.is('3 a new room has a root', ((pg_temp.b(c) #>> '{rooms,3,root}') IS NOT NULL)::text, 'true');
  PERFORM pg_temp.is('3 delete the occupied room', pg_temp.edit(1, c, pg_temp.keep(c) - 0), 'ok');
  PERFORM pg_temp.is('3 its people are back in main at once, unasked', pg_temp.at(2, c) || ' ' || pg_temp.at(3, c), '0/0/false/true 0/0/false/true');
  PERFORM pg_temp.is('3 its thread stays', (SELECT count(*)::text FROM public.chat_messages m1 JOIN public.chat_breakout_rooms b ON b.root_message_id = m1.id WHERE b.id = r1 AND m1.deleted_at IS NULL), '1');
  PERFORM pg_temp.is('3 a deleted room takes nobody', pg_temp.pass(1, c, r1) ->> 'err', 'CC040');
  PERFORM pg_temp.is('3 a room of another session is refused', pg_temp.edit(1, c, pg_temp.keep(c) || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'x'))), '22023');
  PERFORM pg_temp.edit(1, c, pg_temp.keep(c), '{}', true, NULL);
  PERFORM pg_temp.is('3 the timer removed', pg_temp.b(c) ->> 'timer_ends_at', NULL);

  -- 4. Help.
  PERFORM pg_temp.edit(1, c, pg_temp.keep(c), pg_temp.ppl(2,1, 3,1)); PERFORM pg_temp.pass(2, c, pg_temp.r(c, 1));
  txt := format('SELECT public.chat_call_breakout_help(%L, true)', pg_temp.k(c));
  PERFORM pg_temp.by(3, txt);
  PERFORM pg_temp.is('4 no help from outside a room', pg_temp.b(c) #>> '{rooms,0,help_by}', NULL);
  PERFORM pg_temp.by(2, txt);
  PERFORM pg_temp.is('4 asked', pg_temp.b(c) #>> '{rooms,0,help_by}', pg_temp.u(2)::text);
  PERFORM pg_temp.by(2, replace(txt, 'true', 'false'));
  PERFORM pg_temp.is('4 taken back', pg_temp.b(c) #>> '{rooms,0,help_by}', NULL);
  PERFORM pg_temp.by(2, txt); PERFORM pg_temp.pass(1, c, pg_temp.r(c, 1));
  PERFORM pg_temp.is('4 the host''s arrival answers it', pg_temp.b(c) #>> '{rooms,0,help_by}', NULL);
  PERFORM pg_temp.pass(1, c); PERFORM pg_temp.by(2, txt); PERFORM pg_temp.pass(2, c);
  PERFORM pg_temp.is('4 an emptied room asks for nothing', pg_temp.b(c) #>> '{rooms,0,help_by}', NULL);

  -- 5. Close: thirty seconds, then the deadline itself, with nothing running on the server.
  PERFORM pg_temp.edit(1, c, pg_temp.keep(c), pg_temp.ppl(2,1)); PERFORM pg_temp.pass(2, c, pg_temp.r(c, 1));
  PERFORM pg_temp.close_(1, c); PERFORM pg_temp.is('5 closing in 30', pg_temp.left_(c, 'close_at'), '30');
  PERFORM pg_temp.age(c, '10 seconds'); PERFORM pg_temp.close_(1, c);
  PERFORM pg_temp.is('5 pressing again changes nothing', (SELECT extract(epoch FROM close_at - now())::int::text FROM public.chat_breakout_sessions WHERE call_id = pg_temp.k(c) AND closed_at IS NULL), '20');
  r1 := pg_temp.r(c, 1);
  PERFORM pg_temp.age(c, '25 seconds');
  PERFORM pg_temp.is('5 past the deadline, before any sweep: no room pass', pg_temp.pass(2, c, r1) ->> 'err', 'CC040');
  PERFORM pg_temp.is('5 a main pass is fine', (pg_temp.pass(2, c) ? 'err')::text, 'false');
  PERFORM pg_temp.is('5 closed', pg_temp.b(c) ->> 'open', 'false');
  PERFORM pg_temp.is('5 at the deadline, not at the pass', pg_temp.left_(c, 'closed_at'), '-5');
  PERFORM pg_temp.is('5 the place is kept for the next setup', pg_temp.at(2, c), '1/0/false/true');
  PERFORM pg_temp.is('5 the stay ended with it', (SELECT round(extract(epoch FROM max(ended_at) - now()))::text FROM public.chat_breakout_stays WHERE call_id = pg_temp.k(c)), '-5');
  PERFORM pg_temp.is('5 a new opening', pg_temp.open_(1, c, 2, pg_temp.ppl(2,1, 3,1), 60), 'ok');
  PERFORM pg_temp.is('5 has rooms and threads of its own', (pg_temp.r(c, 1) <> r1)::text, 'true');
  PERFORM pg_temp.close_(1, c, true);
  PERFORM pg_temp.is('5 close now', pg_temp.b(c) ->> 'open', 'false');
  PERFORM pg_temp.is('5 editing a closed session', pg_temp.edit(1, c, pg_temp.keep(c)), 'CC040');

  -- 6. The move limit: six rooms and back, then the 61st.
  PERFORM pg_temp.age(c, '6 minutes');
  c := pg_temp.circle(1, ARRAY[2]); PERFORM pg_temp.join_(c, 1); PERFORM pg_temp.open_(1, c, 15);
  FOR n IN 1..6 LOOP j := pg_temp.pass(1, c, pg_temp.r(c, n)); j := pg_temp.pass(1, c); IF j ? 'err' THEN EXIT; END IF; END LOOP;
  PERFORM pg_temp.is('6 six rooms and back', j ->> 'err', NULL);
  FOR n IN 1..24 LOOP j := pg_temp.pass(1, c, pg_temp.r(c, 1 + n % 15)); j := pg_temp.pass(1, c); END LOOP;
  PERFORM pg_temp.is('6 sixty moves', j ->> 'err', NULL);
  PERFORM pg_temp.is('6 the next is refused', pg_temp.pass(1, c) ->> 'err', 'CC007');
  PERFORM pg_temp.is('6 fifteen live rooms', jsonb_array_length(public._chat_breakout_live_rooms(pg_temp.k(c)))::text, '15');

  -- 7. The sweep: nobody ended for an empty main room; presence; strays; the host missing twice.
  PERFORM pg_temp.premium(6);
  c := pg_temp.circle(6, ARRAY[7,8,9]); PERFORM pg_temp.join_(c, 6, 7, 8, 9);
  PERFORM pg_temp.open_(6, c, 3, pg_temp.ppl(6,1, 7,1, 8,2, 9,2), 3600);
  PERFORM pg_temp.pass(6, c, pg_temp.r(c, 1)); PERFORM pg_temp.pass(7, c, pg_temp.r(c, 1)); PERFORM pg_temp.pass(8, c, pg_temp.r(c, 2)); PERFORM pg_temp.pass(9, c, pg_temp.r(c, 2));
  FOR n IN 1..15 LOOP PERFORM pg_temp.age(c, '60 seconds'); j := pg_temp.sweep(c, 6,1, 7,1, 8,2, 9,2); END LOOP;
  PERFORM pg_temp.is('7 fifteen minutes with the main room empty', COALESCE(j ->> 'error', j ->> 'end'), NULL);
  PERFORM pg_temp.is('7 nobody removed', j -> 'remove' #>> '{}', '[]');
  PERFORM pg_temp.is('7 rooms still open', pg_temp.b(c) ->> 'open', 'true');
  PERFORM pg_temp.is('7 four people counted', (SELECT people::text FROM public.chat_calls WHERE id = pg_temp.k(c)), '4');
  PERFORM pg_temp.is('7 data counted per room: one other voice each', (SELECT DISTINCT round(mb_credited / minutes_credited, 1)::text FROM public.chat_call_seen WHERE call_id = pg_temp.k(c)), '0.6');
  PERFORM pg_temp.age(c, '60 seconds'); j := pg_temp.sweep(c, 6,1, 7,1, 7,0, 8,2, 9,3);
  PERFORM pg_temp.is('7 a second connection elsewhere, and a room not theirs, are removed', (SELECT string_agg(v, ',' ORDER BY v) FROM jsonb_array_elements_text(j -> 'remove') v), 'S7R0,S9R3');
  PERFORM pg_temp.age(c, '60 seconds'); PERFORM pg_temp.sweep(c, 6,1, 7,1, 8,0);
  PERFORM pg_temp.is('7 found in main: corrected', pg_temp.at(8, c), '2/0/false/true');
  PERFORM pg_temp.is('7 found nowhere: gone, place kept', pg_temp.at(9, c), '2/2/false/false');
  PERFORM pg_temp.age(c, '60 seconds'); PERFORM pg_temp.sweep(c, 7,1, 8,0);
  PERFORM pg_temp.is('7 the host missed once', pg_temp.b(c) ->> 'host_gone_at', NULL);
  PERFORM pg_temp.age(c, '60 seconds'); PERFORM pg_temp.sweep(c, 7,1, 8,0);
  PERFORM pg_temp.is('7 twice: thirty seconds', pg_temp.left_(c, 'host_gone_at'), '30');
  PERFORM pg_temp.pass(6, c, pg_temp.r(c, 1));
  PERFORM pg_temp.is('7 back in time: lifted', pg_temp.b(c) ->> 'host_gone_at', NULL);
  PERFORM pg_temp.is('7 the timer stands', ((pg_temp.b(c) ->> 'timer_ends_at') IS NOT NULL)::text, 'true');
  PERFORM pg_temp.by(6, format('SELECT public.chat_call_leave(%L)', pg_temp.k(c)));
  PERFORM pg_temp.is('7 the host presses Leave', pg_temp.left_(c, 'host_gone_at'), '30');
  PERFORM pg_temp.is('7 and is out', pg_temp.at(6, c), '1/0/false/false');
  PERFORM pg_temp.age(c, '31 seconds'); PERFORM pg_temp.sweep(c, 7,1, 8,0);
  PERFORM pg_temp.is('7 the rooms close', pg_temp.b(c) ->> 'open', 'false');

  -- 8. Mute and remove.
  c := pg_temp.circle(6, ARRAY[7,8]); PERFORM pg_temp.join_(c, 6, 7, 8); PERFORM pg_temp.open_(6, c, 2, pg_temp.ppl(7,1, 8,1));
  j := pg_temp.act(6, c, 'mute', 7);
  PERFORM pg_temp.is('8 a mute names every room', jsonb_array_length(j -> 'rooms')::text, '2');
  PERFORM pg_temp.is('8 and reaches someone on the way', pg_temp.pass(7, c, pg_temp.r(c, 1)) #>> '{breakout,muted}', 'true');
  PERFORM pg_temp.is('8 not the others', pg_temp.pass(8, c, pg_temp.r(c, 1)) #>> '{breakout,muted}', 'false');
  PERFORM pg_temp.is('8 a guest mutes nobody', pg_temp.act(7, c, 'mute', 8) ->> 'err', '42501');
  PERFORM pg_temp.act(6, c, 'remove', 7);
  PERFORM pg_temp.is('8 removed: no place', pg_temp.at(7, c), NULL);
  PERFORM pg_temp.is('8 and no pass', ((pg_temp.pass(7, c, pg_temp.r(c, 1)) ->> 'err') IS NOT NULL)::text, 'true');

  -- 9. Plans and kinds.
  c := pg_temp.circle(10, ARRAY[11]); PERFORM pg_temp.join_(c, 10);
  PERFORM pg_temp.is('9 a Free host is asked to upgrade', pg_temp.open_(10, c, 2), 'CC030');
  UPDATE public.plan_settings SET enforce = false;
  PERFORM pg_temp.is('9 with enforcement off they open', pg_temp.open_(10, c, 2), 'ok');
  UPDATE public.plan_settings SET enforce = true;
  PERFORM pg_temp.premium(12); c := pg_temp.circle(12, ARRAY[13]); PERFORM pg_temp.join_(c, 13, 12);
  PERFORM pg_temp.is('9 a Premium host in a call a Free member started', pg_temp.open_(12, c, 2), 'CC030');
  PERFORM pg_temp.premium(14); c := pg_temp.event(14, ARRAY[15, 16]); PERFORM pg_temp.join_(c, 14, 15);
  PERFORM pg_temp.is('9 an event''s host opens', pg_temp.open_(14, c, 2, pg_temp.ppl(15,1)), 'ok');
  PERFORM pg_temp.is('9 an event guest does not', pg_temp.close_(15, c), '42501');

  -- 10. An organisation chat: whoever started the call, until they lose the chat.
  PERFORM pg_temp.premium(20);
  SELECT cv.id, cv.org_id INTO c, o FROM public.chat_conversations cv WHERE cv.kind = 'group' AND cv.org_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.chat_calls q WHERE q.conversation_id = cv.id AND q.ended_at IS NULL) LIMIT 1;
  IF c IS NULL THEN PERFORM pg_temp.is('10 TEST has an organisation chat', 'none', 'one'); ELSE
    INSERT INTO public.membership(org_id, user_id) SELECT o, id FROM me WHERE i IN (20, 21, 22);
    UPDATE public.chat_conversations SET calls_enabled = true WHERE id = c;
    PERFORM pg_temp.join_(c, 20, 21);
    PERFORM pg_temp.is('10 the starter opens', pg_temp.open_(20, c, 2, pg_temp.ppl(21,1)), 'ok');
    PERFORM pg_temp.is('10 another member does not', pg_temp.close_(21, c), '42501');
    UPDATE public.membership SET accepted_at = now() - interval '1 hour' WHERE org_id = o AND user_id = pg_temp.u(20);
    PERFORM pg_temp.is('10 a change that keeps the membership changes nothing', pg_temp.b(c) ->> 'host_gone_at', NULL);
    DELETE FROM public.membership WHERE org_id = o AND user_id = pg_temp.u(20);
    PERFORM pg_temp.is('10 out of the organisation: thirty seconds', pg_temp.left_(c, 'host_gone_at'), '30');
    INSERT INTO public.membership(org_id, user_id) VALUES (o, pg_temp.u(20));
    PERFORM pg_temp.pass(20, c);
    PERFORM pg_temp.is('10 back in: not the host again', pg_temp.close_(20, c), '42501');
    PERFORM pg_temp.is('10 and the rooms still close', pg_temp.left_(c, 'host_gone_at'), '30');
    PERFORM pg_temp.is('10 nobody takes over', public._chat_call_host_of(pg_temp.k(c))::text, NULL);
  END IF;

  -- 11. The call ends.
  c := pg_temp.circle(6, ARRAY[7]); PERFORM pg_temp.join_(c, 6, 7); PERFORM pg_temp.open_(6, c, 2, pg_temp.ppl(7,1)); PERFORM pg_temp.pass(7, c, pg_temp.r(c, 1));
  r1 := pg_temp.r(c, 1); k := pg_temp.k(c);
  PERFORM pg_temp.is('11 back to the main room by the call''s own id', (pg_temp.pass(7, c, k) -> 'breakout') ->> 'room', NULL);
  PERFORM pg_temp.is('11 and they are there', pg_temp.at(7, c), '0/0/false/true');
  PERFORM pg_temp.is('11 another chat''s call is not a room', pg_temp.pass(7, c, (SELECT id FROM public.chat_calls WHERE conversation_id <> c LIMIT 1)) ->> 'err', 'CC040');
  PERFORM pg_temp.is('11 the engine keeps a live room', (public.chat_call_sweep_running((SELECT lease_id FROM public.chat_call_sweep_state WHERE id), ARRAY[r1, k, gen_random_uuid()]) @> ARRAY[r1, k])::text, 'true');
  PERFORM public._chat_call_end(k, 'hour');
  PERFORM pg_temp.is('11 ended: the copy is gone', (SELECT breakout::text FROM public.chat_calls WHERE id = k), NULL);
  PERFORM pg_temp.is('11 the session closed', (SELECT (closed_at IS NOT NULL)::text FROM public.chat_breakout_sessions WHERE call_id = k), 'true');
  PERFORM pg_temp.is('11 the engine room is an orphan', cardinality(public.chat_call_sweep_running((SELECT lease_id FROM public.chat_call_sweep_state WHERE id), ARRAY[r1]))::text, '0');
  PERFORM pg_temp.is('11 a room pass starts no call', pg_temp.pass(7, c, r1) ->> 'err', 'CC008');
  PERFORM pg_temp.is('11 nor does coming back from it', pg_temp.pass(7, c, k) ->> 'err', 'CC008');
  PERFORM pg_temp.is('11 no new call', (SELECT count(*)::text FROM public.chat_calls WHERE conversation_id = c AND ended_at IS NULL), '0');

  -- 12. Transcripts: cut by place, posted to the room's thread.
  c := pg_temp.circle(30, ARRAY[31,32]); PERFORM pg_temp.premium(30); PERFORM pg_temp.join_(c, 30, 31, 32);
  FOR n IN 30..32 LOOP
    INSERT INTO public.clarity_sessions(code, creator_name, creator_profile_id) VALUES (upper(substr(md5(random()::text), 1, 8)), 'x', pg_temp.u(n)) RETURNING id INTO sess;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
    SELECT room_id INTO x FROM public.enter_transcribe_room('x', sess, true, public._transcribe_new_room_code(), NULL, c);
  END LOOP;
  UPDATE public.transcribe_room_members SET consent_given_at = COALESCE(consent_given_at, now()) WHERE room_id = x;
  SELECT array_agg(tm.id ORDER BY me.i) INTO m FROM public.transcribe_room_members tm JOIN me ON me.id = tm.profile_id WHERE tm.room_id = x;
  PERFORM pg_temp.is('12 three microphones', cardinality(m)::text, '3');
  PERFORM pg_temp.open_(30, c, 2, pg_temp.ppl(31,1, 32,2));
  r1 := (pg_temp.b(c) #>> '{rooms,0,root}')::uuid; r2 := (pg_temp.b(c) #>> '{rooms,1,root}')::uuid;
  PERFORM pg_temp.pass(31, c, pg_temp.r(c, 1)); PERFORM pg_temp.age(c, '60 seconds');
  PERFORM pg_temp.pass(32, c, pg_temp.r(c, 2)); PERFORM pg_temp.age(c, '60 seconds');
  PERFORM pg_temp.pass(31, c); PERFORM pg_temp.age(c, '60 seconds'); PERFORM pg_temp.close_(30, c, true); PERFORM pg_temp.age(c, '60 seconds');
  -- Timeline: 0-60 before, 31 in room 1 from 60 to 180, 32 in room 2 from 120 to 240, main to 300 (seconds after t0).
  t0 := now() - interval '300 seconds';
  j := public._chat_breakout_split(c, jsonb_build_array(jsonb_build_object('start', t0, 'end', now(), 'member_ids', to_jsonb(m), 'compare_ids', to_jsonb(m))));
  SELECT string_agg(concat(extract(epoch FROM (e ->> 'start')::timestamptz - t0)::int, '-', extract(epoch FROM (e ->> 'end')::timestamptz - t0)::int, ':',
           (SELECT string_agg((29 + array_position(m, v::uuid))::text, '+' ORDER BY array_position(m, v::uuid)) FROM jsonb_array_elements_text(e -> 'compare_ids') v)), ' ' ORDER BY ord)
    INTO txt FROM jsonb_array_elements(j) WITH ORDINALITY q(e, ord);
  PERFORM pg_temp.is('12 the cut', txt, '0-60:30+31+32 60-120:30+32 60-180:31 120-180:30 120-240:32 180-240:30+31 240-300:30+31+32');
  j := jsonb_build_array(jsonb_build_object('start', t0 - interval '1 hour', 'end', t0, 'member_ids', to_jsonb(m), 'compare_ids', to_jsonb(m)));
  PERFORM pg_temp.is('12 a stretch with no rooms is untouched', (public._chat_breakout_split(c, j) = j)::text, 'true');
  INSERT INTO public.transcribe_round_clean_jobs(kind, conversation_id, room_id, place, seats, window_start, window_end, segments, not_before)
    VALUES ('room', c, x, 'end', (SELECT jsonb_agg(jsonb_build_object('member_id', v, 'room_id', x)) FROM unnest(m) v), t0, now(),
      jsonb_build_array(jsonb_build_object('start', t0, 'end', now(), 'member_ids', to_jsonb(m), 'compare_ids', to_jsonb(m))), now()) RETURNING id, jsonb_array_length(segments) INTO job, n;
  PERFORM pg_temp.is('12 a job is cut as it is made', n::text, '7');
  PERFORM public._post_clean_round_item(job, m[2], (extract(epoch FROM t0 + interval '30 seconds') * 1000)::bigint, 'before the rooms');
  PERFORM public._post_clean_round_item(job, m[2], floor(extract(epoch FROM t0 + interval '60 seconds') * 1000)::bigint, 'first words in room 1');
  PERFORM public._post_clean_round_item(job, m[2], (extract(epoch FROM t0 + interval '179 seconds') * 1000)::bigint, 'last second in room 1');
  PERFORM public._post_clean_round_item(job, m[2], floor(extract(epoch FROM t0 + interval '180 seconds') * 1000)::bigint, 'first words back');
  PERFORM public._post_clean_round_item(job, m[3], (extract(epoch FROM t0 + interval '179 seconds') * 1000)::bigint, 'room 2 at the same time');
  SELECT string_agg(CASE thread_root_id WHEN r1 THEN '1' WHEN r2 THEN '2' ELSE 'session' END || '=' || body, ' | ' ORDER BY body) INTO txt
    FROM public.chat_messages WHERE conversation_id = c AND is_transcription;
  PERFORM pg_temp.is('12 each line in its room''s thread', txt, 'session=before the rooms | session=first words back | 1=first words in room 1 | 1=last second in room 1 | 2=room 2 at the same time');

  -- 14. Review round 1.
  c := pg_temp.circle(6, ARRAY[7,8]); PERFORM pg_temp.join_(c, 6, 7, 8); PERFORM pg_temp.open_(6, c, 2, pg_temp.ppl(7,1, 8,1)); k := pg_temp.k(c);
  PERFORM pg_temp.pass(7, c, pg_temp.r(c, 1)); PERFORM pg_temp.pass(7, c);
  PERFORM pg_temp.is('14 a join that names no room keeps the place and asks', pg_temp.at(7, c), '1/0/true/true');
  PERFORM pg_temp.pass(7, c, pg_temp.r(c, 1));
  n := (pg_temp.b(c) -> 'people' -> pg_temp.u(7)::text ->> 'seat')::int;
  PERFORM pg_temp.by(7, format('SELECT public.chat_call_leave(%L, %L)', k, n - 1));
  PERFORM pg_temp.is('14 a Leave from an older pass changes nothing', pg_temp.at(7, c), '1/1/false/true');
  PERFORM pg_temp.by(7, format('SELECT public.chat_call_leave(%L, %L)', k, n));
  PERFORM pg_temp.is('14 one from this pass does', pg_temp.at(7, c), '1/0/false/false');
  PERFORM pg_temp.is('14 a room index that is no number', pg_temp.edit(6, c, pg_temp.keep(c), jsonb_build_object(pg_temp.u(7), 'x')), '22023');
  PERFORM pg_temp.pass(8, c, pg_temp.r(c, 1));
  INSERT INTO public.chat_call_passes(call_id, user_id, session_id, room_move) SELECT k, pg_temp.u(8), (SELECT ses FROM me WHERE i = 8), true FROM generate_series(1, 60);
  PERFORM pg_temp.is('14 sixty moves: no more rooms', pg_temp.pass(8, c, pg_temp.r(c, 1)) ->> 'err', 'CC007');
  PERFORM pg_temp.is('14 but the way back is open', pg_temp.pass(8, c, k) ->> 'err', NULL);
  INSERT INTO public.chat_call_passes(call_id, user_id, session_id, room_move) SELECT k, pg_temp.u(8), (SELECT ses FROM me WHERE i = 8), true FROM generate_series(1, 60);
  PERFORM pg_temp.is('14 until twice as many', pg_temp.pass(8, c, k) ->> 'err', 'CC007');
  UPDATE public.chat_call_sweep_state SET last_ok_at = now() - interval '1 hour' WHERE id;
  PERFORM pg_temp.is('14 a late sweep refuses a join', pg_temp.pass(7, c) ->> 'err', 'CC003');
  PERFORM pg_temp.is('14 and a room', pg_temp.pass(7, c, pg_temp.r(c, 1)) ->> 'err', 'CC003');
  PERFORM pg_temp.is('14 not the way back', pg_temp.pass(7, c, k) ->> 'err', NULL);
  UPDATE public.chat_call_sweep_state SET last_ok_at = now() WHERE id;
  UPDATE public.chat_circle_members SET left_at = now() WHERE conversation_id = c AND profile_id = pg_temp.u(6);
  x := public._chat_call_host_of(k);
  PERFORM pg_temp.is('14 the meeting has another host', (x IS NOT NULL AND x <> pg_temp.u(6))::text, 'true');
  PERFORM pg_temp.is('14 the copy does not know yet', pg_temp.b(c) ->> 'host', pg_temp.u(6)::text);
  PERFORM pg_temp.sweep(c, 7,0, 8,0);
  PERFORM pg_temp.is('14 a sweep tells it', pg_temp.b(c) ->> 'host', x::text);

  -- 15. Security review: two exemptions end when their reason does.
  c := pg_temp.circle(14, ARRAY[15]); PERFORM pg_temp.join_(c, 14, 15); k := pg_temp.k(c);
  UPDATE public.chat_call_sweep_state SET last_ok_at = now() - interval '1 hour' WHERE id;
  PERFORM pg_temp.is('15 a call without rooms has no way back: a late sweep refuses it', pg_temp.pass(15, c, k) ->> 'err', 'CC003');
  UPDATE public.chat_call_sweep_state SET last_ok_at = now() WHERE id;
  PERFORM pg_temp.open_(14, c, 2, pg_temp.ppl(15,1)); PERFORM pg_temp.pass(15, c, pg_temp.r(c, 1)); PERFORM pg_temp.age(c, '90 seconds');
  PERFORM pg_temp.pass(15, c, k); j := pg_temp.sweep(c, 14,0, 15,0, 15,1);
  PERFORM pg_temp.is('15 a room just left is not cut off: the list may be older than the move', j -> 'remove' #>> '{}', '[]');
  PERFORM pg_temp.age(c, '40 seconds'); PERFORM pg_temp.pass(15, c, k); PERFORM pg_temp.age(c, '40 seconds'); PERFORM pg_temp.pass(15, c, k);
  j := pg_temp.sweep(c, 14,0, 15,0, 15,1);
  PERFORM pg_temp.is('15 new passes do not keep a connection in a room they left', j -> 'remove' #>> '{}', '["S15R1"]');
  PERFORM pg_temp.close_(14, c, true); UPDATE public.chat_call_sweep_state SET last_ok_at = now() - interval '1 hour' WHERE id;
  PERFORM pg_temp.is('15 rooms just closed: the way back is open', pg_temp.pass(15, c, k) ->> 'err', NULL);
  PERFORM pg_temp.age(c, '3 minutes');
  PERFORM pg_temp.is('15 three minutes later it is a join like any other', pg_temp.pass(15, c, k) ->> 'err', 'CC003');
  UPDATE public.chat_call_sweep_state SET last_ok_at = now() WHERE id;

  -- 16. Recording stops when rooms open; in an event with a round, words follow the place they were said in.
  c := pg_temp.circle(17, ARRAY[18]); PERFORM pg_temp.premium(17); PERFORM pg_temp.join_(c, 17, 18); k := pg_temp.k(c);
  PERFORM pg_temp.is('16 a recording starts', pg_temp.by(17, format('SELECT public.call_recording_start(%L)', c)), 'ok');
  PERFORM pg_temp.is('16 and runs', (SELECT count(*) FROM public.call_recordings WHERE call_id = k AND stopped_at IS NULL)::text, '1');
  PERFORM pg_temp.open_(17, c, 2);
  PERFORM pg_temp.is('16 opening rooms stops it', (SELECT string_agg((stopped_at IS NOT NULL)::text, ',') FROM public.call_recordings WHERE call_id = k), 'true');

  PERFORM pg_temp.premium(19); c := pg_temp.event(19, ARRAY[20]); SELECT event_id INTO x FROM public.chat_conversations WHERE id = c;
  UPDATE public.chat_conversations SET created_at = now() - interval '1 day' WHERE id = c;
  PERFORM pg_temp.join_(c, 19, 20); PERFORM pg_temp.open_(19, c, 2, pg_temp.ppl(20,1)); r1 := (pg_temp.b(c) #>> '{rooms,0,root}')::uuid;
  PERFORM pg_temp.pass(20, c, pg_temp.r(c, 1)); PERFORM pg_temp.age(c, '60 seconds'); PERFORM pg_temp.pass(20, c); PERFORM pg_temp.age(c, '60 seconds');
  t0 := now() - interval '120 seconds';  -- 20 is in room 1 for the first minute; 19 is in the main room throughout
  INSERT INTO public.transcribe_rooms(code, event_id) VALUES (public._transcribe_new_room_code(), x) RETURNING id INTO sess;
  INSERT INTO public.clarity_sessions(code, creator_name, creator_profile_id) SELECT upper(substr(md5(random()::text), 1, 8)), 'x', pg_temp.u(v) FROM generate_series(19, 20) v;
  WITH a AS (INSERT INTO public.transcribe_room_members(room_id, session_id, profile_id, display_name, consent_given_at)
      SELECT sess, s.id, s.creator_profile_id, 'x', now() FROM public.clarity_sessions s WHERE s.creator_profile_id IN (pg_temp.u(19), pg_temp.u(20)) RETURNING id, profile_id)
    SELECT array_agg(a.id ORDER BY me.i) INTO m FROM a JOIN me ON me.id = a.profile_id;
  INSERT INTO public.transcribe_round_clean_jobs(kind, place, event_id, room_id, seats, window_start, window_end, not_before)
    VALUES ('room', 'before', x, sess, (SELECT jsonb_agg(jsonb_build_object('member_id', v, 'room_id', sess)) FROM unnest(m) v), t0, now(), now()) RETURNING id INTO job;
  PERFORM public._post_clean_round_item(job, m[2], (extract(epoch FROM t0 + interval '10 seconds') * 1000)::bigint, 'early in room 1');
  PERFORM public._post_clean_round_item(job, m[1], (extract(epoch FROM t0 + interval '10 seconds') * 1000)::bigint, 'early in the main room');
  INSERT INTO public.event_rounds(event_id, round_no, group_size, started_at) VALUES (x, 1, 2, t0 + interval '20 seconds') RETURNING id INTO k;
  INSERT INTO public.transcribe_round_clean_jobs(kind, event_id, round_id, table_no, seats, window_start, window_end, not_before)
    VALUES ('round', x, k, 1, (SELECT jsonb_agg(jsonb_build_object('member_id', v, 'room_id', sess)) FROM unnest(m) v), t0 + interval '20 seconds', now(), now()) RETURNING id INTO job;
  PERFORM public._post_clean_round_item(job, m[2], (extract(epoch FROM t0 + interval '40 seconds') * 1000)::bigint, 'round, in room 1');
  PERFORM public._post_clean_round_item(job, m[1], (extract(epoch FROM t0 + interval '40 seconds') * 1000)::bigint, 'round, in the main room');
  PERFORM public._post_clean_round_item(job, m[2], (extract(epoch FROM t0 + interval '90 seconds') * 1000)::bigint, 'round, back in the main room');
  SELECT string_agg(CASE WHEN g.thread_root_id = r1 THEN 'room' ELSE root.system_kind END || '=' || g.body, ' | ' ORDER BY g.body) INTO txt
    FROM public.chat_messages g JOIN public.chat_messages root ON root.id = g.thread_root_id WHERE g.conversation_id = c AND g.is_transcription;
  PERFORM pg_temp.is('16 an event with a round: room words to the room, the others as today', txt,
    'room=early in room 1 | outside_rounds=early in the main room | round_thread=round, back in the main room | room=round, in room 1 | round_thread=round, in the main room');

  -- 17. A room that could not be entered: back in the main call, still given the room, and asked again.
  c := pg_temp.circle(21, ARRAY[22]); PERFORM pg_temp.premium(21); PERFORM pg_temp.join_(c, 21, 22); k := pg_temp.k(c);
  PERFORM pg_temp.open_(21, c, 3, pg_temp.ppl(22,1)); PERFORM pg_temp.pass(22, c, pg_temp.r(c, 1));
  PERFORM pg_temp.edit(21, c, pg_temp.keep(c), pg_temp.ppl(22,2));
  PERFORM pg_temp.is('17 missed, before any pass for the room', pg_temp.missed(22, c, k) ->> 'err', NULL);
  PERFORM pg_temp.is('17 in the main call, the room kept, asked again', pg_temp.at_(c, 22), 'main,2,true');
  PERFORM pg_temp.is('17 the copy says so too', pg_temp.b(c) #>> ARRAY['people', pg_temp.u(22)::text, 'assigned'], pg_temp.r(c, 2)::text);
  PERFORM pg_temp.pass(22, c, pg_temp.r(c, 2)); PERFORM pg_temp.missed(22, c, k);
  PERFORM pg_temp.is('17 missed, after the pass was counted', pg_temp.at_(c, 22), 'main,2,true');
  PERFORM pg_temp.pass(22, c, pg_temp.r(c, 2)); PERFORM pg_temp.pass(22, c, k);
  PERFORM pg_temp.is('17 control: by their own press the room is given up', pg_temp.at_(c, 22), 'main,none,false');
  PERFORM pg_temp.missed(22, c, k);
  PERFORM pg_temp.is('17 nothing given, nothing kept', pg_temp.at_(c, 22), 'main,none,false');
  PERFORM pg_temp.pass(21, c, pg_temp.r(c, 3)); PERFORM pg_temp.missed(21, c, k);
  PERFORM pg_temp.is('17 the host is not invited', pg_temp.at_(c, 21), 'main,none,false');
  PERFORM pg_temp.is('17 for a call that is not theirs it is refused as any pass', pg_temp.missed(23, c, k) ->> 'err', '42501');
  PERFORM pg_temp.is('17 a browser cannot call it', pg_temp.by(22, format('SELECT public.chat_call_issue_pass_missed(%L, %L, %L, %L)', pg_temp.u(22), c, c, k)), '42501');

  -- 13. A browser reaches the actions, not the tables.
  PERFORM pg_temp.is('13 tables', pg_temp.by(6, 'SELECT 1 FROM public.chat_breakout_people'), '42501');
  PERFORM pg_temp.is('13 helpers', pg_temp.by(6, format('SELECT public._chat_breakout_shut(%L, now())', k)), '42501');
  PERFORM pg_temp.is('13 passes', pg_temp.by(6, format('SELECT public.chat_call_issue_pass(%L, %L, %L, NULL)', pg_temp.u(6), c, c)), '42501');
END $t$;
SELECT json_build_object('n', count(*), 'bad', COALESCE(json_agg(what || ': ' || got ORDER BY n) FILTER (WHERE ok IS NOT TRUE), '[]'::json),
                         'names', json_agg(what ORDER BY n)) AS res FROM chk;
ROLLBACK;
SQL
}
OUT=$(
  { echo "BEGIN;"
    for f in ${PRE[@]+"${PRE[@]}"}; do
      if grep -qiE '^[[:space:]]*(begin|commit|rollback)[[:space:]]*;' "$f"; then echo "refusing: $f controls its own transaction" >&2; exit 1; fi
      cat "$f"
    done
    checks
  } | "$ROOT/scripts/selfhosted/run-test-sql.sh"
)
python3 - "$OUT" <<'PY'
import json, sys
res = json.loads(sys.argv[1])[0]['res']
for n in res['names']: print('  ', n)
for b in res['bad']: print('FAIL', b)
want = 90
if res['n'] < want: print(f"FAIL only {res['n']} checks ran, at least {want} expected"); sys.exit(1)
if res['bad']: sys.exit(1)
print(f"PASS: {res['n']} checks")
PY
