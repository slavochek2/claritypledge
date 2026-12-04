-- Numbered 20261204090100, not by the clock: it replaces functions that 20261204090000 also defines, so it must run after it on a fresh install.
-- client-safe: replaces internal functions only; no table, grant or client-visible change.
-- diffed against: 20261204090000_p1763_copies_during_profile.sql
-- P1763 review round 4: (1) a DM Clarify copy titled with a removed person's name hides it, and gets it
-- back on Undo; (2) a letter sealed while an Undo was running, which read the notice, gets the words back.
SET LOCAL lock_timeout = '2s';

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
  IF b->>'conversation_title' = c_gone AND b ? 'conversation_title_ref' THEN
    b := b || COALESCE((SELECT jsonb_build_object('conversation_title', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = b->>'conversation_title_ref' LIMIT 1), '{}');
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
  -- A Clarify copy of a DM is titled with the other person's name; it follows their profile too.
  IF v ? 'conversation_title_ref' AND EXISTS (SELECT 1 FROM public.report_removals r
       WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = v->>'conversation_title_ref') THEN
    v := v || jsonb_build_object('conversation_title', c_gone); v_any := true;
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
            OR m.forward_snapshot->>'conversation_title_ref' = public._chat_author_ref(p_id)
            OR (jsonb_typeof(m.forward_snapshot->'thread') = 'array'
                AND m.forward_snapshot->'thread' @> jsonb_build_array(jsonb_build_object('author_ref', public._chat_author_ref(p_id)))));
  END IF;
END $$;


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
    ELSE
      -- Nothing is removed any more: a seal that read the notice while an Undo was running gets the words back.
      UPDATE public.letter_story_snapshots x SET point_config = x.point_config
             || CASE WHEN x.point_config->>'storyText' = 'Removed by Clarity Pledge'
                     THEN jsonb_build_object('storyText', COALESCE((SELECT v.content FROM public.story_versions v WHERE v.id = x.version_id), '')) ELSE '{}' END
             || CASE WHEN jsonb_typeof(x.point_config->'points') = 'array' THEN jsonb_build_object('points', (
                  SELECT COALESCE(jsonb_agg(CASE WHEN e.value->>'text' = 'Removed by Clarity Pledge' AND p.id IS NOT NULL
                                                 THEN e.value || jsonb_build_object('text', p.statement) ELSE e.value END ORDER BY e.ordinality), '[]')
                    FROM jsonb_array_elements(x.point_config->'points') WITH ORDINALITY e
                    LEFT JOIN public.points p ON p.id::text = e.value->>'id')) ELSE '{}' END
       WHERE x.letter_id = NEW.letter_id AND x.story_id = NEW.story_id
         AND (x.point_config->>'storyText' = 'Removed by Clarity Pledge'
              OR x.point_config->'points' @> '[{"text": "Removed by Clarity Pledge"}]');
    END IF;
  END IF;
  RETURN NULL;
END $$;

