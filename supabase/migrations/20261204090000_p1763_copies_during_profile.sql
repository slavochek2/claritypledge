-- client-safe: replaces internal functions, adds one internal trigger; no table, grant or client-visible change.
-- diffed against: 20261204070000_p1763_copies_follow.sql
-- P1763 review round 3: (1) a letter sealed or a message forwarded while only the author's PROFILE is removed now
-- gets its name back on Undo; (2) Undo on a forward of a removed forward restores the quoted words, not the
-- forwarder's note.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public._report_new_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_had text := COALESCE(current_setting('p1763.removing', true), 'off');
BEGIN
  IF TG_TABLE_NAME = 'letter_story_snapshots' THEN
    -- The removal holds these rows until it is saved, so this waits for it.
    PERFORM 1 FROM public.stories s WHERE s.id = NEW.story_id FOR KEY SHARE;
    IF jsonb_typeof(NEW.point_config->'points') = 'array' THEN
      PERFORM 1 FROM public.points p WHERE p.id::text IN (SELECT e->>'id' FROM jsonb_array_elements(NEW.point_config->'points') e WHERE jsonb_typeof(e) = 'object') FOR KEY SHARE;
    END IF;
    IF EXISTS (SELECT 1 FROM public.report_removals r WHERE (r.kind = 'story' AND r.item_id = NEW.story_id) OR (r.kind = 'letter' AND r.item_id = NEW.letter_id)
         OR (r.kind = 'profile' AND r.item_id::text = NEW.point_config->>'storyAuthorId')
         OR (r.kind = 'point' AND NEW.point_config->'points' @> jsonb_build_array(jsonb_build_object('id', r.item_id::text)))) THEN
      PERFORM set_config('p1763.removing', 'on', true);
      PERFORM public._report_redraw_letter(NEW.letter_id, NEW.story_id);
      PERFORM set_config('p1763.removing', v_had, true);
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public._report_heal_forward_base(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; m public.chat_messages;
BEGIN
  SELECT c.base INTO b FROM public.report_removed_forwards c WHERE c.message_id = p_id;
  SELECT * INTO m FROM public.chat_messages x WHERE x.id = p_id;
  IF b IS NULL OR m.id IS NULL THEN RETURN; END IF;
  -- The forwarded words: from the removed message itself, or from the message in between, which kept its own base.
  IF b->>'body' = c_gone THEN
    -- A forward of a forward quotes the source's own quote, never the note its forwarder wrote.
    b := b || COALESCE((SELECT jsonb_build_object('body', COALESCE(f.base, s.forward_snapshot)->>'body') FROM public.chat_messages s
                         LEFT JOIN public.report_removed_forwards f ON f.message_id = s.id
                         WHERE s.id = m.forwarded_from_message_id AND s.forward_snapshot IS NOT NULL
                           AND COALESCE(f.base, s.forward_snapshot)->>'body' IS DISTINCT FROM c_gone),
                       (SELECT jsonb_build_object('body', r.original->'row'->>'body') FROM public.report_removals r
                         WHERE r.kind = 'chat_message' AND r.item_id = m.forwarded_from_message_id
                           AND NOT EXISTS (SELECT 1 FROM public.chat_messages s WHERE s.id = m.forwarded_from_message_id AND s.forward_snapshot IS NOT NULL)),
                       (SELECT jsonb_build_object('body', f.base->>'body') FROM public.report_removed_forwards f
                         WHERE f.message_id = m.forwarded_from_message_id AND f.base->>'body' IS DISTINCT FROM c_gone),
                       -- On Undo the kept original is already put back in the message, and its row is gone.
                       (SELECT jsonb_build_object('body', s.body) FROM public.chat_messages s
                         WHERE s.id = m.forwarded_from_message_id AND s.deleted_at IS NULL AND s.body IS DISTINCT FROM c_gone), '{}');
  END IF;
  IF b->>'author_name' = c_gone THEN
    b := b || COALESCE((SELECT jsonb_build_object('author_name', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND r.item_id = m.forward_author_id), '{}');
  END IF;
  IF jsonb_typeof(b->'thread') = 'array' AND jsonb_array_length(b->'thread') > 0 THEN
    SELECT jsonb_set(b, '{thread}', jsonb_agg(q.e ORDER BY q.n)) INTO b FROM (
      SELECT e.ordinality AS n, e.value
             || CASE WHEN e.value->>'body' = c_gone THEN COALESCE((SELECT jsonb_build_object('body', r.original->'row'->>'body')
                       FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.original->>'ref' = e.value->>'author_ref'
                        AND r.original->>'at' = public._report_at(e.value->>'created_at') LIMIT 1), '{}') ELSE '{}' END
             || CASE WHEN e.value->>'author_name' = c_gone THEN COALESCE((SELECT jsonb_build_object('author_name', r.original->'row'->>'name')
                       FROM public.report_removals r WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = e.value->>'author_ref' LIMIT 1), '{}') ELSE '{}' END AS e
        FROM jsonb_array_elements(b->'thread') WITH ORDINALITY e) q;
  END IF;
  UPDATE public.report_removed_forwards c SET base = b WHERE c.message_id = p_id;
END $$;

-- A message forwarded while something in it is removed gets its kept base now, while the private store still
-- holds the original, so Undo can give the words and names back.
CREATE OR REPLACE FUNCTION public._report_new_forward() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_had text := COALESCE(current_setting('p1763.removing', true), 'off');
BEGIN
  IF EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind IN ('chat_message', 'profile')) THEN
    PERFORM set_config('p1763.removing', 'on', true);
    PERFORM public._report_redraw_forward(NEW.id);
    PERFORM set_config('p1763.removing', v_had, true);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public._report_new_forward() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS report_new_forward ON public.chat_messages;
CREATE TRIGGER report_new_forward AFTER INSERT ON public.chat_messages FOR EACH ROW
  WHEN (NEW.forward_snapshot IS NOT NULL) EXECUTE FUNCTION public._report_new_forward();
