#!/bin/bash
# scripts/test-p1892-meeting-hours.sh — P1892: the meeting-hours rules on the real functions, with a set clock.
# Runs on the active TEST server inside ONE transaction that is always rolled back: the people, chats, calls and every
# setting it changes exist only there, so it needs no lease, leaves nothing behind and other runs never see it.
#
#   scripts/test-p1892-meeting-hours.sh                      the functions as deployed on TEST
#   scripts/test-p1892-meeting-hours.sh --with FILE.sql ...  apply these (not yet deployed) migrations first, same rollback
#
# Time passes by moving every timestamp of the calls back (age). A minute is: age 60 seconds, then one sweep.
# Exit 0 = every check passed; 1 = a check failed or the SQL did not run.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
PRE=()
if [ "${1:-}" = "--with" ]; then shift; PRE=("$@"); fi
# Outside $( ): bash 3.2 (macOS) misreads apostrophes in a heredoc nested in a command substitution.
checks() { cat <<'SQL'
SET LOCAL lock_timeout = '20s';
CREATE TEMP TABLE chk(n serial, ok boolean, what text, got text) ON COMMIT DROP;
CREATE TEMP TABLE me(i int PRIMARY KEY, id uuid DEFAULT gen_random_uuid(), ses uuid DEFAULT gen_random_uuid()) ON COMMIT DROP;
INSERT INTO me(i) SELECT generate_series(1, 56);
INSERT INTO auth.users(id, email, aud, role, is_anonymous)
  SELECT id, 'p1892-' || id || '@example.invalid', 'authenticated', 'authenticated', false FROM me;
INSERT INTO auth.sessions(id, user_id) SELECT ses, id FROM me;
INSERT INTO public.profiles(id, name, slug, email) SELECT id, 'P1892 ' || i, 'p1892-' || id, 'p1892-' || id || '@example.invalid' FROM me ON CONFLICT (id) DO NOTHING;
UPDATE public.chat_call_settings SET founder_only = false WHERE id;
UPDATE public.plan_settings SET enforce = true, free_length_from = now() - interval '1 day';
UPDATE public.chat_call_meter SET minutes = 0, mb = 0 WHERE month = public._chat_call_month();
UPDATE public.chat_call_sweep_state SET last_ok_at = now(), lease_id = '00000000-0000-4000-8000-000000001892', lease_until = now() + interval '1 hour' WHERE id;

CREATE FUNCTION pg_temp.u(int) RETURNS uuid LANGUAGE sql AS 'SELECT id FROM me WHERE i = $1';
CREATE FUNCTION pg_temp.is(text, text, text) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO chk(ok, what, got) VALUES ($2 IS NOT DISTINCT FROM $3, $1, format('got %s, want %s', $2, $3)) $f$;
CREATE FUNCTION pg_temp.as_(int) RETURNS void LANGUAGE sql AS
  $f$ SELECT set_config('request.jwt.claims', jsonb_build_object('sub', id, 'role', 'authenticated', 'session_id', ses)::text, true) FROM me WHERE i = $1 $f$;
-- Runs SQL; 'ok' or the SQLSTATE.
CREATE FUNCTION pg_temp.try(text) RETURNS text LANGUAGE plpgsql AS
  $f$ BEGIN EXECUTE $1; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $f$;
CREATE FUNCTION pg_temp.pass(int, uuid) RETURNS jsonb LANGUAGE plpgsql AS
  $f$ BEGIN
    DELETE FROM public.chat_call_passes p WHERE p.user_id = pg_temp.u($1) AND p.issued_at < now() - interval '30 seconds'; -- the rate rule is not under test
    RETURN public.chat_call_issue_pass(pg_temp.u($1), $2, (SELECT ses FROM me WHERE i = $1));
  EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('err', SQLSTATE); END $f$;
CREATE FUNCTION pg_temp.ring(int, uuid) RETURNS jsonb LANGUAGE plpgsql AS
  $f$ BEGIN PERFORM pg_temp.as_($1);
    DELETE FROM public.chat_call_passes p WHERE p.user_id = pg_temp.u($1);
    RETURN public.chat_call_ring($2, false);
  EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('err', SQLSTATE); END $f$;
CREATE FUNCTION pg_temp.age(p_conv uuid, p_by interval) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  UPDATE public.chat_calls SET started_at = started_at - p_by, answered_at = answered_at - p_by, ends_at = ends_at - p_by,
         ended_at = ended_at - p_by, ring_until = ring_until - p_by WHERE conversation_id = p_conv;
  UPDATE public.chat_call_watch w SET counted_at = counted_at - p_by, heard_at = heard_at - p_by, resumed_until = resumed_until - p_by,
         alone_since = alone_since - p_by, empty_since = empty_since - p_by FROM public.chat_calls c WHERE c.id = w.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_call_seen s SET joined_at = joined_at - p_by, last_seen = last_seen - p_by FROM public.chat_calls c WHERE c.id = s.call_id AND c.conversation_id = p_conv;
  UPDATE public.chat_call_passes p SET issued_at = issued_at - p_by FROM public.chat_calls c WHERE c.id = p.call_id AND c.conversation_id = p_conv;
  UPDATE public.events e SET datetime = datetime - p_by FROM public.chat_conversations v WHERE v.event_id = e.id AND v.id = p_conv;
  UPDATE public.plan_room_minutes m SET last_minute = last_minute - p_by FROM public.transcribe_rooms r WHERE r.id = m.room_id AND r.conversation_id = p_conv;
END $f$;
-- One sweep of the chat's running call with these people connected; person p_twice (if any) on two devices.
CREATE FUNCTION pg_temp.sweep(p_conv uuid, p_who int[], p_cam boolean DEFAULT false, p_twice int DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE k uuid := (SELECT id FROM public.chat_calls WHERE conversation_id = p_conv AND ended_at IS NULL); j jsonb; BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('identity', m.id, 'sid', d.sid, 'camera', p_cam, 'session', m.ses,
           'joined_at', extract(epoch FROM COALESCE((SELECT s.joined_at FROM public.chat_call_seen s WHERE s.call_id = k AND s.sid = d.sid), now())))), '[]')
    INTO j FROM me m CROSS JOIN LATERAL (SELECT 'S' || m.i AS sid UNION ALL SELECT 'T' || m.i WHERE m.i = p_twice) d WHERE m.i = ANY (p_who);
  RETURN public.chat_call_sweep_call('00000000-0000-4000-8000-000000001892', k, true, j);
END $f$;
CREATE FUNCTION pg_temp.minutes(p_conv uuid, p_n int, p_who int[], p_cam boolean DEFAULT false, p_twice int DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE j jsonb; BEGIN FOR i IN 1..p_n LOOP PERFORM pg_temp.age(p_conv, '60 seconds'); j := pg_temp.sweep(p_conv, p_who, p_cam, p_twice); END LOOP; RETURN j; END $f$;
CREATE FUNCTION pg_temp.used(int) RETURNS int LANGUAGE sql AS 'SELECT public._plan_meeting_seconds_used(pg_temp.u($1))';
CREATE FUNCTION pg_temp.set_used(int, int) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO public.plan_usage AS p (user_id, month, meeting_seconds) VALUES (pg_temp.u($1), public._chat_call_month(), $2)
      ON CONFLICT (user_id, month) DO UPDATE SET meeting_seconds = $2 $f$;
CREATE FUNCTION pg_temp.premium(int) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO public.user_plans(user_id, status, current_period_end, stripe_customer_id, stripe_subscription_id) VALUES (pg_temp.u($1), 'active', now() + interval '20 days', 'cus_p1892_' || $1, 'sub_p1892_' || $1) $f$;
CREATE FUNCTION pg_temp.dm(int, int) RETURNS uuid LANGUAGE sql AS
  $f$ INSERT INTO public.chat_conversations(kind, dm_user_a, dm_user_b, created_by, calls_enabled)
      SELECT 'dm', LEAST(a, b), GREATEST(a, b), a, true FROM (SELECT pg_temp.u($1) a, pg_temp.u($2) b) x RETURNING id $f$;
CREATE FUNCTION pg_temp.circle(p_host int, p_members int[]) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE c uuid; BEGIN
  INSERT INTO public.chat_conversations(kind, created_by, calls_enabled) VALUES ('circle', pg_temp.u(p_host), true) RETURNING id INTO c;
  INSERT INTO public.chat_circle_members(conversation_id, profile_id, way) SELECT c, id, CASE WHEN i = p_host THEN 'host' ELSE 'added' END FROM me WHERE i = p_host OR i = ANY (p_members);
  INSERT INTO public.chat_circle_links(conversation_id, code) VALUES (c, public._circle_new_code());
  RETURN c; END $f$;
CREATE FUNCTION pg_temp.event(p_host int, p_guests int[], p_at timestamptz, p_minutes int) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE e uuid; c uuid; BEGIN
  INSERT INTO public.events(slug, title, description, datetime, duration_minutes, location, meeting_mode, host_id, preparation_enabled)
    VALUES ('p1892-' || gen_random_uuid(), 'P1892', 'P1892', p_at, p_minutes, 'Online on Clarity Pledge', 'online_cp', pg_temp.u(p_host), false) RETURNING id INTO e;
  INSERT INTO public.event_rsvps(event_id, profile_id) SELECT e, id FROM me WHERE i = p_host OR i = ANY (p_guests) ON CONFLICT DO NOTHING;
  SELECT id INTO c FROM public.chat_conversations WHERE event_id = e;
  IF c IS NULL THEN INSERT INTO public.chat_conversations(kind, event_id) VALUES ('event', e) RETURNING id INTO c; END IF;
  UPDATE public.chat_conversations SET calls_enabled = true WHERE id = c;
  RETURN c; END $f$;
CREATE FUNCTION pg_temp.room(p_who int, p_conv uuid) RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE s uuid; r uuid; BEGIN
  PERFORM pg_temp.as_(p_who);
  INSERT INTO public.clarity_sessions(code, creator_name, creator_profile_id) VALUES (upper(substr(md5(random()::text), 1, 8)), 'x', pg_temp.u(p_who)) RETURNING id INTO s;
  SELECT room_id INTO r FROM public.enter_transcribe_room('x', s, true, public._transcribe_new_room_code(), NULL, p_conv);
  RETURN r; END $f$;
-- A slice arrives (its seconds are stored) and, unless it was silent, its line of text.
CREATE FUNCTION pg_temp.slice(p_room uuid, p_words boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  PERFORM public.plan_transcribe_charge(p_room, 14);
  IF p_words THEN PERFORM public.record_transcribe_slice(p_room, (SELECT m.id FROM public.transcribe_room_members m WHERE m.room_id = p_room ORDER BY m.id LIMIT 1), 'words'); END IF;
END $f$;
CREATE FUNCTION pg_temp.payer(uuid) RETURNS text LANGUAGE sql AS 'SELECT i::text FROM me WHERE id = public._plan_transcribe_payer($1)';
CREATE FUNCTION pg_temp.running(uuid) RETURNS public.chat_calls LANGUAGE sql AS 'SELECT * FROM public.chat_calls WHERE conversation_id = $1 AND ended_at IS NULL';
CREATE FUNCTION pg_temp.len(uuid) RETURNS text LANGUAGE sql AS
  'SELECT round(extract(epoch FROM ends_at - COALESCE(answered_at, started_at)) / 60)::text FROM public.chat_calls WHERE conversation_id = $1 ORDER BY started_at DESC LIMIT 1';
CREATE FUNCTION pg_temp.end_(p_conv uuid) RETURNS void LANGUAGE sql AS 'SELECT public._chat_call_end((pg_temp.running(p_conv)).id, ''empty'')';

DO $t$
DECLARE c uuid; d uuid; j jsonb; r uuid; r2 uuid; k uuid; t timestamptz; n int; m numeric; i int; txt text;
BEGIN
  -- 1. Counting.
  PERFORM pg_temp.premium(1);
  c := pg_temp.circle(1, ARRAY[2,3]);
  j := pg_temp.pass(1, c);
  PERFORM pg_temp.is('1 a Premium host''s call lasts 180 minutes', pg_temp.len(c), '180');
  PERFORM pg_temp.minutes(c, 5, ARRAY[1,2,3], true);
  PERFORM pg_temp.is('1 five minutes with three people add five to the host', pg_temp.used(1)::text, '300');
  PERFORM pg_temp.is('1 and nothing to the guests', (pg_temp.used(2) + pg_temp.used(3))::text, '0');
  PERFORM pg_temp.minutes(c, 3, ARRAY[1], true, 1);
  PERFORM pg_temp.is('1 one person on two devices adds nothing', pg_temp.used(1)::text, '300');
  PERFORM pg_temp.age(c, '10 minutes'); PERFORM pg_temp.sweep(c, ARRAY[1,2]);
  PERFORM pg_temp.is('1 a ten-minute gap in the sweep adds three', pg_temp.used(1)::text, '480');

  -- 2. An event opened early.
  PERFORM pg_temp.premium(4);
  c := pg_temp.event(4, ARRAY[5,6,7], now() + interval '10 minutes', 60);
  j := pg_temp.pass(5, c); PERFORM pg_temp.is('2 guests open the room early', j ->> 'err', NULL);
  PERFORM pg_temp.minutes(c, 8, ARRAY[5,6]);
  PERFORM pg_temp.is('2 nothing before the scheduled start', pg_temp.used(4)::text, '0');
  PERFORM pg_temp.minutes(c, 7, ARRAY[5,6]);
  PERFORM pg_temp.is('2 counts from the start on, the host never there', pg_temp.used(4)::text, '300');
  PERFORM pg_temp.premium(8);
  c := pg_temp.event(8, ARRAY[5,6], now() + interval '30 minutes', 60);
  j := pg_temp.pass(8, c); PERFORM pg_temp.minutes(c, 4, ARRAY[8,5]);
  PERFORM pg_temp.is('2 counts early once the host has joined (first sweep saw them join)', (pg_temp.used(8) BETWEEN 180 AND 240)::text, 'true');
  -- The notice looks at the time from now on, as the counting does: the host is here, so the minutes before the start count.
  t := (pg_temp.running(c)).ends_at;
  n := ceil(extract(epoch FROM t - now()) / 60)::int; -- how long the call can still last
  m := ceil(extract(epoch FROM t - (SELECT e.datetime FROM public.events e JOIN public.chat_conversations v ON v.event_id = e.id WHERE v.id = c)) / 60);
  PERFORM pg_temp.is('2 control: the start is still ahead', (n > m + 10)::text, 'true');
  PERFORM pg_temp.set_used(8, 108000 - (m::int + 5) * 60); -- enough from the scheduled start on, not from now on
  j := pg_temp.pass(8, c); PERFORM pg_temp.is('2 a host who opens early is told the hours can run out', j ->> 'host_minutes_left', (m::int + 5)::text);
  PERFORM pg_temp.set_used(8, 108000 - (n + 5) * 60);
  j := pg_temp.pass(8, c); PERFORM pg_temp.is('2 and not told when they last from now on', j ->> 'host_minutes_left', NULL);

  -- 3. Hours run out during a call; group chat.
  c := pg_temp.circle(10, ARRAY[11,12]);
  PERFORM pg_temp.set_used(10, 17940);
  j := pg_temp.pass(10, c); PERFORM pg_temp.is('3 starts with a minute left', j ->> 'err', NULL);
  PERFORM pg_temp.is('3 and the host is told how little is left', j ->> 'host_minutes_left', '1');
  j := pg_temp.pass(11, c); PERFORM pg_temp.is('3 the guest is told nothing', j ->> 'host_minutes_left', NULL);
  j := pg_temp.minutes(c, 5, ARRAY[10,11]);
  PERFORM pg_temp.is('3 the call runs on past the limit', (j ->> 'end') || (j ->> 'remove'), NULL);
  PERFORM pg_temp.is('3 nobody is removed', j ->> 'remove', '[]');
  PERFORM pg_temp.is('3 the limit is passed', (pg_temp.used(10) > 18000)::text, 'true');
  PERFORM pg_temp.is('3 the host rejoins', pg_temp.pass(10, c) ->> 'err', NULL);
  j := pg_temp.minutes(c, 1, ARRAY[11]);
  PERFORM pg_temp.age(c, '6 minutes');
  PERFORM pg_temp.is('3 another guest joins', pg_temp.pass(12, c) ->> 'err', NULL);
  t := (pg_temp.running(c)).ends_at; PERFORM pg_temp.end_(c);
  j := pg_temp.pass(10, c);
  PERFORM pg_temp.is('4 the same chat starts again', j ->> 'err', NULL);
  PERFORM pg_temp.is('4 with the original end', (pg_temp.running(c)).ends_at::text, t::text);
  PERFORM pg_temp.minutes(c, 1, ARRAY[10,11]);
  PERFORM pg_temp.is('4 which the sweep keeps', (pg_temp.running(c)).ends_at::text, (t - interval '1 minute')::text);
  PERFORM pg_temp.end_(c); PERFORM pg_temp.age(c, '40 minutes');
  PERFORM pg_temp.is('4 not after it: the host reads their own limit', pg_temp.pass(10, c) ->> 'err', 'CC006');
  d := pg_temp.circle(10, ARRAY[12]);
  PERFORM pg_temp.is('3 nor in another chat', pg_temp.pass(10, d) ->> 'err', 'CC006');
  d := pg_temp.event(10, ARRAY[12], now(), 60);
  PERFORM pg_temp.is('8 a guest of an event reads that the host is out', pg_temp.pass(12, d) ->> 'err', 'CC031');
  -- Guest accounts are seated first and marked after (46, 47 and 45 are used for nothing else): the database refuses a
  -- guest seated by the host.
  d := pg_temp.circle(10, ARRAY[46]);
  UPDATE auth.users SET is_anonymous = true WHERE id = pg_temp.u(46);
  PERFORM pg_temp.is('8 so does a guest account in a group meeting', pg_temp.pass(46, d) ->> 'err', 'CC031');

  -- 4 and 5. Direct calls. 13 has no hours left, 14 has.
  PERFORM pg_temp.set_used(13, 18000);
  d := pg_temp.dm(13, 14);
  PERFORM pg_temp.is('3 out of hours, ringing is refused', pg_temp.ring(13, d) ->> 'err', 'CC006');
  j := pg_temp.ring(14, d); PERFORM pg_temp.is('5 the other rings', j ->> 'status', 'ringing');
  PERFORM pg_temp.is('7 a direct call has the plan''s length while it rings', pg_temp.len(d), '45');
  PERFORM pg_temp.is('5 both ring: the one without hours answers', pg_temp.ring(13, d) ->> 'status', 'answered');
  PERFORM pg_temp.is('7 and 45 minutes when answered so', pg_temp.len(d), '45');
  PERFORM pg_temp.end_(d);
  j := pg_temp.ring(14, d); PERFORM pg_temp.as_(13);
  j := public.chat_call_respond((j ->> 'call_id')::uuid, 'accept');
  PERFORM pg_temp.is('5 the one without hours accepts', j ->> 'status', 'answered');
  PERFORM pg_temp.is('7 45 minutes at once', pg_temp.len(d), '45');
  PERFORM pg_temp.is('5 and gets a pass', pg_temp.pass(13, d) ->> 'err', NULL);
  PERFORM pg_temp.set_used(14, 14400); -- 60 minutes left
  j := pg_temp.pass(14, d); PERFORM pg_temp.is('7 60 minutes left, a 45-minute call: no notice', j ->> 'host_minutes_left', NULL);
  PERFORM pg_temp.set_used(14, 17100); -- 15 left
  j := pg_temp.pass(14, d); PERFORM pg_temp.is('7 control: 15 left does tell', j ->> 'host_minutes_left', '15');
  PERFORM pg_temp.minutes(d, 5, ARRAY[13,14]);
  PERFORM pg_temp.set_used(14, 18000);
  t := (pg_temp.running(d)).ends_at; PERFORM pg_temp.end_(d);
  j := pg_temp.ring(14, d); PERFORM pg_temp.is('4 a direct call starts again', j ->> 'status', 'ringing');
  PERFORM pg_temp.is('4 with the original end', (pg_temp.running(d)).ends_at::text, t::text);
  PERFORM pg_temp.as_(13); j := public.chat_call_respond((j ->> 'call_id')::uuid, 'accept');
  PERFORM pg_temp.is('4 also once answered', (pg_temp.running(d)).ends_at::text, t::text);
  PERFORM pg_temp.end_(d); PERFORM pg_temp.age(d, '46 minutes');
  PERFORM pg_temp.is('4 and not after it', pg_temp.ring(14, d) ->> 'err', 'CC006');
  j := pg_temp.pass(13, pg_temp.circle(15, ARRAY[13])); -- 13 starts a call of their own in someone's group
  PERFORM pg_temp.is('5 control: starting one is refused', j ->> 'err', 'CC006');
  d := pg_temp.circle(15, ARRAY[13]); j := pg_temp.pass(15, d);
  PERFORM pg_temp.is('5 joining someone else''s is not', pg_temp.pass(13, d) ->> 'err', NULL);
  -- An unanswered ring keeps no deadline.
  d := pg_temp.dm(16, 17); j := pg_temp.ring(16, d); PERFORM pg_temp.end_(d); PERFORM pg_temp.set_used(16, 18000);
  PERFORM pg_temp.is('4 a ring nobody answered gives no way back in', pg_temp.ring(16, d) ->> 'err', 'CC006');

  -- 6. Transcription.
  c := pg_temp.circle(18, ARRAY[19,20]);
  r := pg_temp.room(18, c);
  UPDATE public.transcribe_room_members SET joined_at = joined_at - interval '1 minute' WHERE room_id = r; -- one transaction, one now(): say who came first
  PERFORM pg_temp.room(19, c); PERFORM pg_temp.room(20, c);
  FOR i IN 1..4 LOOP
    PERFORM pg_temp.slice(r); PERFORM pg_temp.slice(r); PERFORM pg_temp.slice(r);
    UPDATE public.plan_room_minutes SET last_minute = last_minute - interval '1 minute' WHERE room_id = r;
  END LOOP;
  PERFORM pg_temp.is('6 three microphones add each minute once', pg_temp.used(18)::text, '240');
  PERFORM pg_temp.is('6 the seconds per microphone are still stored', (SELECT transcription_seconds::text FROM public.plan_usage WHERE user_id = pg_temp.u(18)), '168');
  -- A guest account starts the room: the meeting's host is charged.
  d := pg_temp.circle(21, ARRAY[45]); UPDATE auth.users SET is_anonymous = true WHERE id = pg_temp.u(45); r2 := pg_temp.room(45, d); PERFORM pg_temp.slice(r2);
  PERFORM pg_temp.is('6 a guest account''s transcription is the host''s', pg_temp.used(21)::text, '60');
  -- Transcribing alone in a call.
  c := pg_temp.circle(22, ARRAY[23]); j := pg_temp.pass(22, c); r2 := pg_temp.room(22, c);
  FOR i IN 1..3 LOOP PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.slice(r2); PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.sweep(c, ARRAY[22]); END LOOP;
  PERFORM pg_temp.is('6 transcribing alone in a call adds minutes', pg_temp.used(22)::text, '180');
  FOR i IN 1..2 LOOP PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.slice(r2, false); PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.sweep(c, ARRAY[22]); END LOOP;
  PERFORM pg_temp.is('6 silent slices alone in a call add none', pg_temp.used(22)::text, '180');
  -- A transcribed call of two.
  c := pg_temp.circle(24, ARRAY[25]); j := pg_temp.pass(24, c); r2 := pg_temp.room(24, c); PERFORM pg_temp.room(25, c);
  FOR i IN 1..5 LOOP PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.slice(r2); PERFORM pg_temp.slice(r2);
    PERFORM pg_temp.age(c, '30 seconds'); PERFORM pg_temp.sweep(c, ARRAY[24,25]); END LOOP;
  PERFORM pg_temp.is('6 five transcribed minutes of two add five, not ten', pg_temp.used(24)::text, '300');
  PERFORM pg_temp.end_(c); PERFORM pg_temp.slice(r2);
  PERFORM pg_temp.is('6 the minute the call ended in is not added twice', pg_temp.used(24)::text, '300');
  -- In person: silence, one minute across a roll, a late slice, and who pays for the next parts.
  c := pg_temp.circle(48, ARRAY[49,50]); r2 := pg_temp.room(48, c);
  UPDATE public.transcribe_room_members SET joined_at = joined_at - interval '2 minutes' WHERE room_id = r2;
  PERFORM pg_temp.room(49, c);
  UPDATE public.transcribe_room_members SET joined_at = joined_at - interval '1 minute' WHERE room_id = r2;
  PERFORM pg_temp.room(50, c);
  PERFORM pg_temp.slice(r2, false); PERFORM pg_temp.is('6 a silent microphone in a room adds none', pg_temp.used(48)::text, '0');
  PERFORM pg_temp.slice(r2); PERFORM pg_temp.is('6 control: words add the minute', pg_temp.used(48)::text, '60');
  txt := '';
  FOR i IN 1..4 LOOP k := r2; r2 := public._transcribe_roll_room(r2); txt := txt || pg_temp.payer(r2) || ' '; PERFORM pg_temp.slice(r2); END LOOP;
  PERFORM pg_temp.is('6 the same person pays for every next part', txt, '48 48 48 48 ');
  PERFORM pg_temp.is('6 one minute across four rolls is added once', pg_temp.used(48)::text, '60');
  PERFORM pg_temp.age(c, '2 minutes'); PERFORM pg_temp.slice(k); PERFORM pg_temp.is('6 a slice after the room ended adds none', pg_temp.used(48)::text, '60');
  UPDATE public.transcribe_room_members SET capture_ended_at = now() WHERE room_id = r2 AND profile_id = pg_temp.u(48);
  r2 := public._transcribe_roll_room(r2); PERFORM pg_temp.is('6 once they stop, the next one who joined pays', pg_temp.payer(r2), '49');
  -- A room stopped in the same minute a call starts: that minute is the room's.
  c := pg_temp.circle(51, ARRAY[52]); r2 := pg_temp.room(51, c); PERFORM pg_temp.slice(r2);
  UPDATE public.transcribe_rooms SET ended_at = now() WHERE id = r2;
  j := pg_temp.pass(51, c); PERFORM pg_temp.minutes(c, 1, ARRAY[51,52]);
  PERFORM pg_temp.is('6 a call does not add the minute a stopped room added', pg_temp.used(51)::text,
    (60 + round(extract(epoch FROM now() - date_trunc('minute', now()))))::integer::text);
  -- No hours left.
  PERFORM pg_temp.set_used(18, 18000);
  k := public._transcribe_roll_room(r);
  PERFORM pg_temp.is('6 no Part 2 without hours', k::text, NULL);
  PERFORM pg_temp.is('6 and the room is over', (SELECT (ended_at IS NOT NULL)::text FROM public.transcribe_rooms WHERE id = r), 'true');
  c := pg_temp.circle(18, ARRAY[47]);
  PERFORM pg_temp.is('6 a new room is refused', pg_temp.try(format('SELECT pg_temp.room(18, %L)', c)), 'CC006');
  UPDATE auth.users SET is_anonymous = true WHERE id = pg_temp.u(47);
  PERFORM pg_temp.is('8 a guest account reads that the host is out', pg_temp.try(format('SELECT pg_temp.room(47, %L)', c)), 'CC031');
  PERFORM pg_temp.is('6 the old way in is refused too', pg_temp.try(format(
    'SELECT pg_temp.as_(18); INSERT INTO public.clarity_sessions(id, code, creator_name, creator_profile_id) VALUES (%L, %L, ''x'', %L); SELECT public.create_transcribe_room(public._transcribe_new_room_code(), ''x'', %L, true)',
    r, upper(substr(md5(r::text), 1, 8)), pg_temp.u(18), r)), 'CC006');
  c := pg_temp.circle(26, ARRAY[27]); j := pg_temp.pass(26, c); PERFORM pg_temp.set_used(26, 18000);
  PERFORM pg_temp.is('6 in a running call it is not', pg_temp.try(format('SELECT pg_temp.room(26, %L)', c)), 'ok');
  k := public._transcribe_roll_room((SELECT id FROM public.transcribe_rooms WHERE conversation_id = c AND ended_at IS NULL));
  PERFORM pg_temp.is('6 nor is its Part 2', (k IS NOT NULL)::text, 'true');

  -- 9. my_plan and the two exemption tables.
  PERFORM pg_temp.set_used(28, 5430); PERFORM pg_temp.as_(28); j := public.my_plan();
  PERFORM pg_temp.is('9 used, limit, flags', concat_ws(' ', j ->> 'meeting_minutes_used', j ->> 'meeting_minutes_limit', j ->> 'mirror_limit', j ->> 'meeting_unlimited', j ->> 'mirror_unlimited'), '90 300 50 false false');
  PERFORM pg_temp.is('9 renews on the 1st, UTC', (j ->> 'renews_at')::timestamptz::text, ((date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC')::text);
  INSERT INTO public.chat_call_share_exempt(user_id) VALUES (pg_temp.u(28)); j := public.my_plan();
  PERFORM pg_temp.is('9 one table lifts only the hours', (j ->> 'meeting_unlimited') || (j ->> 'mirror_unlimited'), 'truefalse');
  PERFORM pg_temp.set_used(28, 99999); PERFORM pg_temp.is('9 and starts any call', pg_temp.pass(28, pg_temp.circle(28, ARRAY[29])) ->> 'err', NULL);
  INSERT INTO public.plan_exempt(user_id) VALUES (pg_temp.u(29)); PERFORM pg_temp.as_(29); j := public.my_plan();
  PERFORM pg_temp.is('9 the other lifts both', (j ->> 'meeting_unlimited') || (j ->> 'mirror_unlimited'), 'truetrue');
  PERFORM pg_temp.as_(1); j := public.my_plan();
  PERFORM pg_temp.is('9 Premium', concat_ws(' ', j ->> 'plan', j ->> 'meeting_minutes_limit', j ->> 'mirror_limit', j ->> 'meeting_unlimited'), 'premium 1800 500 false');
  UPDATE public.plan_settings SET enforce = false; PERFORM pg_temp.as_(10); j := public.my_plan();
  PERFORM pg_temp.is('9 the switch off lifts both', (j ->> 'meeting_unlimited') || (j ->> 'mirror_unlimited'), 'truetrue');
  PERFORM pg_temp.is('9 and the refusal', pg_temp.pass(10, pg_temp.circle(10, ARRAY[12])) ->> 'err', NULL);
  UPDATE public.plan_settings SET enforce = true;

  -- 10. The app-wide line.
  c := pg_temp.circle(30, ARRAY[31]); j := pg_temp.pass(30, c);
  d := pg_temp.dm(32, 33); j := pg_temp.ring(32, d);
  INSERT INTO public.chat_call_meter(month, minutes, mb) VALUES (public._chat_call_month(), 4500, 45000) ON CONFLICT (month) DO UPDATE SET minutes = 4500, mb = 45000;
  j := pg_temp.minutes(c, 2, ARRAY[30,31]); PERFORM pg_temp.is('10 a running call goes on', j ->> 'end', NULL);
  PERFORM pg_temp.is('10 a dropped person rejoins', pg_temp.pass(31, c) ->> 'err', NULL);
  PERFORM pg_temp.is('10 a ringing call can be answered', pg_temp.ring(33, d) ->> 'status', 'answered');
  PERFORM pg_temp.is('10 a new call is refused', pg_temp.pass(34, pg_temp.circle(34, ARRAY[35])) ->> 'err', 'CC002');
  PERFORM pg_temp.is('10 and a new ring', pg_temp.ring(34, pg_temp.dm(34, 35)) ->> 'err', 'CC002');
  UPDATE public.chat_call_meter SET minutes = 0, mb = 0 WHERE month = public._chat_call_month();

  -- 12. The estimate: 14 people, every camera on, 60 minutes.
  PERFORM pg_temp.premium(36);
  c := pg_temp.circle(36, ARRAY(SELECT generate_series(1, 35))); j := pg_temp.pass(36, c);
  PERFORM pg_temp.sweep(c, ARRAY(SELECT generate_series(1, 13)) || 36, true); -- joining: the first minute is counted here
  PERFORM pg_temp.age(c, '60 minutes'); PERFORM pg_temp.sweep(c, ARRAY(SELECT generate_series(1, 13)) || 36, true);
  SELECT mb INTO m FROM public.chat_call_meter WHERE month = public._chat_call_month();
  PERFORM pg_temp.is('12 14 x 60 x (13 x 0.6 + 8 x 5)', round(m)::text, '40152');
  UPDATE public.chat_call_meter SET minutes = 0, mb = 0 WHERE month = public._chat_call_month();

  -- 13. Fourteen in a call; groups hold anyone.
  PERFORM pg_temp.is('13 the 15th is refused as full', pg_temp.pass(14, c) ->> 'err', 'CC004');
  PERFORM pg_temp.age(c, '1 minute'); PERFORM pg_temp.sweep(c, ARRAY(SELECT generate_series(1, 12)) || 36);
  j := pg_temp.pass(14, c);
  PERFORM pg_temp.is('13 with 13 others a person gets in', j ->> 'err', NULL);
  PERFORM pg_temp.is('13 the room holds 14', j ->> 'room_cap', '14');
  PERFORM pg_temp.is('13 now full again', pg_temp.pass(15, c) ->> 'err', 'CC004');
  PERFORM pg_temp.premium(37);
  d := pg_temp.event(37, ARRAY(SELECT generate_series(1, 20)), now(), 60); j := pg_temp.pass(1, d);
  PERFORM pg_temp.sweep(d, ARRAY(SELECT generate_series(1, 13)));
  PERFORM pg_temp.is('13 an event keeps a place for its absent host', pg_temp.pass(14, d) ->> 'err', 'CC004');
  PERFORM pg_temp.is('13 which the host takes', pg_temp.pass(37, d) ->> 'err', NULL);
  -- The chat has 36 members already. Every way in still works.
  SELECT count(*) INTO n FROM public.chat_circle_members WHERE conversation_id = c;
  PERFORM pg_temp.is('13 more than 30 members', (n > 30)::text, 'true');
  SELECT code INTO txt FROM public.chat_circle_links WHERE conversation_id = c;
  PERFORM pg_temp.as_(38); j := public.circle_ask(txt); PERFORM pg_temp.is('13 the link: may ask', j ->> 'state', 'waiting');
  PERFORM pg_temp.as_(36); PERFORM pg_temp.is('14 let in while the call is full', public.circle_let_in(c, pg_temp.u(38)), 'ok');
  PERFORM pg_temp.is('14 a member now, refused at the full call', pg_temp.pass(38, c) ->> 'err', 'CC004');
  PERFORM pg_temp.is('14 who may write in the chat', pg_temp.try(format('SELECT public._chat_assert_can_post(%L, %L)', c, pg_temp.u(38))), 'ok');
  PERFORM pg_temp.sweep(c, ARRAY(SELECT generate_series(1, 12)) || 36 || 14);
  PERFORM pg_temp.age(c, '1 minute'); PERFORM pg_temp.sweep(c, ARRAY(SELECT generate_series(1, 12)) || 36);
  PERFORM pg_temp.is('14 and joins a minute after one person, who came 1 minute before, leaves', pg_temp.pass(38, c) ->> 'err', NULL);
  PERFORM pg_temp.as_(36);
  PERFORM pg_temp.dm(36, 39);
  j := public.circle_add_people(c, jsonb_build_array(jsonb_build_object('id', pg_temp.u(39))));
  PERFORM pg_temp.is('13 added by the host', j ->> 'refused', '[]');
  PERFORM pg_temp.is('13 the email invite', public._circle_invite_join(c, pg_temp.u(40), pg_temp.u(36)) ->> 'outcome', 'member');
  INSERT INTO public.chat_circle_members(conversation_id, profile_id, way, joined_at, left_at) VALUES (c, pg_temp.u(41), 'link', now() - interval '1 hour', now() - interval '1 minute');
  PERFORM public._held_restore_seats(pg_temp.u(41));
  PERFORM pg_temp.is('13 a guest seat after signing up', public._circle_is_member(c, pg_temp.u(41))::text, 'true');
  PERFORM pg_temp.is('13 one Create names at most 20', pg_temp.try('SELECT public._circle_people_check((SELECT jsonb_agg(jsonb_build_object(''id'', gen_random_uuid())) FROM generate_series(1, 21)))'), '22023');
  PERFORM pg_temp.is('13 control: 20 pass', pg_temp.try('SELECT public._circle_people_check((SELECT jsonb_agg(jsonb_build_object(''id'', gen_random_uuid())) FROM generate_series(1, 20)))'), 'ok');

  -- 15. Free calls and the moment their length changed.
  c := pg_temp.circle(42, ARRAY[43]); j := pg_temp.pass(42, c); PERFORM pg_temp.minutes(c, 1, ARRAY[42,43]);
  PERFORM pg_temp.is('15 a Free call lasts 45', pg_temp.len(c), '45');
  UPDATE public.plan_settings SET free_length_from = now(); PERFORM pg_temp.sweep(c, ARRAY[42,43]);
  PERFORM pg_temp.is('15 one that began before the change keeps 90', pg_temp.len(c), '90');
  UPDATE public.plan_settings SET free_length_from = now() - interval '1 day';
  d := pg_temp.event(43, ARRAY[44], now() + interval '20 minutes', 120); j := pg_temp.pass(44, d);
  PERFORM pg_temp.sweep(d, ARRAY[44]);
  PERFORM pg_temp.is('15 a Free event''s 45 run from its scheduled start', pg_temp.len(d), '65');
  -- 2, 15. Moving the event's time while its call runs neither keeps a Free call alive nor stops the count.
  d := pg_temp.event(53, ARRAY[54,55], now() + interval '10 minutes', 120); j := pg_temp.pass(54, d); PERFORM pg_temp.sweep(d, ARRAY[54,55]);
  PERFORM pg_temp.age(d, '50 minutes');
  UPDATE public.events e SET datetime = now() + interval '30 minutes' FROM public.chat_conversations v WHERE v.event_id = e.id AND v.id = d;
  j := pg_temp.sweep(d, ARRAY[54,55]);
  PERFORM pg_temp.is('15 an event moved later ends its Free call 90 minutes after it began', pg_temp.len(d), '90');
  PERFORM pg_temp.is('2 and counts, the host never there', pg_temp.used(53)::text, '180');
  PERFORM pg_temp.age(d, '41 minutes');
  UPDATE public.events e SET datetime = now() + interval '30 minutes' FROM public.chat_conversations v WHERE v.event_id = e.id AND v.id = d;
  j := pg_temp.sweep(d, ARRAY[54,55]); PERFORM pg_temp.is('15 so moving it again does not help', j ->> 'end', 'hour');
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
want = 102
if res['n'] < want: print(f"FAIL only {res['n']} checks ran, at least {want} expected"); sys.exit(1)
if res['bad']: sys.exit(1)
print(f"PASS: {res['n']} checks")
PY
