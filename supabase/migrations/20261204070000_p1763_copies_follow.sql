-- client-safe: replaces internal functions and adds two; no table, grant or client-visible change.
-- diffed against: 20261204052000_p1763_thread_match.sql
-- P1763: (1) a letter sealed or a message forwarded while something in it was removed now gets its words back on
-- Undo; before, its saved base already held the notice. (2) Removing a profile also hides its name in sent letters,
-- forwards and quoted threads, and a deleted account's name stays hidden there.
SET LOCAL lock_timeout = '2s';

-- A copy made while something in it was removed holds the notice. Its base, which Undo writes back, gets the
-- original from the private store instead.
CREATE FUNCTION public._report_heal_letter_base(p_letter uuid, p_story uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; o jsonb; vid text;
BEGIN
  SELECT c.base INTO b FROM public.report_removed_letter_copies c WHERE c.letter_id = p_letter AND c.story_id = p_story;
  IF b IS NULL THEN RETURN; END IF;
  SELECT x.version_id::text INTO vid FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story;
  SELECT r.original INTO o FROM public.report_removals r WHERE r.kind = 'story' AND r.item_id = p_story;
  IF o IS NOT NULL AND b->>'storyText' = c_gone THEN
    b := b || jsonb_build_object('storyText', COALESCE(o->'versions'->>vid, o->'row'->>'content', ''),
                                 'imageUrl', COALESCE(o->'row'->>'image_url', ''), 'videoUrl', COALESCE(o->'row'->>'video_url', ''))
           || COALESCE(jsonb_build_object('videoQuotes', o->'row'->'video_quotes'), '{}');
  END IF;
  IF jsonb_typeof(b->'points') = 'array' AND jsonb_array_length(b->'points') > 0 THEN
    SELECT jsonb_set(b, '{points}', jsonb_agg(CASE WHEN e.value->>'text' = c_gone AND r.original IS NOT NULL
                                              THEN e.value || jsonb_build_object('text', r.original->'row'->>'statement') ELSE e.value END ORDER BY e.ordinality))
      INTO b FROM jsonb_array_elements(b->'points') WITH ORDINALITY e
      LEFT JOIN public.report_removals r ON r.kind = 'point' AND r.item_id::text = e.value->>'id';
  END IF;
  IF b->>'storyAuthorName' = c_gone THEN
    b := b || COALESCE((SELECT jsonb_build_object('storyAuthorName', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND r.item_id::text = b->>'storyAuthorId'), '{}');
  END IF;
  UPDATE public.report_removed_letter_copies c SET base = b WHERE c.letter_id = p_letter AND c.story_id = p_story;
END $$;

CREATE FUNCTION public._report_heal_forward_base(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; m public.chat_messages;
BEGIN
  SELECT c.base INTO b FROM public.report_removed_forwards c WHERE c.message_id = p_id;
  SELECT * INTO m FROM public.chat_messages x WHERE x.id = p_id;
  IF b IS NULL OR m.id IS NULL THEN RETURN; END IF;
  -- The forwarded words: from the removed message itself, or from the message in between, which kept its own base.
  IF b->>'body' = c_gone THEN
    b := b || COALESCE((SELECT jsonb_build_object('body', r.original->'row'->>'body') FROM public.report_removals r
                         WHERE r.kind = 'chat_message' AND r.item_id = m.forwarded_from_message_id),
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
REVOKE ALL ON FUNCTION public._report_heal_letter_base(uuid, uuid), public._report_heal_forward_base(uuid) FROM PUBLIC, anon, authenticated;

-- Redraws one sent letter's copy of one story. p_base is saved first if this is the copy's first removal.
CREATE OR REPLACE FUNCTION public._report_redraw_letter(p_letter uuid, p_story uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; v jsonb; v_letter boolean; v_story boolean; v_any boolean; v_new int;
BEGIN
  PERFORM 1 FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story FOR UPDATE;
  INSERT INTO public.report_removed_letter_copies (letter_id, story_id, base)
    SELECT x.letter_id, x.story_id, x.point_config FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  -- A copy made while something in it was removed holds the notice; its base gets the original back.
  IF v_new > 0 THEN PERFORM public._report_heal_letter_base(p_letter, p_story); END IF;
  SELECT c.base INTO b FROM public.report_removed_letter_copies c WHERE c.letter_id = p_letter AND c.story_id = p_story;
  IF NOT FOUND THEN RETURN; END IF;
  v_letter := EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'letter' AND r.item_id = p_letter);
  v_story  := v_letter OR EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'story' AND r.item_id = p_story);
  v := b; v_any := v_story;
  IF v_story THEN
    v := (v - 'imageUrl' - 'videoUrl' - 'videoQuotes' - 'storyTitle') || jsonb_build_object('storyText', c_gone);
  END IF;
  IF jsonb_typeof(b->'points') = 'array' THEN
    SELECT v || jsonb_build_object('points', COALESCE(jsonb_agg(CASE WHEN q.gone THEN q.e || jsonb_build_object('text', c_gone) ELSE q.e END ORDER BY q.n), '[]')),
           v_any OR COALESCE(bool_or(q.gone), false) INTO v, v_any
      FROM (SELECT e.value AS e, e.ordinality AS n, jsonb_typeof(e.value) = 'object' AND (v_letter OR EXISTS (
              SELECT 1 FROM public.report_removals r WHERE r.kind = 'point' AND r.item_id::text = e.value->>'id')) AS gone
              FROM jsonb_array_elements(b->'points') WITH ORDINALITY e) q;
  END IF;
  -- The author's name, when their profile is removed.
  IF EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'profile' AND r.item_id::text = b->>'storyAuthorId') THEN
    v := v || jsonb_build_object('storyAuthorName', c_gone); v_any := true;
  END IF;
  -- Sealing trims these two lists after the first copy was taken; a removal never changes them, so the live ones stand.
  SELECT v || COALESCE(jsonb_object_agg(k.k, x.point_config->k.k), '{}') INTO v
    FROM public.letter_story_snapshots x, unnest(ARRAY['order', 'hidden']) k(k)
   WHERE x.letter_id = p_letter AND x.story_id = p_story AND x.point_config ? k.k;
  UPDATE public.letter_story_snapshots x SET point_config = v WHERE x.letter_id = p_letter AND x.story_id = p_story AND x.point_config IS DISTINCT FROM v;
  IF NOT v_any THEN
    DELETE FROM public.report_removed_letter_copies c WHERE c.letter_id = p_letter AND c.story_id = p_story;
  END IF;
END $$;


CREATE OR REPLACE FUNCTION public._report_redraw_forward(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; v jsonb; v_whole boolean; v_any boolean; v_new int; v_name boolean;
BEGIN
  -- Held first, so words being erased from this copy right now are gone before the base is read.
  PERFORM 1 FROM public.chat_messages m WHERE m.id = p_id FOR UPDATE;
  INSERT INTO public.report_removed_forwards (message_id, base)
    SELECT m.id, m.forward_snapshot FROM public.chat_messages m WHERE m.id = p_id AND m.deleted_at IS NULL AND m.forward_snapshot IS NOT NULL
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF v_new > 0 THEN PERFORM public._report_heal_forward_base(p_id); END IF;
  SELECT c.base INTO b FROM public.report_removed_forwards c WHERE c.message_id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  -- Removed itself, or a copy (of a copy) of a removed message.
  WITH RECURSIVE up AS (
    SELECT m.id, m.forwarded_from_message_id AS src FROM public.chat_messages m WHERE m.id = p_id
    UNION SELECT m.id, m.forwarded_from_message_id FROM public.chat_messages m JOIN up ON m.id = up.src)
  SELECT EXISTS (SELECT 1 FROM up JOIN public.report_removals r ON r.kind = 'chat_message' AND r.item_id = up.id) INTO v_whole;
  v := b; v_any := v_whole;
  IF v_whole THEN v := v || jsonb_build_object('body', c_gone); END IF;
  IF jsonb_typeof(b->'thread') = 'array' THEN
    SELECT v || jsonb_build_object('thread', COALESCE(jsonb_agg(CASE WHEN q.gone THEN q.e || jsonb_build_object('body', c_gone) ELSE q.e END ORDER BY q.n), '[]')),
           v_any OR COALESCE(bool_or(q.gone), false) INTO v, v_any
      FROM (SELECT e.value AS e, e.ordinality AS n, jsonb_typeof(e.value) = 'object' AND (v_whole OR EXISTS (
              SELECT 1 FROM public.report_removals r WHERE r.kind = 'chat_message'
                 AND public._report_entry_is(b->'thread', e.value, r.original->'row'->>'body', r.original->>'at', r.original->>'ref'))) AS gone
              FROM jsonb_array_elements(b->'thread') WITH ORDINALITY e) q;
  END IF;
  -- Names: the person forwarded, and each person in the quoted thread, when their profile is removed.
  SELECT EXISTS (SELECT 1 FROM public.chat_messages m JOIN public.report_removals r ON r.kind = 'profile' AND r.item_id = m.forward_author_id
                  WHERE m.id = p_id) INTO v_name;
  IF v_name AND v ? 'author_name' THEN v := v || jsonb_build_object('author_name', c_gone); v_any := true; END IF;
  IF jsonb_typeof(v->'thread') = 'array' AND jsonb_array_length(v->'thread') > 0 THEN
    SELECT jsonb_set(v, '{thread}', jsonb_agg(CASE WHEN q.hit THEN q.e || jsonb_build_object('author_name', c_gone) ELSE q.e END ORDER BY q.n)),
           v_any OR bool_or(q.hit) INTO v, v_any
      FROM (SELECT e.value AS e, e.ordinality AS n, jsonb_typeof(e.value) = 'object' AND EXISTS (
              SELECT 1 FROM public.report_removals r WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = e.value->>'author_ref') AS hit
              FROM jsonb_array_elements(v->'thread') WITH ORDINALITY e) q;
  END IF;
  UPDATE public.chat_messages m SET forward_snapshot = v WHERE m.id = p_id AND m.deleted_at IS NULL AND m.forward_snapshot IS DISTINCT FROM v;
  IF NOT v_any THEN DELETE FROM public.report_removed_forwards c WHERE c.message_id = p_id; END IF;
END $$;

-- Every copy a removed item has. Called after the removal row is added or taken away.
CREATE OR REPLACE FUNCTION public._report_redraw(p_kind text, p_id uuid, p_body text, p_at text, p_ref text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_kind IN ('story', 'letter') THEN
    PERFORM public._report_redraw_letter(x.letter_id, x.story_id) FROM public.letter_story_snapshots x
     WHERE CASE p_kind WHEN 'story' THEN x.story_id ELSE x.letter_id END = p_id;
  ELSIF p_kind = 'point' THEN
    PERFORM public._report_redraw_letter(x.letter_id, x.story_id) FROM public.letter_story_snapshots x
     WHERE jsonb_typeof(x.point_config->'points') = 'array' AND x.point_config->'points' @> jsonb_build_array(jsonb_build_object('id', p_id::text));
  ELSIF p_kind = 'chat_message' THEN
    PERFORM public._report_redraw_forward(c.id) FROM (
      SELECT p_id AS id UNION SELECT f.id FROM public._report_forwards_of(p_id) f
      UNION SELECT m.id FROM public.chat_messages m LEFT JOIN public.report_removed_forwards b ON b.message_id = m.id
       WHERE p_at IS NOT NULL AND m.deleted_at IS NULL AND jsonb_typeof(m.forward_snapshot->'thread') = 'array'
         AND (COALESCE(b.base, m.forward_snapshot)->'thread' @> jsonb_build_array(jsonb_build_object('body', p_body))
              OR COALESCE(b.base, m.forward_snapshot)->'thread' @> jsonb_build_array(jsonb_build_object('author_ref', p_ref)))
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(b.base, m.forward_snapshot)->'thread') e
                      WHERE public._report_at(e->>'created_at') = p_at)) c;
  ELSIF p_kind = 'profile' THEN
    PERFORM public._report_redraw_letter(x.letter_id, x.story_id) FROM public.letter_story_snapshots x
     WHERE x.point_config->>'storyAuthorId' = p_id::text;
    PERFORM public._report_redraw_forward(m.id) FROM public.chat_messages m
     WHERE m.deleted_at IS NULL AND m.forward_snapshot IS NOT NULL
       AND (m.forward_author_id = p_id
            OR (jsonb_typeof(m.forward_snapshot->'thread') = 'array'
                AND m.forward_snapshot->'thread' @> jsonb_build_array(jsonb_build_object('author_ref', public._chat_author_ref(p_id)))));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._report_removal_gone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('p1763.removing', true) IS NOT DISTINCT FROM 'on' THEN RETURN NULL; END IF;
  IF OLD.kind IN ('story', 'letter') THEN
    UPDATE public.report_removed_letter_copies c SET base = (c.base - 'imageUrl' - 'videoUrl' - 'videoQuotes' - 'storyTitle') || jsonb_build_object('storyText', 'Removed by Clarity Pledge')
     WHERE CASE OLD.kind WHEN 'story' THEN c.story_id ELSE c.letter_id END = OLD.item_id;
  END IF;
  IF OLD.kind IN ('point', 'letter') THEN
    UPDATE public.report_removed_letter_copies c SET base = jsonb_set(c.base, '{points}', (
        SELECT jsonb_agg(CASE WHEN OLD.kind = 'letter' OR e.value->>'id' = OLD.item_id::text THEN e.value || jsonb_build_object('text', 'Removed by Clarity Pledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(c.base->'points') WITH ORDINALITY e))
     WHERE jsonb_typeof(c.base->'points') = 'array' AND jsonb_array_length(c.base->'points') > 0
       AND CASE OLD.kind WHEN 'letter' THEN c.letter_id = OLD.item_id ELSE c.base->'points' @> jsonb_build_array(jsonb_build_object('id', OLD.item_id::text)) END;
  ELSIF OLD.kind = 'profile' THEN
    UPDATE public.report_removed_letter_copies c SET base = c.base || jsonb_build_object('storyAuthorName', 'Removed by Clarity Pledge')
     WHERE c.base->>'storyAuthorId' = OLD.item_id::text;
    UPDATE public.report_removed_forwards b SET base = b.base || jsonb_build_object('author_name', 'Removed by Clarity Pledge')
     WHERE b.base ? 'author_name' AND b.message_id IN (SELECT m.id FROM public.chat_messages m WHERE m.forward_author_id = OLD.item_id);
    UPDATE public.report_removed_forwards b SET base = jsonb_set(b.base, '{thread}', (
        SELECT jsonb_agg(CASE WHEN e.value->>'author_ref' = public._chat_author_ref(OLD.item_id)
                              THEN e.value || jsonb_build_object('author_name', 'Removed by Clarity Pledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e))
     WHERE jsonb_typeof(b.base->'thread') = 'array' AND jsonb_array_length(b.base->'thread') > 0;
  ELSIF OLD.kind = 'chat_message' THEN
    -- The copies first, as account deletion does: it takes the message before its kept original.
    PERFORM 1 FROM public.chat_messages m WHERE m.id IN (SELECT f.message_id FROM public.report_removed_forwards f) ORDER BY m.id FOR UPDATE;
    UPDATE public.report_removed_forwards b SET base = b.base || jsonb_build_object('body', 'Removed by Clarity Pledge')
           -- A copy of a removed message had its whole quoted thread hidden: that stays hidden too.
           || CASE WHEN jsonb_typeof(b.base->'thread') = 'array' THEN jsonb_build_object('thread', (
                SELECT COALESCE(jsonb_agg(e.value || jsonb_build_object('body', 'Removed by Clarity Pledge') ORDER BY e.ordinality), '[]')
                  FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e)) ELSE '{}' END
     WHERE b.message_id = OLD.item_id OR b.message_id IN (SELECT f.id FROM public._report_forwards_of(OLD.item_id) f);
    UPDATE public.report_removed_forwards b SET base = jsonb_set(b.base, '{thread}', (
        SELECT jsonb_agg(CASE WHEN public._report_entry_is(b.base->'thread', e.value, OLD.original->'row'->>'body', OLD.original->>'at', OLD.original->>'ref')
                              THEN e.value || jsonb_build_object('body', 'Removed by Clarity Pledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e))
     WHERE jsonb_typeof(b.base->'thread') = 'array' AND jsonb_array_length(b.base->'thread') > 0;
  END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  PERFORM public._report_redraw(OLD.kind, OLD.item_id, OLD.original->'row'->>'body', OLD.original->>'at', OLD.original->>'ref');
  PERFORM set_config('p1763.removing', 'off', true);
  RETURN NULL;
END $$;
