-- client-safe: replaces two internal functions and adds one; no table, grant or client-visible change.
-- diffed against: 20261204015720_p1763_report_restrict.sql
-- P1763: a quoted reply in a forwarded thread counts as the removed message only when it has the same author
-- and the same second, and either the same words or no other reply by that author in that second. Before, the
-- same author and second were enough, so another quick reply by the same person was hidden too.
SET LOCAL lock_timeout = '2s';

CREATE FUNCTION public._report_entry_is(p_thread jsonb, p_entry jsonb, p_body text, p_at text, p_ref text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_typeof(p_entry) = 'object'
     AND p_entry->>'author_ref' = p_ref
     AND public._report_at(p_entry->>'created_at') = p_at
     AND (p_entry->>'body' = p_body
          OR (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_thread) = 'array' THEN p_thread ELSE '[]' END) x
               WHERE x->>'author_ref' = p_ref AND public._report_at(x->>'created_at') = p_at) = 1)
$$;
REVOKE ALL ON FUNCTION public._report_entry_is(jsonb, jsonb, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._report_redraw_forward(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; v jsonb; v_whole boolean; v_any boolean;
BEGIN
  -- Held first, so words being erased from this copy right now are gone before the base is read.
  PERFORM 1 FROM public.chat_messages m WHERE m.id = p_id FOR UPDATE;
  INSERT INTO public.report_removed_forwards (message_id, base)
    SELECT m.id, m.forward_snapshot FROM public.chat_messages m WHERE m.id = p_id AND m.deleted_at IS NULL AND m.forward_snapshot IS NOT NULL
    ON CONFLICT DO NOTHING;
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
  UPDATE public.chat_messages m SET forward_snapshot = v WHERE m.id = p_id AND m.deleted_at IS NULL AND m.forward_snapshot IS DISTINCT FROM v;
  IF NOT v_any THEN DELETE FROM public.report_removed_forwards c WHERE c.message_id = p_id; END IF;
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
