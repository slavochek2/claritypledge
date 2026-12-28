-- P1944: the brand is one word, ClarityPledge, in the texts the database writes: the notice that replaces removed content,
-- the error text of the guards, and the admin's label in chat search. Nothing else in these 13 functions changes.
--
-- Three of them (_report_heal_forward_base, _report_heal_letter_base, _report_new_copy) COMPARE saved text with the notice,
-- to put the original words back when a removal is undone. Rows removed before this migration keep the old notice, so these
-- three recognise both spellings. Never drop the old one from their list while such a row can exist.
--
-- Bodies start from pg_get_functiondef on TEST and prod, which were identical on 2026-12-27.
-- diffed against: 20261204015718_p1763_report_remove.sql, 20261204070000_p1763_copies_follow.sql,
--   20261204090100_p1763_titles_and_seal_race.sql, 20261201091603_p1751_chat_search_and_handle_dm.sql
-- client-safe: signatures, grants and tables stay; no client compares these texts.

CREATE OR REPLACE FUNCTION public._report_heal_forward_base(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c_gone constant text[] := ARRAY['Removed by ClarityPledge', 'Removed by Clarity Pledge']; b jsonb; m public.chat_messages;
BEGIN
  SELECT c.base INTO b FROM public.report_removed_forwards c WHERE c.message_id = p_id;
  SELECT * INTO m FROM public.chat_messages x WHERE x.id = p_id;
  IF b IS NULL OR m.id IS NULL THEN RETURN; END IF;
  -- The forwarded words: from the removed message itself, or from the message in between, which kept its own base.
  IF b->>'body' = ANY (c_gone) THEN
    -- A forward of a forward quotes the source's own quote, never the note its forwarder wrote.
    b := b || COALESCE((SELECT jsonb_build_object('body', COALESCE(f.base, s.forward_snapshot)->>'body') FROM public.chat_messages s
                         LEFT JOIN public.report_removed_forwards f ON f.message_id = s.id
                         WHERE s.id = m.forwarded_from_message_id AND s.forward_snapshot IS NOT NULL
                           AND (COALESCE(f.base, s.forward_snapshot)->>'body' = ANY (c_gone)) IS NOT TRUE),
                       (SELECT jsonb_build_object('body', r.original->'row'->>'body') FROM public.report_removals r
                         WHERE r.kind = 'chat_message' AND r.item_id = m.forwarded_from_message_id
                           AND NOT EXISTS (SELECT 1 FROM public.chat_messages s WHERE s.id = m.forwarded_from_message_id AND s.forward_snapshot IS NOT NULL)),
                       (SELECT jsonb_build_object('body', f.base->>'body') FROM public.report_removed_forwards f
                         WHERE f.message_id = m.forwarded_from_message_id AND (f.base->>'body' = ANY (c_gone)) IS NOT TRUE),
                       -- On Undo the kept original is already put back in the message, and its row is gone.
                       (SELECT jsonb_build_object('body', s.body) FROM public.chat_messages s
                         WHERE s.id = m.forwarded_from_message_id AND s.deleted_at IS NULL AND (s.body = ANY (c_gone)) IS NOT TRUE), '{}');
  END IF;
  IF b->>'author_name' = ANY (c_gone) THEN
    b := b || COALESCE((SELECT jsonb_build_object('author_name', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND r.item_id = m.forward_author_id), '{}');
  END IF;
  IF b->>'conversation_title' = ANY (c_gone) AND b ? 'conversation_title_ref' THEN
    b := b || COALESCE((SELECT jsonb_build_object('conversation_title', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = b->>'conversation_title_ref' LIMIT 1), '{}');
  END IF;
  IF jsonb_typeof(b->'thread') = 'array' AND jsonb_array_length(b->'thread') > 0 THEN
    SELECT jsonb_set(b, '{thread}', jsonb_agg(q.e ORDER BY q.n)) INTO b FROM (
      SELECT e.ordinality AS n, e.value
             || CASE WHEN e.value->>'body' = ANY (c_gone) THEN COALESCE((SELECT jsonb_build_object('body', r.original->'row'->>'body')
                       FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.original->>'ref' = e.value->>'author_ref'
                        AND r.original->>'at' = public._report_at(e.value->>'created_at') LIMIT 1), '{}') ELSE '{}' END
             || CASE WHEN e.value->>'author_name' = ANY (c_gone) THEN COALESCE((SELECT jsonb_build_object('author_name', r.original->'row'->>'name')
                       FROM public.report_removals r WHERE r.kind = 'profile' AND public._chat_author_ref(r.item_id) = e.value->>'author_ref' LIMIT 1), '{}') ELSE '{}' END AS e
        FROM jsonb_array_elements(b->'thread') WITH ORDINALITY e) q;
  END IF;
  UPDATE public.report_removed_forwards c SET base = b WHERE c.message_id = p_id;
END $function$;

CREATE OR REPLACE FUNCTION public._report_heal_letter_base(p_letter uuid, p_story uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c_gone constant text[] := ARRAY['Removed by ClarityPledge', 'Removed by Clarity Pledge']; b jsonb; o jsonb; vid text;
BEGIN
  SELECT c.base INTO b FROM public.report_removed_letter_copies c WHERE c.letter_id = p_letter AND c.story_id = p_story;
  IF b IS NULL THEN RETURN; END IF;
  SELECT x.version_id::text INTO vid FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story;
  SELECT r.original INTO o FROM public.report_removals r WHERE r.kind = 'story' AND r.item_id = p_story;
  IF o IS NOT NULL AND b->>'storyText' = ANY (c_gone) THEN
    b := b || jsonb_build_object('storyText', COALESCE(o->'versions'->>vid, o->'row'->>'content', ''),
                                 'imageUrl', COALESCE(o->'row'->>'image_url', ''), 'videoUrl', COALESCE(o->'row'->>'video_url', ''))
           || COALESCE(jsonb_build_object('videoQuotes', o->'row'->'video_quotes'), '{}');
  END IF;
  IF jsonb_typeof(b->'points') = 'array' AND jsonb_array_length(b->'points') > 0 THEN
    SELECT jsonb_set(b, '{points}', jsonb_agg(CASE WHEN e.value->>'text' = ANY (c_gone) AND r.original IS NOT NULL
                                              THEN e.value || jsonb_build_object('text', r.original->'row'->>'statement') ELSE e.value END ORDER BY e.ordinality))
      INTO b FROM jsonb_array_elements(b->'points') WITH ORDINALITY e
      LEFT JOIN public.report_removals r ON r.kind = 'point' AND r.item_id::text = e.value->>'id';
  END IF;
  IF b->>'storyAuthorName' = ANY (c_gone) THEN
    b := b || COALESCE((SELECT jsonb_build_object('storyAuthorName', r.original->'row'->>'name') FROM public.report_removals r
                         WHERE r.kind = 'profile' AND r.item_id::text = b->>'storyAuthorId'), '{}');
  END IF;
  UPDATE public.report_removed_letter_copies c SET base = b WHERE c.letter_id = p_letter AND c.story_id = p_story;
END $function$;

CREATE OR REPLACE FUNCTION public._report_new_copy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c_gone constant text[] := ARRAY['Removed by ClarityPledge', 'Removed by Clarity Pledge']; v_had text := COALESCE(current_setting('p1763.removing', true), 'off');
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
             || CASE WHEN x.point_config->>'storyText' = ANY (c_gone)
                     THEN jsonb_build_object('storyText', COALESCE((SELECT v.content FROM public.story_versions v WHERE v.id = x.version_id), '')) ELSE '{}' END
             || CASE WHEN jsonb_typeof(x.point_config->'points') = 'array' THEN jsonb_build_object('points', (
                  SELECT COALESCE(jsonb_agg(CASE WHEN e.value->>'text' = ANY (c_gone) AND p.id IS NOT NULL
                                                 THEN e.value || jsonb_build_object('text', p.statement) ELSE e.value END ORDER BY e.ordinality), '[]')
                    FROM jsonb_array_elements(x.point_config->'points') WITH ORDINALITY e
                    LEFT JOIN public.points p ON p.id::text = e.value->>'id')) ELSE '{}' END
       WHERE x.letter_id = NEW.letter_id AND x.story_id = NEW.story_id
         AND (x.point_config->>'storyText' = ANY (c_gone)
              OR x.point_config->'points' @> '[{"text": "Removed by ClarityPledge"}]'
              OR x.point_config->'points' @> '[{"text": "Removed by Clarity Pledge"}]');
    END IF;
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public._report_redraw_forward(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c_gone constant text := 'Removed by ClarityPledge'; b jsonb; v jsonb; v_whole boolean; v_any boolean; v_new int; v_name boolean;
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
END $function$;

CREATE OR REPLACE FUNCTION public._report_redraw_letter(p_letter uuid, p_story uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c_gone constant text := 'Removed by ClarityPledge'; b jsonb; v jsonb; v_letter boolean; v_story boolean; v_any boolean; v_new int;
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
END $function$;

CREATE OR REPLACE FUNCTION public._report_removal_gone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('p1763.removing', true) IS NOT DISTINCT FROM 'on' THEN RETURN NULL; END IF;
  IF OLD.kind IN ('story', 'letter') THEN
    UPDATE public.report_removed_letter_copies c SET base = (c.base - 'imageUrl' - 'videoUrl' - 'videoQuotes' - 'storyTitle') || jsonb_build_object('storyText', 'Removed by ClarityPledge')
     WHERE CASE OLD.kind WHEN 'story' THEN c.story_id ELSE c.letter_id END = OLD.item_id;
  END IF;
  IF OLD.kind IN ('point', 'letter') THEN
    UPDATE public.report_removed_letter_copies c SET base = jsonb_set(c.base, '{points}', (
        SELECT jsonb_agg(CASE WHEN OLD.kind = 'letter' OR e.value->>'id' = OLD.item_id::text THEN e.value || jsonb_build_object('text', 'Removed by ClarityPledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(c.base->'points') WITH ORDINALITY e))
     WHERE jsonb_typeof(c.base->'points') = 'array' AND jsonb_array_length(c.base->'points') > 0
       AND CASE OLD.kind WHEN 'letter' THEN c.letter_id = OLD.item_id ELSE c.base->'points' @> jsonb_build_array(jsonb_build_object('id', OLD.item_id::text)) END;
  ELSIF OLD.kind = 'profile' THEN
    UPDATE public.report_removed_letter_copies c SET base = c.base || jsonb_build_object('storyAuthorName', 'Removed by ClarityPledge')
     WHERE c.base->>'storyAuthorId' = OLD.item_id::text;
    UPDATE public.report_removed_forwards b SET base = b.base || jsonb_build_object('author_name', 'Removed by ClarityPledge')
     WHERE b.base ? 'author_name' AND b.message_id IN (SELECT m.id FROM public.chat_messages m WHERE m.forward_author_id = OLD.item_id);
    UPDATE public.report_removed_forwards b SET base = jsonb_set(b.base, '{thread}', (
        SELECT jsonb_agg(CASE WHEN e.value->>'author_ref' = public._chat_author_ref(OLD.item_id)
                              THEN e.value || jsonb_build_object('author_name', 'Removed by ClarityPledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e))
     WHERE jsonb_typeof(b.base->'thread') = 'array' AND jsonb_array_length(b.base->'thread') > 0;
  ELSIF OLD.kind = 'chat_message' THEN
    -- The copies first, as account deletion does: it takes the message before its kept original.
    PERFORM 1 FROM public.chat_messages m WHERE m.id IN (SELECT f.message_id FROM public.report_removed_forwards f) ORDER BY m.id FOR UPDATE;
    UPDATE public.report_removed_forwards b SET base = b.base || jsonb_build_object('body', 'Removed by ClarityPledge')
           -- A copy of a removed message had its whole quoted thread hidden: that stays hidden too.
           || CASE WHEN jsonb_typeof(b.base->'thread') = 'array' THEN jsonb_build_object('thread', (
                SELECT COALESCE(jsonb_agg(e.value || jsonb_build_object('body', 'Removed by ClarityPledge') ORDER BY e.ordinality), '[]')
                  FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e)) ELSE '{}' END
     WHERE b.message_id = OLD.item_id OR b.message_id IN (SELECT f.id FROM public._report_forwards_of(OLD.item_id) f);
    UPDATE public.report_removed_forwards b SET base = jsonb_set(b.base, '{thread}', (
        SELECT jsonb_agg(CASE WHEN public._report_entry_is(b.base->'thread', e.value, OLD.original->'row'->>'body', OLD.original->>'at', OLD.original->>'ref')
                              THEN e.value || jsonb_build_object('body', 'Removed by ClarityPledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e))
     WHERE jsonb_typeof(b.base->'thread') = 'array' AND jsonb_array_length(b.base->'thread') > 0;
  END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  PERFORM public._report_redraw(OLD.kind, OLD.item_id, OLD.original->'row'->>'body', OLD.original->>'at', OLD.original->>'ref');
  PERFORM set_config('p1763.removing', 'off', true);
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public._report_removed_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.report_removals r WHERE r.kind = TG_ARGV[0] AND r.item_id = OLD.id;
    RETURN OLD;
  END IF;
  IF current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = TG_ARGV[0] AND r.item_id = NEW.id) THEN
    RAISE EXCEPTION 'removed by ClarityPledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public._report_removed_message_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ctx text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = OLD.id;
    RETURN OLD;
  END IF;
  IF current_setting('p1763.removing', true) IS NOT DISTINCT FROM 'on' THEN RETURN NEW; END IF;
  IF NEW.forward_snapshot IS DISTINCT FROM OLD.forward_snapshot THEN
    -- Someone's words were taken out of this copy for good: every part that changed is taken out of the base too.
    UPDATE public.report_removed_forwards b SET base = (SELECT COALESCE(jsonb_object_agg(k.key, CASE
        WHEN k.key = 'thread' AND jsonb_typeof(k.value) = 'array' AND jsonb_typeof(NEW.forward_snapshot->'thread') = 'array' THEN
          (SELECT COALESCE(jsonb_agg(CASE WHEN NEW.forward_snapshot->'thread'->(e.ordinality - 1)::int IS DISTINCT FROM OLD.forward_snapshot->'thread'->(e.ordinality - 1)::int
                    THEN NEW.forward_snapshot->'thread'->(e.ordinality - 1)::int ELSE e.value END ORDER BY e.ordinality), '[]')
             FROM jsonb_array_elements(k.value) WITH ORDINALITY e)
        WHEN NEW.forward_snapshot->k.key IS DISTINCT FROM OLD.forward_snapshot->k.key THEN COALESCE(NEW.forward_snapshot->k.key, 'null')
        ELSE k.value END), '{}') FROM jsonb_each(b.base) k)
     WHERE b.message_id = OLD.id AND NEW.forward_snapshot IS NOT NULL;
    IF NEW.forward_snapshot IS NULL THEN DELETE FROM public.report_removed_forwards b WHERE b.message_id = OLD.id; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = OLD.id) THEN RETURN NEW; END IF;
  IF NEW.deleted_at IS NOT NULL OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
    DELETE FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = OLD.id;
    RETURN NEW;
  END IF;
  IF (NEW.body, NEW.transcript, NEW.forward_snapshot) IS NOT DISTINCT FROM (OLD.body, OLD.transcript, OLD.forward_snapshot) THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL AND NEW.forward_snapshot IS NOT DISTINCT FROM OLD.forward_snapshot THEN
    -- A background job (a voice note's text finishing late, a transcript swap): kept for undo, hidden here.
    UPDATE public.report_removals r SET original = jsonb_set(r.original, '{row}', r.original->'row'
        || CASE WHEN NEW.body IS DISTINCT FROM OLD.body THEN jsonb_build_object('body',
             -- A job that added words to the notice adds them to the kept original instead.
             CASE WHEN OLD.body IS NOT NULL AND starts_with(NEW.body, OLD.body) THEN COALESCE(r.original->'row'->>'body', '') || substr(NEW.body, char_length(OLD.body) + 1) ELSE NEW.body END) ELSE '{}' END
        || CASE WHEN NEW.transcript IS DISTINCT FROM OLD.transcript THEN jsonb_build_object('transcript',
             -- A job that added words to the notice adds them to the kept original instead.
             CASE WHEN OLD.transcript IS NOT NULL AND starts_with(NEW.transcript, OLD.transcript) THEN COALESCE(r.original->'row'->>'transcript', '') || substr(NEW.transcript, char_length(OLD.transcript) + 1) ELSE NEW.transcript END) ELSE '{}' END)
     WHERE r.kind = 'chat_message' AND r.item_id = OLD.id;
    IF NEW.body IS DISTINCT FROM OLD.body AND NEW.body IS NOT NULL THEN NEW.body := 'Removed by ClarityPledge'; END IF;
    IF NEW.transcript IS DISTINCT FROM OLD.transcript AND NEW.transcript IS NOT NULL THEN NEW.transcript := 'Removed by ClarityPledge'; END IF;
    RETURN NEW;
  END IF;
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx ~ '(^|\n)PL/pgSQL function (public\.)?erase_my_account\(\) line ' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'removed by ClarityPledge' USING ERRCODE = '42501';
END $function$;

CREATE OR REPLACE FUNCTION public._report_removed_profile_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ctx text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.report_removals r WHERE r.kind = 'profile' AND r.item_id = OLD.id;
    RETURN OLD;
  END IF;
  IF current_setting('p1763.removing', true) IS NOT DISTINCT FROM 'on'
     OR NOT EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'profile' AND r.item_id = NEW.id)
     OR (NEW.name, NEW.role, NEW.bio, NEW.links, NEW.linkedin_url, NEW.reason, NEW.avatar_url, NEW.avatar_provider, NEW.banner_url, NEW.banner_mobile_url, NEW.slug, NEW.banner_credit)
        IS NOT DISTINCT FROM (OLD.name, OLD.role, OLD.bio, OLD.links, OLD.linkedin_url, OLD.reason, OLD.avatar_url, OLD.avatar_provider, OLD.banner_url, OLD.banner_mobile_url, OLD.slug, OLD.banner_credit) THEN
    RETURN NEW;
  END IF;
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx !~ '(^|\n)PL/pgSQL function (public\.)?upsert_my_profile\(jsonb\) line ' THEN
    RAISE EXCEPTION 'removed by ClarityPledge' USING ERRCODE = '42501';
  END IF;
  NEW.name := OLD.name; NEW.role := OLD.role; NEW.bio := OLD.bio; NEW.links := OLD.links; NEW.linkedin_url := OLD.linkedin_url; NEW.reason := OLD.reason; NEW.avatar_url := OLD.avatar_url; NEW.avatar_provider := OLD.avatar_provider; NEW.banner_url := OLD.banner_url; NEW.banner_mobile_url := OLD.banner_mobile_url; NEW.slug := OLD.slug; NEW.banner_credit := OLD.banner_credit;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public._report_removed_title_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title AND current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'letter' AND r.original->>'doc' = OLD.id::text) THEN
    RAISE EXCEPTION 'removed by ClarityPledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public._report_removed_version_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'story' AND r.item_id = NEW.story_id) THEN
    RAISE EXCEPTION 'removed by ClarityPledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_remove_item(p_kind text, p_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE c_gone constant text := 'Removed by ClarityPledge'; st public.stories; pt public.points; pr public.profiles; ms public.chat_messages; le public.clarity_letters;
BEGIN
  PERFORM public.assert_admin();
  PERFORM pg_advisory_xact_lock(hashtextextended('removal:' || p_item_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = p_kind AND r.item_id = p_item_id) THEN RETURN; END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  IF p_kind = 'story' THEN
    SELECT * INTO st FROM public.stories s WHERE s.id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original) VALUES ('story', st.id, st.author_id, jsonb_build_object(
      'row', to_jsonb(st),
      'versions', (SELECT jsonb_object_agg(v.id, v.content) FROM public.story_versions v WHERE v.story_id = st.id)));
    UPDATE public.stories SET content = c_gone, image_url = NULL, video_url = NULL, video_quotes = DEFAULT, banner_url = NULL, tags = '{}' WHERE id = st.id;
    UPDATE public.story_versions v SET content = c_gone WHERE v.story_id = st.id;
  ELSIF p_kind = 'point' THEN
    SELECT * INTO pt FROM public.points p WHERE p.id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original) VALUES ('point', pt.id, pt.first_validator_id, jsonb_build_object('row', to_jsonb(pt)));
    UPDATE public.points SET statement = c_gone, banner_url = NULL, tags = '{}' WHERE id = pt.id;
  ELSIF p_kind = 'profile' THEN
    SELECT * INTO pr FROM public.profiles p WHERE p.id = p_item_id FOR UPDATE;
    IF NOT FOUND OR pr.is_admin THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original) VALUES ('profile', pr.id, pr.id, jsonb_build_object('row', jsonb_build_object(
      'id', pr.id, 'name', pr.name, 'role', pr.role, 'bio', pr.bio, 'links', pr.links, 'linkedin_url', pr.linkedin_url, 'reason', pr.reason,
      'avatar_url', pr.avatar_url, 'avatar_provider', pr.avatar_provider, 'banner_url', pr.banner_url, 'banner_mobile_url', pr.banner_mobile_url, 'banner_credit', pr.banner_credit)));
    UPDATE public.profiles p SET name = c_gone, role = NULL, bio = NULL, links = '[]', linkedin_url = NULL, reason = NULL,
      avatar_url = NULL, avatar_provider = NULL, banner_url = NULL, banner_mobile_url = NULL, banner_credit = NULL WHERE p.id = pr.id;
  ELSIF p_kind = 'letter' THEN
    SELECT * INTO le FROM public.clarity_letters l WHERE l.id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original) VALUES ('letter', le.id, le.sender_id, jsonb_build_object('doc', le.source_doc_id, 'title',
      COALESCE((SELECT x.original->>'title' FROM public.report_removals x WHERE x.kind = 'letter' AND x.original->>'doc' = le.source_doc_id::text LIMIT 1),
               (SELECT d.title FROM public.clarity_docs d WHERE d.id = le.source_doc_id FOR UPDATE))));
    UPDATE public.clarity_docs d SET title = c_gone WHERE d.id = le.source_doc_id;
  ELSIF p_kind = 'chat_message' THEN
    SELECT * INTO ms FROM public.chat_messages m WHERE m.id = p_item_id AND m.deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.report_removals (kind, item_id, owner_id, original) VALUES ('chat_message', ms.id, ms.author_id, jsonb_build_object(
      'row', jsonb_build_object('id', ms.id, 'body', ms.body, 'transcript', ms.transcript),
      'at', public._report_at(ms.created_at::text), 'ref', public._chat_author_ref(ms.author_id),
      'heard', (SELECT jsonb_object_agg(t.id, t.text) FROM public.transcribe_messages t WHERE t.chat_message_id = ms.id),
      'material', (SELECT jsonb_object_agg(d.id, d.text) FROM public.canvas_draft_material d WHERE d.message_id = ms.id)));
    -- A shared item keeps its own Report, so the attachment stays; a voice note keeps its file and is not played.
    UPDATE public.chat_messages m SET body = CASE WHEN m.body IS NOT NULL THEN c_gone END,
      transcript = CASE WHEN m.transcript IS NOT NULL THEN c_gone END WHERE m.id = ms.id;
    UPDATE public.transcribe_messages t SET text = c_gone WHERE t.chat_message_id = ms.id;
    UPDATE public.canvas_draft_material d SET text = c_gone, chars = char_length(c_gone) WHERE d.message_id = ms.id;
  ELSE RAISE EXCEPTION 'bad kind' USING ERRCODE = '22023';
  END IF;
  PERFORM public._report_redraw(p_kind, p_item_id, ms.body, public._report_at(ms.created_at::text), public._chat_author_ref(ms.author_id));
  PERFORM set_config('p1763.removing', 'off', true);
END $function$;

CREATE OR REPLACE FUNCTION public.search_chat_people(p_query text)
 RETURNS TABLE(profile_id uuid, name text, slug text, avatar_url text, avatar_color text, shared text, has_dm uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_uid     uuid := auth.uid();
  v_pattern text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RETURN;
  END IF;
  v_pattern := '%' || replace(replace(replace(btrim(COALESCE(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  WITH cand AS (
    -- 1 partner, 2 group, 3 event (3 arms), 4 single admin (6th arm): lowest pr wins
    SELECT CASE WHEN ca.creator_profile_id = v_uid THEN ca.partner_profile_id ELSE ca.creator_profile_id END AS pid,
           'Clarity Partner'::text AS label, 1 AS pr
      FROM public.clarity_agreements ca
     WHERE ca.status = 'active' AND (ca.creator_profile_id = v_uid OR ca.partner_profile_id = v_uid)
    UNION ALL
    SELECT m2.user_id, o.name, 2
      FROM public.membership m1
      JOIN public.membership m2 ON m2.org_id = m1.org_id AND m2.user_id <> v_uid
      JOIN public.organization o ON o.id = m1.org_id
     WHERE m1.user_id = v_uid
    UNION ALL
    SELECT r2.profile_id, e.title, 3
      FROM public.events e
      JOIN public.event_rsvps r1 ON r1.event_id = e.id
      JOIN public.event_rsvps r2 ON r2.event_id = e.id AND r2.profile_id <> v_uid
     WHERE r1.profile_id = v_uid
       AND r1.rsvped_at <= e.datetime + public.event_grace_interval()
       AND r2.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT e.host_id, e.title, 3
      FROM public.event_rsvps r1
      JOIN public.events e ON e.id = r1.event_id
     WHERE r1.profile_id = v_uid AND e.host_id IS NOT NULL AND e.host_id <> v_uid
       AND r1.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT r.profile_id, e.title, 3
      FROM public.events e
      JOIN public.event_rsvps r ON r.event_id = e.id
     WHERE e.host_id = v_uid AND r.profile_id <> v_uid
       AND r.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT p.id, 'ClarityPledge'::text, 4
      FROM public.profiles p
     WHERE p.is_admin = true AND p.id <> v_uid
  ), best AS (
    SELECT DISTINCT ON (cand.pid) cand.pid, cand.label
      FROM cand
     WHERE cand.pid IS NOT NULL
     ORDER BY cand.pid, cand.pr, cand.label
  ), eligible AS (
    SELECT p.id AS profile_id, p.name, p.slug, p.avatar_url, p.avatar_color, b.label AS shared,
           p.is_admin,
           (SELECT c.id FROM public.chat_conversations c
             WHERE c.kind = 'dm'
               AND c.dm_user_a = LEAST(v_uid, p.id) AND c.dm_user_b = GREATEST(v_uid, p.id)) AS has_dm
      FROM best b
      JOIN public.profiles p ON p.id = b.pid
     WHERE p.name ILIKE v_pattern ESCAPE '\'
       AND NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = p.id)
       AND NOT public._chat_blocked_either(v_uid, p.id)
  ), picked AS (
    -- Reserve a slot for an eligible matching admin so LIMIT 20 never hides the admin among >20 matches.
    SELECT e.*
      FROM eligible e
     ORDER BY (CASE WHEN e.is_admin THEN 0 ELSE 1 END), e.name, e.profile_id
     LIMIT 20
  )
  SELECT k.profile_id, k.name, k.slug, k.avatar_url, k.avatar_color, k.shared, k.has_dm
    FROM picked k
   ORDER BY k.name, k.profile_id;
END;
$function$;
