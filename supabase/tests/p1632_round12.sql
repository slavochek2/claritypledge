-- P1632 test (round 12): A card-gone refusal marks the draft partner_lost; B an unverified account is told so before any reopen; C place B reads the owner's messages within an hour
-- of the card (the closest 60); D a guess of more than 14 words is dropped and a line is cut to 120 characters. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.th(p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.card_of(p_point uuid) RETURNS uuid LANGUAGE sql AS $f$ SELECT s.message_id FROM public.point_chat_shares s WHERE s.point_id = p_point ORDER BY s.created_at DESC LIMIT 1 $f$;
CREATE FUNCTION pg_temp.private_card(p_body text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE d uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press(p_body, false);
  PERFORM pg_temp.pub_point(d, 'private');
  RETURN (pg_temp.d(d)).point_id;
END $f$;
CREATE FUNCTION pg_temp.go5(p_who uuid, p_point uuid, p_card uuid) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT pg_temp.rpc(p_who, format('public.clarify_start_story(%L, %L, NULL, NULL, %L)', 'for_point', p_point, p_card)) $f$;
CREATE FUNCTION pg_temp.gdone(p_d uuid, p_res jsonb) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public._clarify_complete_run(p_d, p_res, 0.01, (SELECT spend_id FROM public.clarify_drafts WHERE id = p_d), NULL, NULL) $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; card uuid; r jsonb; root uuid; s uuid; pub jsonb; e jsonb; b jsonb; m1 uuid; m2 uuid; m3 uuid; m4 uuid; g uuid;
        ok14 text := 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen';
        w15 text := 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';
        w20 text := 'abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh abcdefgh';
        tabs text := E'one\ttwo\nthree four five six seven eight nine ten eleven twelve thirteen\nfourteen fifteen';
        long14 text := 'aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee ffffffffff gggggggggg hhhhhhhhhh iiiiiiiiii jjjjjjjjjj kkkkkkkkkk llllllllll mmmmmmmmmm nnnnnnnnnn';
BEGIN
  -- A. the card gone: the refusal marks the draft partner_lost, so the thread says partner_gone before the next Publish
  p := pg_temp.private_card('STUB-TOPICS Card gone r23');
  card := pg_temp.card_of(p);
  r := pg_temp.go5(u, p, card);
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because plans keep moving') ->> 'draft_id')::uuid;
  b := pg_temp.begin_run(s);
  PERFORM pg_temp.done_run(s, jsonb_build_object('decision', 'story', 'text', 'Plans keep moving.', 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
  e := (SELECT x FROM jsonb_array_elements(pg_temp.th(root) -> 'drafts') x WHERE x ->> 'id' = s::text);
  PERFORM pg_temp.rec('CONTROL: before the card is gone the draft is not partner_gone', e ->> 'partner_gone' = 'false', e::text);
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL, attachment_kind = NULL, attachment_id = NULL WHERE id = card;
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('the refusal is card_gone (the point is still there)', pub ->> 'code' = 'card_gone', pub::text);
  e := (SELECT x FROM jsonb_array_elements(pg_temp.th(root) -> 'drafts') x WHERE x ->> 'id' = s::text);
  PERFORM pg_temp.rec('the thread does not say the link is gone', e ->> 'partner_gone' = 'false', e::text);
  PERFORM pg_temp.rec('the draft keeps the point link and its visibility lock (a story of a private point is private)', e ->> 'link_point_id' = p::text AND e ->> 'visibility_locked' = 'true', e::text);
  PERFORM pg_temp.rec('and is no longer a to-chat draft', e ->> 'to_chat' = 'false', e::text);
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('the next Publish makes the private linked story', pub ->> 'status' = 'published' AND (pub ->> 'linked')::boolean AND pub ->> 'visibility' = 'private', pub::text);
  PERFORM pg_temp.rec('the draft kept its story', e ->> 'story_text' = 'Plans keep moving.', e::text);

  -- C. place B: the owner's messages within an hour of the card, the closest first
  PERFORM pg_temp.idle();
  p := pg_temp.private_card('STUB-TOPICS Card hour r23');
  card := pg_temp.card_of(p);
  m1 := pg_temp.msg(u, 'FAR BEFORE the card three hours ago r23');
  m2 := pg_temp.msg(u, 'NEAR BEFORE the card half an hour ago r23');
  m3 := pg_temp.msg(u, 'FAR AFTER the card three hours later r23');
  m4 := pg_temp.msg(u, 'NEAR FORWARDED text r23');
  UPDATE public.chat_messages SET forwarded_from_message_id = m1 WHERE id = m4;
  UPDATE public.chat_messages SET created_at = (SELECT c.created_at FROM public.chat_messages c WHERE c.id = card) - interval '3 hours' WHERE id = m1;
  UPDATE public.chat_messages SET created_at = (SELECT c.created_at FROM public.chat_messages c WHERE c.id = card) - interval '30 minutes' WHERE id = m2;
  UPDATE public.chat_messages SET created_at = (SELECT c.created_at FROM public.chat_messages c WHERE c.id = card) + interval '3 hours' WHERE id = m3;
  PERFORM pg_temp.idle();
  r := pg_temp.go5(u, p, card);
  b := pg_temp.begin_run((r ->> 'draft_id')::uuid);
  PERFORM pg_temp.rec('C: a message half an hour before the card is read', b::text LIKE '%NEAR BEFORE%', left(b::text, 300));
  PERFORM pg_temp.rec('C: a message three hours before is not', b::text NOT LIKE '%FAR BEFORE%', left(b::text, 300));
  PERFORM pg_temp.rec('C: a forwarded message is not an owner line', b::text NOT LIKE '%NEAR FORWARDED%', left(b::text, 300));
  PERFORM pg_temp.rec('C: a message three hours after is not', b::text NOT LIKE '%FAR AFTER%', left(b::text, 300));

  -- D. what the server enforces on a guess: at most 14 words, a line cut to 120 characters
  g := pg_temp.press('STUB-TOPICS Guess limits r23', false);
  g := (pg_temp.pub_point(g, 'private') -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.begin_run(g);
  PERFORM pg_temp.gdone(g, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array(w15, ok14, long14, w20, tabs)));
  PERFORM pg_temp.rec('D: a 15-word guess is dropped, a 14-word one is kept', (pg_temp.d(g)).guesses ? ok14 AND NOT ((pg_temp.d(g)).guesses ? w15), (pg_temp.d(g)).guesses::text);
  PERFORM pg_temp.rec('D: a line is cut to 120 characters', EXISTS (SELECT 1 FROM jsonb_array_elements_text((pg_temp.d(g)).guesses) x WHERE char_length(x) = 120 AND left(long14, 120) = x), (pg_temp.d(g)).guesses::text);
  PERFORM pg_temp.rec('D: a 20-word guess longer than 120 characters is dropped, not cut to a fragment', NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text((pg_temp.d(g)).guesses) x WHERE x LIKE 'abcdefgh%'), (pg_temp.d(g)).guesses::text);
  PERFORM pg_temp.rec('D: tabs and newlines count as separators: 15 words split by them are dropped', NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text((pg_temp.d(g)).guesses) x WHERE x LIKE '%fifteen%'), (pg_temp.d(g)).guesses::text);
  PERFORM pg_temp.rec('D: no line is longer than 120', NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text((pg_temp.d(g)).guesses) x WHERE char_length(x) > 120), (pg_temp.d(g)).guesses::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; card uuid; r1 jsonb; r2 jsonb;
BEGIN
  -- B. an unverified account that already has a thread of this point gets 'unverified', not a reopen
  p := pg_temp.private_card('STUB-TOPICS Unverified reopen r23');
  card := pg_temp.card_of(p);
  PERFORM pg_temp.idle();
  r1 := pg_temp.go5(u, p, card);
  PERFORM pg_temp.rec('setup: the first press starts', r1 ->> 'status' = 'started', r1::text);
  PERFORM pg_temp.rec('CONTROL: a verified second press reopens', pg_temp.go5(u, p, card) ->> 'reopened' = 'true');
  UPDATE public.profiles SET is_verified = false WHERE id = u;
  r2 := pg_temp.go5(u, p, card);
  PERFORM pg_temp.rec('B: an unverified account is told so', r2 ->> 'status' = 'unverified', r2::text);
  UPDATE public.profiles SET is_verified = true WHERE id = u;
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); d uuid; g uuid; s uuid; b jsonb; r jsonb;
BEGIN
  -- round 15: a point draft made from a tapped guess tells its run so (decision 29: such a run never ends as a refusal); a plain press does not
  PERFORM pg_temp.idle();
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'We moved to four days and nobody missed the Friday r25', '{}', '{}', 'private') RETURNING id INTO s;
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, NULL, %L)', 'for_story', s));
  d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('setup: the point guess row', (pg_temp.d(d)).run_kind = 'guess' AND (pg_temp.d(d)).guess_for = 'point', to_jsonb(pg_temp.d(d))::text);
  PERFORM pg_temp.begin_run(d);
  PERFORM pg_temp.gdone(d, jsonb_build_object('decision', 'guesses', 'guesses', jsonb_build_array('Why I want to decide this myself')));
  r := pg_temp.rpc(u, format('public.clarify_guess_pick(%L, 0)', d));
  s := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('setup: the pick starts a point draft', r ->> 'status' = 'started' AND (pg_temp.d(s)).kind = 'point', r::text);
  b := pg_temp.begin_run(s);
  PERFORM pg_temp.rec('the begin of a picked point says picked', b ->> 'picked' = 'true', left(b::text, 300));
  PERFORM pg_temp.idle();
  d := pg_temp.press('STUB-TOPICS Plain press r25', false);
  b := pg_temp.begin_run(d);
  PERFORM pg_temp.rec('CONTROL: a plain press is not picked', COALESCE(b ->> 'picked', 'false') = 'false', left(b::text, 300));
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
