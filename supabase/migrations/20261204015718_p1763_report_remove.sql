-- client-safe: new table and functions; new triggers do nothing until something is removed.
-- diffed against: 20261203162310_p1763_letter_check_fix.sql
-- P1763: remove a story or a point, and undo it. Text is replaced in place, so every reader sees the same.
-- Triggers lock busy tables. Give up after 2 seconds instead of holding people up; the install is then run again.
SET LOCAL lock_timeout = '2s';
CREATE TABLE public.report_removals (
  kind text NOT NULL CHECK (kind IN ('story', 'point', 'chat_message', 'letter', 'profile')),
  item_id uuid NOT NULL,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  original jsonb NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, item_id)
);
ALTER TABLE public.report_removals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_removals FROM PUBLIC, anon, authenticated;

CREATE INDEX report_removals_owner ON public.report_removals (owner_id);
-- The text of a copy (a sent letter's story, a forward) before anything in it was removed. Every copy is redrawn from
-- this base and the removals in force, so undoing one removal cannot bring back what another still hides.
CREATE TABLE public.report_removed_letter_copies (
  letter_id uuid NOT NULL, story_id uuid NOT NULL, base jsonb NOT NULL,
  PRIMARY KEY (letter_id, story_id),
  FOREIGN KEY (letter_id, story_id) REFERENCES public.letter_story_snapshots(letter_id, story_id) ON DELETE CASCADE
);
CREATE TABLE public.report_removed_forwards (
  message_id uuid PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE, base jsonb NOT NULL
);
ALTER TABLE public.report_removed_letter_copies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_removed_forwards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_removed_letter_copies, public.report_removed_forwards FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._report_removed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.report_removals r WHERE r.kind = TG_ARGV[0] AND r.item_id = OLD.id;
    RETURN OLD;
  END IF;
  IF current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = TG_ARGV[0] AND r.item_id = NEW.id) THEN
    RAISE EXCEPTION 'removed by Clarity Pledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER a_report_removed_story BEFORE UPDATE OF content, image_url, video_url, video_quotes, banner_url, tags OR DELETE ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_guard('story');
CREATE TRIGGER a_report_removed_point BEFORE UPDATE OF statement, banner_url, tags OR DELETE ON public.points
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_guard('point');

-- Sign-in rewrites the profile (upsert_my_profile): there the removed values stay, so signing in still works.
CREATE FUNCTION public._report_removed_profile_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    RAISE EXCEPTION 'removed by Clarity Pledge' USING ERRCODE = '42501';
  END IF;
  NEW.name := OLD.name; NEW.role := OLD.role; NEW.bio := OLD.bio; NEW.links := OLD.links; NEW.linkedin_url := OLD.linkedin_url; NEW.reason := OLD.reason; NEW.avatar_url := OLD.avatar_url; NEW.avatar_provider := OLD.avatar_provider; NEW.banner_url := OLD.banner_url; NEW.banner_mobile_url := OLD.banner_mobile_url; NEW.slug := OLD.slug; NEW.banner_credit := OLD.banner_credit;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._report_removed_profile_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_report_removed_profile BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_profile_guard();
CREATE FUNCTION public._report_removed_title_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title AND current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'letter' AND r.original->>'doc' = OLD.id::text) THEN
    RAISE EXCEPTION 'removed by Clarity Pledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._report_removed_title_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_report_removed_title BEFORE UPDATE OF title ON public.clarity_docs
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_title_guard();
CREATE TRIGGER a_report_removed_letter BEFORE DELETE ON public.clarity_letters
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_guard('letter');
-- A removed message may still be deleted by its author, and account deletion may clear it: the kept text goes too.
CREATE FUNCTION public._report_removed_message_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    IF NEW.body IS DISTINCT FROM OLD.body AND NEW.body IS NOT NULL THEN NEW.body := 'Removed by Clarity Pledge'; END IF;
    IF NEW.transcript IS DISTINCT FROM OLD.transcript AND NEW.transcript IS NOT NULL THEN NEW.transcript := 'Removed by Clarity Pledge'; END IF;
    RETURN NEW;
  END IF;
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx ~ '(^|\n)PL/pgSQL function (public\.)?erase_my_account\(\) line ' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'removed by Clarity Pledge' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public._report_removed_message_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_report_removed_message BEFORE UPDATE OF body, transcript, forward_snapshot, deleted_at, author_id OR DELETE ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_message_guard();

CREATE FUNCTION public._report_removed_version_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('p1763.removing', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'story' AND r.item_id = NEW.story_id) THEN
    RAISE EXCEPTION 'removed by Clarity Pledge' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._report_removed_version_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_report_removed_version BEFORE INSERT OR UPDATE ON public.story_versions
  FOR EACH ROW EXECUTE FUNCTION public._report_removed_version_guard();

CREATE FUNCTION public._report_forwards_of(p_id uuid) RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE f AS (
    SELECT m.id FROM public.chat_messages m WHERE m.forwarded_from_message_id = p_id
    UNION SELECT m.id FROM public.chat_messages m JOIN f ON m.forwarded_from_message_id = f.id)
  SELECT f.id FROM f
$$;
REVOKE ALL ON FUNCTION public._report_forwards_of(uuid) FROM PUBLIC, anon, authenticated;

-- Redraws one sent letter's copy of one story. p_base is saved first if this is the copy's first removal.
CREATE FUNCTION public._report_redraw_letter(p_letter uuid, p_story uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; b jsonb; v jsonb; v_letter boolean; v_story boolean; v_any boolean;
BEGIN
  PERFORM 1 FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story FOR UPDATE;
  INSERT INTO public.report_removed_letter_copies (letter_id, story_id, base)
    SELECT x.letter_id, x.story_id, x.point_config FROM public.letter_story_snapshots x WHERE x.letter_id = p_letter AND x.story_id = p_story
    ON CONFLICT DO NOTHING;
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
  -- Sealing trims these two lists after the first copy was taken; a removal never changes them, so the live ones stand.
  SELECT v || COALESCE(jsonb_object_agg(k.k, x.point_config->k.k), '{}') INTO v
    FROM public.letter_story_snapshots x, unnest(ARRAY['order', 'hidden']) k(k)
   WHERE x.letter_id = p_letter AND x.story_id = p_story AND x.point_config ? k.k;
  UPDATE public.letter_story_snapshots x SET point_config = v WHERE x.letter_id = p_letter AND x.story_id = p_story AND x.point_config IS DISTINCT FROM v;
  IF NOT v_any THEN
    DELETE FROM public.report_removed_letter_copies c WHERE c.letter_id = p_letter AND c.story_id = p_story;
  END IF;
END $$;

-- Finding the forwards of a message, and the messages that hold a quoted thread, without reading all of chat.
CREATE INDEX chat_messages_forwarded_from_idx ON public.chat_messages (forwarded_from_message_id) WHERE forwarded_from_message_id IS NOT NULL;
CREATE INDEX chat_messages_has_thread_idx ON public.chat_messages (id) WHERE jsonb_typeof(forward_snapshot->'thread') = 'array';

-- Copies that can still be linked to the removed message follow it. One whose link is gone (the person in between
-- left) stays, and can be reported itself (founder, 2026-12-04).
-- Redraws one message's forwarded copy. A forwarded thread holds each reply without its id: text and time identify it.
-- Entries stay in the thread, so account deletion still finds the people in it.
CREATE FUNCTION public._report_redraw_forward(p_id uuid) RETURNS void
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
                 AND (r.original->'row'->>'body' = e.value->>'body' OR r.original->>'ref' = e.value->>'author_ref')
                 AND r.original->>'at' = public._report_at(e.value->>'created_at'))) AS gone
              FROM jsonb_array_elements(b->'thread') WITH ORDINALITY e) q;
  END IF;
  UPDATE public.chat_messages m SET forward_snapshot = v WHERE m.id = p_id AND m.deleted_at IS NULL AND m.forward_snapshot IS DISTINCT FROM v;
  IF NOT v_any THEN DELETE FROM public.report_removed_forwards c WHERE c.message_id = p_id; END IF;
END $$;

-- One spelling of a moment, or NULL when the text is not one.
CREATE FUNCTION public._report_at(p text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  RETURN extract(epoch FROM p::timestamptz)::text;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- Every copy a removed item has. Called after the removal row is added or taken away.
CREATE FUNCTION public._report_redraw(p_kind text, p_id uuid, p_body text, p_at text, p_ref text) RETURNS void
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
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._report_redraw_letter(uuid, uuid), public._report_redraw_forward(uuid), public._report_at(text),
  public._report_redraw(text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- When a removal's row goes because its owner left, what it hid stays hidden and the kept text goes.
CREATE FUNCTION public._report_removal_gone() RETURNS trigger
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
        SELECT jsonb_agg(CASE WHEN public._report_at(e.value->>'created_at') = OLD.original->>'at'
                               AND (e.value->>'author_ref' = OLD.original->>'ref' OR e.value->>'body' = OLD.original->'row'->>'body')
                              THEN e.value || jsonb_build_object('body', 'Removed by Clarity Pledge') ELSE e.value END ORDER BY e.ordinality)
          FROM jsonb_array_elements(b.base->'thread') WITH ORDINALITY e))
     WHERE jsonb_typeof(b.base->'thread') = 'array' AND jsonb_array_length(b.base->'thread') > 0;
  END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  PERFORM public._report_redraw(OLD.kind, OLD.item_id, OLD.original->'row'->>'body', OLD.original->>'at', OLD.original->>'ref');
  PERFORM set_config('p1763.removing', 'off', true);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public._report_removal_gone() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER report_removal_gone AFTER DELETE ON public.report_removals FOR EACH ROW EXECUTE FUNCTION public._report_removal_gone();

-- As before, except that removing or restoring a story is not a new version of it.
CREATE OR REPLACE FUNCTION public.create_story_version_on_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.content IS DISTINCT FROM NEW.content AND current_setting('p1763.removing', true) IS DISTINCT FROM 'on' THEN
    NEW.current_version = OLD.current_version + 1;
    INSERT INTO public.story_versions (story_id, version_number, content)
    VALUES (NEW.id, NEW.current_version, NEW.content);
  END IF;
  RETURN NEW;
END;
$$;

-- A letter sealed while the removal is under way gets the removed text too.
CREATE FUNCTION public._report_new_copy() RETURNS trigger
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
         OR (r.kind = 'point' AND NEW.point_config->'points' @> jsonb_build_array(jsonb_build_object('id', r.item_id::text)))) THEN
      PERFORM set_config('p1763.removing', 'on', true);
      PERFORM public._report_redraw_letter(NEW.letter_id, NEW.story_id);
      PERFORM set_config('p1763.removing', v_had, true);
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public._report_new_copy() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER report_new_copy AFTER INSERT ON public.letter_story_snapshots FOR EACH ROW EXECUTE FUNCTION public._report_new_copy();

-- public is on the path because an older trigger on clarity_docs names its type without a schema.
CREATE FUNCTION public.admin_remove_item(p_kind text, p_item_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c_gone constant text := 'Removed by Clarity Pledge'; st public.stories; pt public.points; pr public.profiles; ms public.chat_messages; le public.clarity_letters;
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
END $$;

CREATE FUNCTION public.admin_restore_item(p_kind text, p_item_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o jsonb; st public.stories; pt public.points; pr public.profiles; ms public.chat_messages;
BEGIN
  PERFORM public.assert_admin();
  PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
  IF EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = p_kind AND r.item_id = p_item_id AND r.status = 'removed') THEN
    RAISE EXCEPTION 'another decision still removes this item' USING ERRCODE = '22023';
  END IF;
  -- The item first: its author deleting it, or a late transcript, takes the item before the kept original.
  IF p_kind = 'chat_message' THEN PERFORM 1 FROM public.chat_messages m WHERE m.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'story' THEN PERFORM 1 FROM public.stories x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'point' THEN PERFORM 1 FROM public.points x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'letter' THEN PERFORM 1 FROM public.clarity_letters x WHERE x.id = p_item_id FOR UPDATE;
  ELSIF p_kind = 'profile' THEN PERFORM 1 FROM public.profiles x WHERE x.id = p_item_id FOR UPDATE; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('removal:' || p_item_id::text, 0));
  SELECT r.original INTO o FROM public.report_removals r WHERE r.kind = p_kind AND r.item_id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('p1763.removing', 'on', true);
  IF p_kind = 'story' THEN
    st := jsonb_populate_record(NULL::public.stories, o->'row');
    UPDATE public.stories s SET content = st.content, image_url = st.image_url, video_url = st.video_url, video_quotes = st.video_quotes, banner_url = st.banner_url WHERE s.id = st.id;
    UPDATE public.stories s SET tags = st.tags WHERE s.id = st.id;
    UPDATE public.story_versions v SET content = o->'versions'->>(v.id::text) WHERE v.story_id = st.id AND o->'versions' ? v.id::text;
  ELSIF p_kind = 'profile' THEN
    pr := jsonb_populate_record(NULL::public.profiles, o->'row');
    UPDATE public.profiles p SET name = pr.name, role = pr.role, bio = pr.bio, links = pr.links, linkedin_url = pr.linkedin_url, reason = pr.reason,
      avatar_url = pr.avatar_url, avatar_provider = pr.avatar_provider, banner_url = pr.banner_url, banner_mobile_url = pr.banner_mobile_url, banner_credit = pr.banner_credit WHERE p.id = pr.id;
  ELSIF p_kind = 'chat_message' THEN
    ms := jsonb_populate_record(NULL::public.chat_messages, o->'row');
    UPDATE public.chat_messages m SET body = ms.body, transcript = ms.transcript WHERE m.id = ms.id AND m.deleted_at IS NULL;
    UPDATE public.transcribe_messages t SET text = o->'heard'->>(t.id::text) WHERE o->'heard' ? t.id::text;
    UPDATE public.canvas_draft_material d SET text = o->'material'->>(d.id::text), chars = char_length(o->'material'->>(d.id::text)) WHERE o->'material' ? d.id::text;
  ELSIF p_kind = 'letter' THEN
    UPDATE public.clarity_docs d SET title = o->>'title' WHERE d.id::text = o->>'doc' AND NOT EXISTS (
      SELECT 1 FROM public.report_removals x WHERE x.kind = 'letter' AND x.item_id <> p_item_id AND x.original->>'doc' = o->>'doc');
  ELSIF p_kind = 'point' THEN
    pt := jsonb_populate_record(NULL::public.points, o->'row');
    UPDATE public.points p SET statement = pt.statement, banner_url = pt.banner_url, tags = pt.tags WHERE p.id = pt.id;
  END IF;
  DELETE FROM public.report_removals r WHERE r.kind = p_kind AND r.item_id = p_item_id;
  PERFORM public._report_redraw(p_kind, p_item_id, o->'row'->>'body', o->>'at', o->>'ref');
  PERFORM set_config('p1763.removing', 'off', true);
END $$;
REVOKE ALL ON FUNCTION public.admin_remove_item(text, uuid), public.admin_restore_item(text, uuid), public._report_removed_guard() FROM PUBLIC, anon, authenticated;

-- As before, plus: a removed voice note is not played.
CREATE OR REPLACE FUNCTION public.chat_voice_playback_target(p_uid uuid, p_message uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_msg   public.chat_messages;
  v_since timestamptz;
BEGIN
  SELECT * INTO v_msg FROM public.chat_messages m WHERE m.id = p_message;
  IF NOT FOUND OR p_uid IS NULL THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  v_since := public._chat_access_since(v_msg.conversation_id, p_uid);
  IF v_since IS NULL OR v_msg.created_at < v_since THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT a.audio_path FROM public.chat_voice_audio a WHERE a.message_id = p_message
            AND NOT EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = p_message));
END;
$function$;

-- What is in force, so it can still be undone after its report is deleted.
CREATE FUNCTION public.admin_list_removed() RETURNS TABLE (kind text, item_id uuid, removed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  RETURN QUERY SELECT r.kind, r.item_id, r.removed_at FROM public.report_removals r ORDER BY r.removed_at DESC LIMIT 500;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_removed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_removed(), public.admin_restore_item(text, uuid) TO authenticated;
