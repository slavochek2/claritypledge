-- P1632 test (decision 31): "+ Add a story" on a chat point card. The start carries the card's chat message id; the story published from that thread is bound to the
-- card (point_chat_stories with the message id), and the thread says it publishes to chat. Needs p1632_helpers.sql first.
CREATE TEMP TABLE t_fail (name text, info text);
CREATE TEMP TABLE t_ok (name text);
CREATE FUNCTION pg_temp.rec(p_name text, p_ok boolean, p_info text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_ok IS TRUE THEN INSERT INTO t_ok VALUES (p_name); ELSE INSERT INTO t_fail VALUES (p_name, left(COALESCE(p_info, ''), 160)); END IF;
END $f$;
CREATE FUNCTION pg_temp.idle() RETURNS void LANGUAGE sql AS $f$ UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = pg_temp.u() AND state IN ('queued', 'running') $f$;
CREATE FUNCTION pg_temp.say(p_root uuid, p_text text) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(pg_temp.u(), format('public.clarify_message(%L, %L)', p_root, p_text)) $f$;
CREATE FUNCTION pg_temp.th(p_who uuid, p_root uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT pg_temp.rpc(p_who, format('public.get_clarify_thread(%L)', p_root)) $f$;
CREATE FUNCTION pg_temp.card_of(p_point uuid) RETURNS uuid LANGUAGE sql AS $f$ SELECT s.message_id FROM public.point_chat_shares s WHERE s.point_id = p_point ORDER BY s.created_at DESC LIMIT 1 $f$;
CREATE FUNCTION pg_temp.private_card(p_body text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE d uuid;
BEGIN
  PERFORM pg_temp.idle();
  d := pg_temp.press(p_body, false);
  PERFORM pg_temp.pub_point(d, 'private');
  RETURN (pg_temp.d(d)).point_id;
END $f$;
CREATE FUNCTION pg_temp.finish(p_d uuid, p_text text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE b jsonb := pg_temp.begin_run(p_d);
BEGIN
  RETURN pg_temp.done_run(p_d, jsonb_build_object('decision', 'story', 'text', p_text, 'cited', jsonb_build_array(COALESCE(b -> 'owner_lines' -> 0 ->> 'id', 'instruction'))));
END $f$;
CREATE FUNCTION pg_temp.go5(p_who uuid, p_point uuid, p_card uuid) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT pg_temp.rpc(p_who, format('public.clarify_start_story(%L, %L, NULL, NULL, %L)', 'for_point', p_point, p_card)) $f$;

DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); p uuid; p2 uuid; card uuid; card2 uuid; r jsonb; root uuid; s uuid; pub jsonb; n integer;
BEGIN
  p := pg_temp.private_card('STUB-TOPICS Card start r20');
  card := pg_temp.card_of(p);
  PERFORM pg_temp.rec('setup: the point has a chat card', card IS NOT NULL);
  -- start from the card
  r := pg_temp.go5(u, p, card);
  PERFORM pg_temp.rec('start from the card', r ->> 'status' = 'started', r::text);
  root := (r ->> 'thread_root_id')::uuid;
  PERFORM pg_temp.rec('the thread start keeps the card', (SELECT t.card_message_id FROM public.clarify_thread_starts t WHERE t.root_id = root) = card);
  -- refusals: a card of no point of this id, an unknown message, another person
  p2 := pg_temp.private_card('STUB-TOPICS Other card r20');
  card2 := pg_temp.card_of(p2);
  PERFORM pg_temp.idle();
  PERFORM pg_temp.rec('another point''s card is refused', pg_temp.go5(u, p, card2) ->> 'code' = 'not_available', pg_temp.go5(u, p, card2)::text);
  PERFORM pg_temp.rec('an unknown message is refused', pg_temp.go5(u, p, gen_random_uuid()) ->> 'code' = 'not_available');
  PERFORM pg_temp.rec('a plain message (not a card) is refused', pg_temp.go5(u, p, pg_temp.msg(u, 'hello r20')) ->> 'code' = 'not_available');
  PERFORM pg_temp.rec('another person gets no thread with this card', pg_temp.go5(o, p, card) ->> 'status' IS DISTINCT FROM 'started', pg_temp.go5(o, p, card)::text);
  -- the story, answered and published
  r := pg_temp.say(root, 'Because she never confirms the time');
  s := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.rec('the answer starts a story draft', r ->> 'status' = 'started' AND r ->> 'kind' = 'story', r::text);
  PERFORM pg_temp.finish(s, 'She never confirms the time.');
  PERFORM pg_temp.rec('the draft says it publishes to chat', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'true', pg_temp.th(u, root)::text);
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('published', pub ->> 'status' = 'published' AND (pub ->> 'linked')::boolean, pub::text);
  PERFORM pg_temp.rec('the story is bound to the card', EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = (pub ->> 'story_id')::uuid AND b.point_id = p AND b.message_id = card), pub::text);
  PERFORM pg_temp.rec('and linked to the point', EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.story_id = (pub ->> 'story_id')::uuid AND sp.point_id = p));
  -- decision 33: a PUBLISHED story bound to a card says "This chat" (to_chat) whether the card is still live or not
  PERFORM pg_temp.rec('published and bound: to_chat is true', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'true', pg_temp.th(u, root)::text);
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL, attachment_kind = NULL, attachment_id = NULL WHERE id = card;
  PERFORM pg_temp.rec('published and bound, the card gone since: to_chat stays true', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'true', pg_temp.th(u, root)::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; r jsonb; root uuid; s uuid; pub jsonb;
BEGIN
  -- CONTROL: a start without a card is as before: no chat binding, and the draft does not say "to chat"
  p := pg_temp.private_card('STUB-TOPICS No card start r20');
  r := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because it matters to me') ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'It matters to me.');
  PERFORM pg_temp.rec('CONTROL: no card, no to_chat', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'false');
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('CONTROL: no card, publishes unbound', pub ->> 'status' = 'published' AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = (pub ->> 'story_id')::uuid), pub::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; card uuid; r jsonb; root uuid; s uuid; pub jsonb;
BEGIN
  -- round 11 (batch 2): the card deleted before Publish: "Publish to chat" cannot land, so it is refused (never a silent private story); the draft stays, reads as private, and the next Publish works
  p := pg_temp.private_card('STUB-TOPICS Card deleted r20');
  card := pg_temp.card_of(p);
  r := pg_temp.go5(u, p, card);
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because plans keep moving') ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'Plans keep moving.');
  PERFORM pg_temp.rec('before the delete the draft says to_chat', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'true');
  UPDATE public.chat_messages SET deleted_at = now(), body = NULL, attachment_kind = NULL, attachment_id = NULL WHERE id = card;
  PERFORM pg_temp.rec('a deleted card: the draft no longer says to_chat', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'false', pg_temp.th(u, root)::text);
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('a deleted card: Publish to chat is refused', pub ->> 'status' = 'refused' AND pub ->> 'code' = 'card_gone', pub::text);
  PERFORM pg_temp.rec('and nothing was created', NOT EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = p AND sp.author_id = u), pub::text);
  pub := pg_temp.pub_story(s, 'private');
  PERFORM pg_temp.rec('the next Publish is the plain private one', pub ->> 'status' = 'published' AND NOT EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = (pub ->> 'story_id')::uuid), pub::text);

  -- to_chat is Publish's own answer (_clarify_card_ok), not only "the card row is not deleted": a card message that is no longer a share of the point is not one Publish binds to
  p := pg_temp.private_card('STUB-TOPICS Card not ok r22');
  card := pg_temp.card_of(p);
  r := pg_temp.go5(u, p, card);
  root := (r ->> 'thread_root_id')::uuid;
  s := (pg_temp.say(root, 'Because it keeps happening') ->> 'draft_id')::uuid;
  PERFORM pg_temp.finish(s, 'It keeps happening.');
  PERFORM pg_temp.rec('a live private card: to_chat is true', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'true');
  DELETE FROM public.point_chat_shares WHERE message_id = card;
  PERFORM pg_temp.rec('the card row is untouched but not usable: to_chat is false', (SELECT e ->> 'to_chat' FROM jsonb_array_elements(pg_temp.th(u, root) -> 'drafts') e WHERE e ->> 'id' = s::text) = 'false', pg_temp.th(u, root)::text);
END $t$;

DO $t$
DECLARE u uuid := pg_temp.u(); p uuid; p2 uuid; card uuid; card2 uuid; r1 jsonb; r2 jsonb; r3 jsonb; root uuid; n integer;
BEGIN
  -- round 11 (batch 2, item 8): pressing "+ Add a story" again on the same point (same card) reopens that thread: no new root, no new start row, no new guess run
  p := pg_temp.private_card('STUB-TOPICS Reopen r22');
  card := pg_temp.card_of(p);
  PERFORM pg_temp.idle();
  r1 := pg_temp.go5(u, p, card);
  root := (r1 ->> 'thread_root_id')::uuid;
  PERFORM pg_temp.rec('setup: the first press starts a thread with a guess run', r1 ->> 'status' = 'started' AND r1 ->> 'draft_id' IS NOT NULL, r1::text);
  r2 := pg_temp.go5(u, p, card);
  PERFORM pg_temp.rec('the second press opens the same thread', (r2 ->> 'thread_root_id')::uuid = root AND r2 ->> 'status' = 'started', r2::text);
  PERFORM pg_temp.rec('and starts no new guess run', r2 ->> 'draft_id' IS NULL, r2::text);
  SELECT count(*) INTO n FROM public.clarify_thread_starts t WHERE t.owner_id = u AND t.partner_point_id = p;
  PERFORM pg_temp.rec('one start row for the point', n = 1, n::text);
  SELECT count(*) INTO n FROM public.clarify_drafts d WHERE d.owner_id = u AND d.run_kind = 'guess' AND d.guess_place = 'B' AND d.link_point_id = p;
  PERFORM pg_temp.rec('one guess row for the point', n = 1, n::text);
  -- the same press with no card: a different start (no card) makes its own thread, the first stays
  r3 := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  PERFORM pg_temp.rec('CONTROL: a press without the card is a different start: a new thread', (r3 ->> 'thread_root_id')::uuid IS DISTINCT FROM root AND r3 ->> 'status' = 'started', r3::text);
  r3 := pg_temp.rpc(u, format('public.clarify_start_story(%L, %L)', 'for_point', p));
  PERFORM pg_temp.rec('and that one reopens on a second press', (r3 ->> 'thread_root_id')::uuid IS DISTINCT FROM root AND r3 ->> 'draft_id' IS NULL, r3::text);
  -- CONTROL: another point starts its own thread
  p2 := pg_temp.private_card('STUB-TOPICS Reopen other r22');
  card2 := pg_temp.card_of(p2);
  PERFORM pg_temp.idle();
  r3 := pg_temp.go5(u, p2, card2);
  PERFORM pg_temp.rec('CONTROL: another point starts a new thread', (r3 ->> 'thread_root_id')::uuid IS DISTINCT FROM root AND r3 ->> 'draft_id' IS NOT NULL, r3::text);
  PERFORM pg_temp.idle();
END $t$;

DO $t$
BEGIN
  IF EXISTS (SELECT 1 FROM t_fail) THEN
    RAISE EXCEPTION 'FAILED % of %: %', (SELECT count(*) FROM t_fail), (SELECT count(*) FROM t_fail) + (SELECT count(*) FROM t_ok), (SELECT string_agg(name || ' {' || info || '}', ' | ') FROM t_fail);
  END IF;
END $t$;
