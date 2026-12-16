-- P1632 test: Publish. Every row of the spec's publish table, nothing left behind by a failed step, once only, both link orders, a partner that is gone. Needs p1632_helpers.sql first.
DO $t$
DECLARE
  u uuid := pg_temp.u(); p uuid; p2 uuid; d uuid; d2 uuid; r jsonb; r2 jsonb; s uuid; doc uuid; n int; n2 int; cid uuid; msg uuid; e text; x text;
BEGIN
  -- row 1: a public point
  p := pg_temp.point(u, 'public', 'P1632 public point');
  d := pg_temp.story(p, NULL, 'public', true);
  r := pg_temp.pub_story(d, 'public', false);
  PERFORM pg_temp.chk('public story needs the warning', r ->> 'code' = 'needs_warning', r::text);
  PERFORM pg_temp.chk('a stale visibility is refused', pg_temp.pub_story(d, 'private') ->> 'code' = 'visibility_changed');
  r := pg_temp.pub_story(d, 'public');
  s := (r ->> 'story_id')::uuid;
  PERFORM pg_temp.chk('row 1', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND EXISTS (SELECT 1 FROM public.story_points WHERE story_id = s AND point_id = p)
                      AND (SELECT visibility::text = 'public' AND content = 'My story text.' AND author_id = u FROM public.stories WHERE id = s), r::text);
  -- double publish: one story
  r2 := pg_temp.pub_story(d, 'public');
  PERFORM pg_temp.chk('double publish', r2 ->> 'status' = 'already' AND (r2 ->> 'story_id')::uuid = s, r2::text);
  -- a second story on the same point
  PERFORM pg_temp.chk('one story per person per point', pg_temp.pub_story(pg_temp.story(p, NULL, 'public', true), 'public') ->> 'code' = 'existing_story');
  -- row 2: private point with a live card, the point published first (link order: point, then story)
  d := pg_temp.press('P1632 the reason I hold it is that it happened to me', true);
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('point published', r ->> 'status' = 'published', r::text);
  PERFORM pg_temp.chk('offer is a story', r -> 'offer' ->> 'kind' = 'story' AND r -> 'offer' ->> 'state' = 'queued', r::text);
  d2 := (r -> 'offer' ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('offer is linked and locked to the point', (pg_temp.d(d2)).link_point_id = (pg_temp.d(d)).point_id AND (pg_temp.d(d2)).visibility_locked AND (pg_temp.d(d2)).visibility = 'private');
  r2 := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('point retry: already, no second offer', r2 ->> 'status' = 'already' AND r2 -> 'offer' = 'null'::jsonb, r2::text);
  PERFORM pg_temp.chk('one story draft', (SELECT count(*) FROM public.clarify_drafts WHERE basis_draft_id = d) = 1);
  PERFORM pg_temp.chk('story run begins', pg_temp.begin_run(d2) ->> 'kind' = 'story');
  r := pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'It happened to me. #tag', 'cited', to_jsonb((pg_temp.d(d2)).sent_ids)));
  PERFORM pg_temp.chk('story completes, model # removed', r ->> 'status' = 'done' AND (pg_temp.d(d2)).story_text = 'It happened to me. tag', r::text);
  PERFORM pg_temp.chk('locked visibility cannot be switched', pg_temp.rpc(u, format('public.clarify_set_visibility(%L, %L)', d2, 'public')) ->> 'code' = 'locked');
  r := pg_temp.pub_story(d2, 'private');
  PERFORM pg_temp.chk('row 2', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean
     AND EXISTS (SELECT 1 FROM public.point_chat_stories WHERE story_id = (r ->> 'story_id')::uuid AND point_id = (pg_temp.d(d)).point_id), r::text);
  -- row 3: a private point with no live card
  p := pg_temp.point(u, 'private', 'P1632 private point');
  r := pg_temp.pub_story(pg_temp.story(p, NULL, 'private', true), 'private');
  PERFORM pg_temp.chk('row 3', r ->> 'status' = 'published' AND EXISTS (SELECT 1 FROM public.story_points WHERE story_id = (r ->> 'story_id')::uuid AND point_id = p)
     AND (SELECT visibility::text FROM public.stories WHERE id = (r ->> 'story_id')::uuid) = 'private', r::text);
  -- row 4: nothing, public: the card in the Mirror
  r := pg_temp.pub_story(pg_temp.story(NULL, NULL, 'public'), 'public');
  PERFORM pg_temp.chk('row 4', r ->> 'status' = 'published' AND EXISTS (SELECT 1 FROM public.chat_messages WHERE id = (r ->> 'message_id')::uuid AND conversation_id = pg_temp.conv()
     AND attachment_kind = 'story' AND attachment_id = (r ->> 'story_id')::uuid), r::text);
  -- row 5: nothing, private: no card
  r := pg_temp.pub_story(pg_temp.story(), 'private');
  PERFORM pg_temp.chk('row 5', r ->> 'status' = 'published' AND NOT EXISTS (SELECT 1 FROM public.chat_messages WHERE attachment_id = (r ->> 'story_id')::uuid)
     AND (SELECT visibility::text FROM public.stories WHERE id = (r ->> 'story_id')::uuid) = 'private', r::text);
  -- a doc
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 doc', 'public') RETURNING id INTO doc;
  r := pg_temp.pub_story(pg_temp.story(NULL, doc, 'public', true), 'public');
  PERFORM pg_temp.chk('doc', r ->> 'status' = 'published' AND (r ->> 'doc_added')::boolean AND EXISTS (SELECT 1 FROM public.doc_stories WHERE doc_id = doc AND story_id = (r ->> 'story_id')::uuid), r::text);
  -- a doc that changed its visibility since the start
  UPDATE public.clarity_docs SET visibility = 'private' WHERE id = doc;
  PERFORM pg_temp.chk('doc visibility read at publish', pg_temp.pub_story(pg_temp.story(NULL, doc, 'public', true), 'public') ->> 'code' = 'visibility_changed');
  -- the partner is gone
  p := pg_temp.point(u, 'public', 'P1632 doomed');
  d := pg_temp.story(p, NULL, 'public', true);
  DELETE FROM public.points WHERE id = p;
  PERFORM pg_temp.chk('gone partner: nothing is published', pg_temp.pub_story(d, 'public') ->> 'code' = 'partner_gone');
  r := pg_temp.pub_story(d, 'private');
  PERFORM pg_temp.chk('gone partner: unlinked with a code', r ->> 'status' = 'published' AND NOT (r ->> 'linked')::boolean AND r ->> 'link_code' = 'partner_gone', r::text);
  -- link order story, then point
  d := pg_temp.press('P1632 a reason and no claim, I was there', true, 'refuse');
  SELECT id INTO d2 FROM public.clarify_drafts WHERE basis_draft_id = d;
  PERFORM pg_temp.chk('reason without a claim: the story first', (pg_temp.d(d2)).kind = 'story' AND (pg_temp.d(d2)).state = 'queued');
  PERFORM pg_temp.begin_run(d2);
  PERFORM pg_temp.done_run(d2, jsonb_build_object('decision', 'story', 'text', 'I was there.', 'cited', to_jsonb((pg_temp.d(d2)).sent_ids)));
  r := pg_temp.pub_story(d2, 'private');
  s := (r ->> 'story_id')::uuid;
  PERFORM pg_temp.chk('asks what they took from it', r -> 'offer' ->> 'kind' = 'takeaway', r::text);
  PERFORM pg_temp.chk('story retry offers nothing more', pg_temp.pub_story(d2, 'private') -> 'offer' = 'null'::jsonb AND (SELECT count(*) FROM public.clarify_drafts WHERE basis_draft_id = d2) = 1);
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', (pg_temp.d(d2)).thread_root_id, 'I took from it that being there matters'));
  PERFORM pg_temp.chk('answer makes a point', r ->> 'kind' = 'point', r::text);
  d := (r ->> 'draft_id')::uuid;
  PERFORM pg_temp.chk('linked to the story', (pg_temp.d(d)).link_story_id = s AND (pg_temp.d(d)).visibility_locked);
  r := pg_temp.begin_run(d);
  PERFORM pg_temp.chk('answer run begins', r ->> 'status' = 'run', r::text);
  r := pg_temp.done_run(d, '{"decision":"draft","statement":"P1632 being there matters","cited":null}');
  PERFORM pg_temp.chk('answer run completes', r ->> 'status' = 'done', r::text);
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('story then point: linked', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean
     AND EXISTS (SELECT 1 FROM public.story_points WHERE story_id = s AND point_id = (pg_temp.d(d)).point_id), r::text);
  DELETE FROM public.story_points WHERE story_id = s;
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('retry repairs a missing link', r ->> 'status' = 'already' AND (r ->> 'linked')::boolean AND (SELECT count(*) FROM public.story_points WHERE story_id = s) = 1, r::text);
  -- the story of a locked point is gone: private and unlinked, with the code
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'gone soon', '{}', '{}', 'public') RETURNING id INTO s;
  d := pg_temp.press('P1632 second claim without reason', false);
  UPDATE public.clarify_drafts SET link_story_id = s, visibility = 'public', visibility_locked = true WHERE id = d;
  DELETE FROM public.stories WHERE id = s;
  INSERT INTO public.point_positions (point_id, user_id, "position") VALUES ((pg_temp.d(d)).point_id, u, 'agree');
  PERFORM pg_temp.chk('gone story: public is refused', pg_temp.rpc(u, format('public.clarify_publish(%L, NULL, %L, true)', d, 'public')) ->> 'code' = 'partner_gone');
  r := pg_temp.pub_point(d, 'private');
  PERFORM pg_temp.chk('gone story: unlinked with a code', r ->> 'status' = 'published' AND r ->> 'link_code' = 'partner_gone', r::text);
  -- a public pair: the public point replaces the private one and is linked
  INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'public story', '{}', '{}', 'public') RETURNING id INTO s;
  d := pg_temp.press('P1632 third claim', false);
  UPDATE public.clarify_drafts SET link_story_id = s, visibility = 'public', visibility_locked = true WHERE id = d;
  r := pg_temp.pub_point(d, 'public');
  PERFORM pg_temp.chk('public pair linked', r ->> 'status' = 'published' AND (r ->> 'linked')::boolean AND EXISTS (SELECT 1 FROM public.story_points WHERE story_id = s AND point_id = (pg_temp.d(d)).point_id), r::text);
  -- a link that fails for any other reason leaves nothing published
  d2 := pg_temp.press('P1632 fourth claim', false);
  SELECT pcs.story_id INTO s FROM public.point_chat_stories pcs JOIN public.stories st ON st.id = pcs.story_id AND st.author_id = u LIMIT 1;
  UPDATE public.clarify_drafts SET link_story_id = s, visibility = 'private', visibility_locked = true WHERE id = d2;
  r := pg_temp.pub_point(d2, 'private');
  PERFORM pg_temp.chk('failed link refuses', r ->> 'status' = 'refused' AND r ->> 'code' = 'story_bound', r::text);
  PERFORM pg_temp.chk('failed link left nothing', NOT EXISTS (SELECT 1 FROM public.point_chat_shares WHERE point_id = (pg_temp.d(d2)).point_id) AND (pg_temp.d(d2)).first_published_at IS NULL);
END $t$;

-- forced failure at each step of Publish: nothing is left. A temporary trigger raises on each table in turn.
CREATE FUNCTION pg_temp.boom() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'BOOM %', TG_TABLE_NAME; END $f$;
DO $t$
DECLARE
  u uuid := pg_temp.u(); tb text; d uuid; e text; before text; doc uuid; p uuid; sd uuid; kind text;
  snap constant text := $q$ SELECT concat_ws(',', (SELECT count(*) FROM public.stories), (SELECT count(*) FROM public.story_points), (SELECT count(*) FROM public.doc_stories), (SELECT count(*) FROM public.points),
      (SELECT count(*) FROM public.point_chat_shares), (SELECT count(*) FROM public.point_chat_stories), (SELECT count(*) FROM public.chat_messages), (SELECT count(*) FROM public.clarify_drafts),
      (SELECT count(*) FROM public.clarify_drafts WHERE first_published_at IS NOT NULL OR story_published_at IS NOT NULL)) $q$;
BEGIN
  INSERT INTO public.clarity_docs (owner_id, title, visibility) VALUES (u, 'P1632 doc 2', 'public') RETURNING id INTO doc;
  FOREACH kind IN ARRAY ARRAY['point_link', 'card_story', 'mirror_card', 'doc', 'public_point'] LOOP
    FOREACH tb IN ARRAY CASE kind WHEN 'point_link' THEN ARRAY['stories', 'story_points', 'clarify_drafts'] WHEN 'card_story' THEN ARRAY['stories', 'point_chat_stories', 'clarify_drafts']
                                  WHEN 'mirror_card' THEN ARRAY['stories', 'chat_messages', 'clarify_drafts'] WHEN 'doc' THEN ARRAY['stories', 'doc_stories', 'clarify_drafts']
                                  ELSE ARRAY['points', 'point_positions', 'point_chat_shares', 'story_points', 'clarify_drafts'] END LOOP
      IF kind = 'point_link' THEN
        d := pg_temp.story(pg_temp.point(u, 'public', 'P1632 f ' || tb), NULL, 'public', true);
      ELSIF kind = 'card_story' THEN
        sd := pg_temp.press('P1632 card ' || tb, false);
        PERFORM pg_temp.pub_point(sd, 'private');
        d := pg_temp.story((pg_temp.d(sd)).point_id, NULL, 'private', true);
        UPDATE public.clarify_drafts SET basis_draft_id = sd WHERE id = d; -- only the card of the story's own point draft
      ELSIF kind = 'mirror_card' THEN
        d := pg_temp.story(NULL, NULL, 'public');
      ELSIF kind = 'doc' THEN
        d := pg_temp.story(NULL, doc, 'public', true);
      ELSE
        d := pg_temp.press('P1632 pub ' || tb, true);
        INSERT INTO public.point_positions (point_id, user_id, "position") VALUES ((pg_temp.d(d)).point_id, u, 'agree');
        INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (u, 'pair', '{}', '{}', 'public') RETURNING id INTO p;
        UPDATE public.clarify_drafts SET link_story_id = p, visibility = 'public', visibility_locked = true WHERE id = d;
      END IF;
      EXECUTE snap INTO before;
      EXECUTE format('CREATE TRIGGER zz_boom BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION pg_temp.boom()', tb);
      e := pg_temp.err(u, CASE WHEN kind = 'public_point' THEN format('public.clarify_publish(%L, gen_random_uuid(), %L, true)', d, 'public')
                               ELSE format('public.clarify_story_publish(%L, gen_random_uuid(), %L, true)', d, (pg_temp.d(d)).visibility) END);
      EXECUTE format('DROP TRIGGER zz_boom ON public.%I', tb);
      PERFORM pg_temp.chk('the step really failed ' || kind || ' ' || tb, e LIKE '%BOOM ' || tb || '%', e);
      DECLARE after text; BEGIN EXECUTE snap INTO after; PERFORM pg_temp.chk('nothing left ' || kind || ' ' || tb, before = after, before || ' / ' || after); END;
      -- control: without the trigger the same call publishes (so the failure above was the trigger's)
      e := pg_temp.rpc(u, CASE WHEN kind = 'public_point' THEN format('public.clarify_publish(%L, gen_random_uuid(), %L, true)', d, 'public')
                               ELSE format('public.clarify_story_publish(%L, gen_random_uuid(), %L, true)', d, (pg_temp.d(d)).visibility) END)::text;
      PERFORM pg_temp.chk('then publishes ' || kind || ' ' || tb, e::jsonb ->> 'status' = 'published', e);
      UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id = u AND state IN ('queued', 'running');
    END LOOP;
  END LOOP;
END $t$;
