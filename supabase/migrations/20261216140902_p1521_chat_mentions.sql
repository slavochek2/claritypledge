-- P1521: tag a person in a chat with @.
--
-- client-safe: one new nullable column, one new table, new functions and triggers. No existing signature, grant, policy
--   or return type changes. An older client sees "@Name" as plain text.
-- diffed against: 20261214161348_p1812_phone_alerts.sql (_message_alert_candidates), 20261209101815_p1810_message_alerts.sql
--   (_message_alert_joined_at, message_alert_email_items_live). Changed lines are marked P1521.
--
-- How a tag travels. The client writes it in the message text as <@profile-id|Full Name>. Every write to chat_messages
-- (typed message, photo caption, forward note, edit) passes the BEFORE trigger here, which turns each token into plain
-- "@Name" text and records the people it accepts in chat_messages.mentions: [{id, name, at}], `at` being the 0-based
-- position of the "@" in characters (code points). Nothing is ever parsed back out of the text when reading.
-- Who is accepted: a CURRENT member of that chat, in a group, event or custom group. Anyone else becomes the words typed.
--
-- chat_mentions holds one row per (message, person) with seen_at. The @ marker and the alerts read it.

ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS mentions jsonb;
COMMENT ON COLUMN public.chat_messages.mentions IS
  'P1521: people tagged in body, in text order: [{id, name, at}]; at = 0-based code-point position of the "@". Written only by _chat_mentions_before.';

CREATE TABLE IF NOT EXISTS public.chat_mentions (
  message_id      uuid NOT NULL REFERENCES public.chat_messages(id)      ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id)           ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  thread_root_id  uuid,
  created_at      timestamptz NOT NULL,  -- the message's own time, so it compares with read markers
  seen_at         timestamptz,
  PRIMARY KEY (message_id, profile_id)
);
CREATE INDEX IF NOT EXISTS chat_mentions_unseen ON public.chat_mentions (profile_id, conversation_id) WHERE seen_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_mentions_profile ON public.chat_mentions (profile_id);
CREATE INDEX IF NOT EXISTS chat_mentions_conversation ON public.chat_mentions (conversation_id);

ALTER TABLE public.chat_mentions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_mentions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.chat_mentions TO authenticated;
-- Your own unseen tags, in chats you are in. Seen rows are not listed, so a tag that was born seen (a blocked pair) is
-- not told apart from one you have read.
DROP POLICY IF EXISTS chat_mentions_select ON public.chat_mentions;
CREATE POLICY chat_mentions_select ON public.chat_mentions FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) AND seen_at IS NULL
         AND conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a));

-- P1809: a meeting guest's anonymous account reads no tags. P1809 gives this rule to every table that exists when it runs; where
-- it ran first, this table came later and gets it here.
DO $p1809$
BEGIN
  IF to_regprocedure('public._is_held_caller()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chat_mentions' AND policyname = 'p1809_no_held_accounts') THEN
    CREATE POLICY p1809_no_held_accounts ON public.chat_mentions AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()));
  END IF;
END $p1809$;

-- The chats where people can be tagged.
CREATE OR REPLACE FUNCTION public._chat_takes_mentions(p_conversation uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_conversations c
                  WHERE c.id = p_conversation AND c.kind IN ('group', 'event', 'circle'));
$$;
REVOKE ALL ON FUNCTION public._chat_takes_mentions(uuid) FROM PUBLIC, anon, authenticated;

-- What typing @ offers: the people in this chat, without the caller. Empty for anyone who is not in it. A blocked person
-- stays in the list: leaving them out would tell one side about the block.
CREATE OR REPLACE FUNCTION public.chat_mention_people(p_conversation uuid)
RETURNS TABLE (id uuid, name text, slug text, avatar_url text, avatar_color text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH me AS (
    SELECT auth.uid() AS uid
     WHERE auth.uid() IS NOT NULL
       AND public._chat_takes_mentions(p_conversation)
       AND public._chat_joined_at(p_conversation, auth.uid()) IS NOT NULL
  ),
  cand AS (
    SELECT m.user_id AS pid FROM public.chat_conversations c JOIN public.membership m ON m.org_id = c.org_id
     WHERE c.id = p_conversation AND c.kind = 'group'
    UNION
    SELECT e.host_id FROM public.chat_conversations c JOIN public.events e ON e.id = c.event_id
     WHERE c.id = p_conversation AND c.kind = 'event'
    UNION
    SELECT r.profile_id FROM public.chat_conversations c JOIN public.event_rsvps r ON r.event_id = c.event_id
     WHERE c.id = p_conversation AND c.kind = 'event'
    UNION
    SELECT cm.profile_id FROM public.chat_circle_members cm
     WHERE cm.conversation_id = p_conversation AND cm.left_at IS NULL
  )
  SELECT p.id, p.name, p.slug, p.avatar_url, p.avatar_color
    FROM me
    JOIN cand ON cand.pid IS NOT NULL AND cand.pid <> me.uid
    JOIN public.profiles p ON p.id = cand.pid
   WHERE public._chat_joined_at(p_conversation, cand.pid) IS NOT NULL
   ORDER BY lower(p.name), p.id
   LIMIT 500;
$$;
REVOKE ALL ON FUNCTION public.chat_mention_people(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_mention_people(uuid) TO authenticated;

-- Tokens to words, and who was tagged. An INSERT accepts people; an UPDATE only keeps those already tagged whose "@Name"
-- is still in the text, so an edit can never tag (or alert) anybody new.
-- Can "@Name" at this 1-based position still be that tag? A whole word, not inside an address, not the start of a longer
-- tagged name, and not overlapping a tag already placed.
CREATE OR REPLACE FUNCTION public._chat_mentions_spot_ok(p_body text, p_pos integer, p_name text, p_old jsonb, p_placed jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT substr(p_body, p_pos, char_length(p_name) + 1) = '@' || p_name
     AND substr(p_body, p_pos + char_length(p_name) + 1) !~ '^([[:alnum:]]|[.@][[:alnum:]])'   -- "@Bob.example" is an address
     AND (p_pos = 1 OR substr(p_body, p_pos - 1, 1) !~ '[[:alnum:]_%+]')
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_placed) k
                      WHERE p_pos - 1 < (k ->> 'at')::integer + char_length(k ->> 'name') + 1
                        AND (k ->> 'at')::integer < p_pos + char_length(p_name))
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_old) o
                      WHERE char_length(o ->> 'name') > char_length(p_name)
                        AND starts_with(substr(p_body, p_pos), '@' || (o ->> 'name'))
                        AND substr(p_body, p_pos + char_length(o ->> 'name') + 1) !~ '^[[:alnum:]]');
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_spot_ok(text, integer, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_mentions_before()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  c_token constant text := '<@([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\|([^<>|]{1,200})>';
  c_max   constant integer := 20;   -- people recorded per message
  v_rest  text := NEW.body;
  v_out   text := '';
  v_list  jsonb := '[]'::jsonb;
  v_ids   uuid[] := '{}';
  v_m     text[];
  v_tok   text;
  v_pos   integer;
  v_id    uuid;
  v_name  text;
  v_takes boolean;
  v_old   jsonb;
  v_from  integer := 1;
  v_pre   integer;
  v_suf   integer;
  v_at    integer;
  v_long  integer;
  v_scan  integer;
  v_next  text;
  v_keep  jsonb := '[]'::jsonb;
  v_marked boolean := false;
BEGIN
  IF NEW.body IS NULL OR NEW.deleted_at IS NOT NULL THEN
    NEW.mentions := NULL;
    RETURN NEW;
  END IF;
  -- An administrator's removal (P1763): its kept original holds the tags too, so an erasure can reach that copy.
  IF TG_OP = 'UPDATE' AND OLD.mentions IS NOT NULL AND current_setting('p1763.removing', true) = 'on' THEN
    UPDATE public.report_removals r SET original = r.original || jsonb_build_object('mentions', OLD.mentions)
     WHERE r.kind = 'chat_message' AND r.item_id = OLD.id AND NOT r.original ? 'mentions';
  END IF;
  -- Its undo puts the tags back with the words, so a later erasure still finds them (born seen: nobody is alerted again).
  IF TG_OP = 'UPDATE' AND OLD.mentions IS NULL AND current_setting('p1763.removing', true) = 'on' THEN
    SELECT r.original -> 'mentions' INTO NEW.mentions FROM public.report_removals r
     WHERE r.kind = 'chat_message' AND r.item_id = OLD.id AND r.original #>> '{row,body}' = NEW.body
       AND jsonb_typeof(r.original -> 'mentions') = 'array' AND jsonb_array_length(r.original -> 'mentions') > 0;
    RETURN NEW;
  END IF;
  -- _chat_mentions_forget wrote the text and the positions together (no client can write this column).
  IF TG_OP = 'UPDATE' AND NEW.mentions IS DISTINCT FROM OLD.mentions THEN
    RETURN NEW;
  END IF;
  -- Only words a person wrote. An agent's, a transcription's and a system line's text is left as it is.
  -- (A message that already carries tags always goes on, so their positions stay right even once its author is erased.)
  IF (TG_OP = 'INSERT' OR OLD.mentions IS NULL)
     AND (NEW.author_id IS NULL OR NEW.system_kind IS NOT NULL OR NEW.is_transcription OR NEW.kind = 'agent') THEN
    RETURN NEW;
  END IF;

  v_takes := TG_OP = 'INSERT' AND public._chat_takes_mentions(NEW.conversation_id);
  LOOP
    v_m := regexp_match(v_rest, c_token);
    EXIT WHEN v_m IS NULL;
    v_tok := '<@' || v_m[1] || '|' || v_m[2] || '>';
    v_pos := position(v_tok IN v_rest);
    v_out := v_out || left(v_rest, v_pos - 1);
    v_rest := substr(v_rest, v_pos + char_length(v_tok));
    v_id := v_m[1]::uuid;
    v_name := NULL;
    IF v_takes AND (v_id = ANY (v_ids) OR cardinality(v_ids) < c_max)
       AND public._chat_joined_at(NEW.conversation_id, v_id) IS NOT NULL THEN
      SELECT NULLIF(btrim(p.name), '') INTO v_name FROM public.profiles p WHERE p.id = v_id;
    END IF;
    -- An edit marks the tags it keeps (the edit box sends them as tokens): only a tag the message already had.
    IF TG_OP = 'UPDATE' THEN
      v_marked := true;
      SELECT o ->> 'name' INTO v_name FROM jsonb_array_elements(COALESCE(OLD.mentions, '[]'::jsonb)) o
       WHERE o ->> 'id' = v_id::text LIMIT 1;
      IF v_name IS NOT NULL THEN
        v_keep := v_keep || jsonb_build_object('id', v_id, 'name', v_name, 'at', char_length(v_out));
      END IF;
    ELSIF v_name IS NOT NULL THEN
      v_list := v_list || jsonb_build_object('id', v_id, 'name', v_name, 'at', char_length(v_out));
      IF NOT v_id = ANY (v_ids) THEN v_ids := v_ids || v_id; END IF;
    END IF;
    IF v_id = '00000000-0000-0000-0000-000000000000'::uuid AND TG_OP = 'UPDATE' THEN
      CONTINUE;                                                  -- the edit box's "this edit keeps no tags": no words of its own
    ELSIF v_name IS NULL AND v_id <> '00000000-0000-0000-0000-000000000000'::uuid
          AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_id) THEN
      v_out := v_out || '@Deleted user';                         -- a draft opened before that account was erased
    ELSE
      v_out := v_out || '@' || COALESCE(v_name, v_m[2]);
    END IF;
  END LOOP;
  NEW.body := v_out || v_rest;
  IF TG_OP = 'UPDATE' AND btrim(NEW.body) = '' THEN                -- only marks were sent: an empty edit, refused like any other
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  -- A hand-made token inside a token would leave one behind: such a message is plain words and tags nobody.
  IF NEW.body ~ c_token THEN
    WHILE NEW.body ~ c_token LOOP
      NEW.body := regexp_replace(NEW.body, c_token, '@\2', 'g');
    END LOOP;
    v_list := '[]'::jsonb;
    v_keep := '[]'::jsonb;
  END IF;

  IF TG_OP = 'UPDATE' AND v_marked THEN
    v_list := v_keep;
  ELSIF TG_OP = 'UPDATE' THEN
    -- An edit with no marks (an app version from before them): which "@Name" is still the tag is read from the text.
    v_list := '[]'::jsonb;
    -- how much of the start and of the end the edit left alone (never overlapping in the shorter text)
    v_pre := 0;
    WHILE v_pre < LEAST(char_length(OLD.body), char_length(NEW.body))
          AND substr(OLD.body, v_pre + 1, 1) = substr(NEW.body, v_pre + 1, 1) LOOP
      v_pre := v_pre + 1;
    END LOOP;
    SELECT COALESCE(max(char_length(x ->> 'name')), 0) + 1 INTO v_long FROM jsonb_array_elements(OLD.mentions) x;
    v_suf := 0;
    WHILE v_suf < LEAST(char_length(OLD.body), char_length(NEW.body)) - v_pre
          AND substr(OLD.body, char_length(OLD.body) - v_suf, 1) = substr(NEW.body, char_length(NEW.body) - v_suf, 1) LOOP
      v_suf := v_suf + 1;
    END LOOP;
    -- First, every tag in the untouched start or end of the text stays exactly where it was.
    FOR v_old IN SELECT x || jsonb_build_object('n', n) FROM jsonb_array_elements(COALESCE(OLD.mentions, '[]'::jsonb)) WITH ORDINALITY t(x, n) LOOP
      v_tok := '@' || (v_old ->> 'name');
      v_at := (v_old ->> 'at')::integer;
      v_pos := CASE WHEN v_at + char_length(v_tok) <= v_pre THEN v_at + 1
                    WHEN v_at >= char_length(OLD.body) - v_suf THEN v_at + char_length(NEW.body) - char_length(OLD.body) + 1 END;
      -- untouched with everything around it (up to the longest tagged name): it is still the tag it was
      IF v_pos IS NOT NULL AND (
           CASE WHEN v_at + v_long + 1 <= v_pre OR (v_at >= char_length(OLD.body) - v_suf + 1 OR v_at = 0 AND v_suf >= char_length(OLD.body))
                THEN substr(NEW.body, v_pos, char_length(v_tok)) = v_tok
                 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list) k
                                  WHERE v_pos - 1 < (k ->> 'at')::integer + char_length(k ->> 'name') + 1
                                    AND (k ->> 'at')::integer < v_pos - 1 + char_length(v_tok))
                ELSE public._chat_mentions_spot_ok(NEW.body, v_pos, v_old ->> 'name', OLD.mentions, v_list) END) THEN
        v_list := v_list || jsonb_build_object('id', v_old ->> 'id', 'name', v_old ->> 'name', 'at', v_pos - 1, 'n', v_old -> 'n');
      END IF;
    END LOOP;
    -- Then the rest, in the edited part: longer names first, so "@Team @Bob" is claimed before "@Bob" inside it, and
    -- same-named tags keep their order.
    FOR v_old IN SELECT x || jsonb_build_object('n', n) FROM jsonb_array_elements(COALESCE(OLD.mentions, '[]'::jsonb)) WITH ORDINALITY t(x, n)
                  WHERE NOT v_list @> jsonb_build_array(jsonb_build_object('n', n))
                  ORDER BY char_length(x ->> 'name') DESC, n LOOP
      v_tok := '@' || (v_old ->> 'name');
      -- anywhere tags may have been moved to, but never onto words the edit left alone that were plain before it
      v_scan := 1;
      LOOP
        v_pos := position(v_tok IN substr(NEW.body, v_scan));
        EXIT WHEN v_pos = 0;
        v_pos := v_scan + v_pos - 1;                                   -- 1-based position in the new text
        -- where this text sat in the old message, if the edit left it alone
        v_at := CASE WHEN v_pos + char_length(v_tok) - 1 <= v_pre THEN v_pos - 1
                     WHEN v_pos - 1 >= char_length(NEW.body) - v_suf THEN v_pos - 1 - char_length(NEW.body) + char_length(OLD.body) END;
        EXIT WHEN public._chat_mentions_spot_ok(NEW.body, v_pos, v_old ->> 'name', OLD.mentions, v_list)
              AND (v_at IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.mentions) o
                                            WHERE v_at < (o ->> 'at')::integer + char_length(o ->> 'name') + 1
                                              AND (o ->> 'at')::integer < v_at + char_length(v_tok)));
        v_scan := v_pos + 1;
      END LOOP;
      IF v_pos > 0 THEN
        v_list := v_list || jsonb_build_object('id', v_old ->> 'id', 'name', v_old ->> 'name', 'at', v_pos - 1);
      END IF;
    END LOOP;
    SELECT COALESCE(jsonb_agg(x - 'n' ORDER BY (x ->> 'at')::integer), '[]'::jsonb) INTO v_list FROM jsonb_array_elements(v_list) x;
  END IF;
  NEW.mentions := NULLIF(v_list, '[]'::jsonb);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_before() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_mentions_insert ON public.chat_messages;
CREATE TRIGGER chat_messages_mentions_insert BEFORE INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.body LIKE '%<@%') EXECUTE FUNCTION public._chat_mentions_before();
DROP TRIGGER IF EXISTS chat_messages_mentions_update ON public.chat_messages;
CREATE TRIGGER chat_messages_mentions_update BEFORE UPDATE OF body, deleted_at ON public.chat_messages
  FOR EACH ROW WHEN (OLD.mentions IS NOT NULL OR (NEW.body IS DISTINCT FROM OLD.body
                     AND (NEW.body LIKE '%<@%' OR current_setting('p1763.removing', true) = 'on')))
  EXECUTE FUNCTION public._chat_mentions_before();

-- One row per tagged person, following chat_messages.mentions.
CREATE OR REPLACE FUNCTION public._chat_mentions_after()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public.chat_mentions cm
     WHERE cm.message_id = NEW.id
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.mentions, '[]'::jsonb)) x
                        WHERE (x ->> 'id')::uuid = cm.profile_id);
    -- An edit that drops a tag: the Clarify text (P1632) split from the older words still holds the name and is no longer linked to the
    -- person, so an erasure could not find it. It ends now, as P1632 already stops using an edited message's old lines. (An
    -- administrator's removal is left alone: its undo brings the words back.)
    IF FOUND AND current_setting('p1763.removing', true) IS DISTINCT FROM 'on' THEN
      UPDATE public.clarify_sources s SET expires_at = now() - interval '1 second' WHERE s.message_id = NEW.id AND s.expires_at > now();
    END IF;
    -- Only an administrator's undo gives a message tags it did not have; an edit only ever keeps or drops them.
    IF OLD.mentions IS NOT NULL OR NEW.mentions IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  -- Born seen: yourself, a blocked pair (neither side is told), and a main message the person's read marker already covers.
  INSERT INTO public.chat_mentions (message_id, profile_id, conversation_id, thread_root_id, created_at, seen_at)
  SELECT NEW.id, d.pid, NEW.conversation_id, NEW.thread_root_id, NEW.created_at,
         CASE WHEN d.pid = NEW.author_id
                OR TG_OP = 'UPDATE'                                        -- an administrator's undo (above): seen already
                OR public._chat_blocked_either(d.pid, NEW.author_id)
                OR (NEW.thread_root_id IS NULL
                    AND EXISTS (SELECT 1 FROM public.chat_member_state st
                                 WHERE st.conversation_id = NEW.conversation_id AND st.profile_id = d.pid
                                   AND st.last_read_at >= NEW.created_at))
              THEN now() END
    FROM (SELECT DISTINCT (x ->> 'id')::uuid AS pid FROM jsonb_array_elements(NEW.mentions) x) d
   WHERE TG_OP = 'INSERT' OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = d.pid)  -- an undo never fails on an account gone since
  ON CONFLICT (message_id, profile_id) DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_after() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_mentions_rows_insert ON public.chat_messages;
CREATE TRIGGER chat_messages_mentions_rows_insert AFTER INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.mentions IS NOT NULL) EXECUTE FUNCTION public._chat_mentions_after();
DROP TRIGGER IF EXISTS chat_messages_mentions_rows_update ON public.chat_messages;
CREATE TRIGGER chat_messages_mentions_rows_update AFTER UPDATE ON public.chat_messages
  FOR EACH ROW WHEN (OLD.mentions IS DISTINCT FROM NEW.mentions) EXECUTE FUNCTION public._chat_mentions_after();

-- An erased account: "@Name" in the messages that tagged it becomes "@Deleted user" and its id leaves them. The row above
-- goes by cascade with the profile; this follows it into the message. (After an edit the id is already gone: nothing runs.)
-- A text with the erased person's tags replaced: {body, mentions}. The short label only when the long one would not fit
-- in a message (4000): nobody else's words are ever cut.
CREATE OR REPLACE FUNCTION public._chat_mentions_splice(p_body text, p_mentions jsonb, p_profile uuid, p_cap integer DEFAULT 4000)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
  v_x     jsonb;
  v_label text;
  v_body  text;
  v_list  jsonb;
  v_from  integer;
BEGIN
  FOREACH v_label IN ARRAY ARRAY['@Deleted user', '@…'] LOOP
    v_body := '';
    v_list := '[]'::jsonb;
    v_from := 0;
    FOR v_x IN SELECT x FROM jsonb_array_elements(p_mentions) x ORDER BY (x ->> 'at')::integer LOOP
      v_body := v_body || substr(p_body, v_from + 1, (v_x ->> 'at')::integer - v_from);
      v_from := (v_x ->> 'at')::integer + char_length(v_x ->> 'name') + 1;
      IF v_x ->> 'id' = p_profile::text THEN
        v_body := v_body || v_label;
      ELSE
        v_list := v_list || jsonb_set(v_x, '{at}', to_jsonb(char_length(v_body)));
        v_body := v_body || '@' || (v_x ->> 'name');
      END IF;
    END LOOP;
    v_body := v_body || substr(p_body, v_from + 1);
    EXIT WHEN char_length(v_body) <= p_cap;
  END LOOP;
  RETURN jsonb_build_object('body', v_body, 'mentions', v_list);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_splice(text, jsonb, uuid, integer) FROM PUBLIC, anon, authenticated;

-- A forwarded or clarified copy's tags, kept where no reader can see them (entry -1 = the copied words, n = thread reply n),
-- so erasing an account finds every copy that names the person, wherever it went and whatever happened to its source.
CREATE TABLE IF NOT EXISTS public.chat_copy_tags (
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  entry      integer NOT NULL,
  tags       jsonb NOT NULL,
  PRIMARY KEY (message_id, entry)
);
ALTER TABLE public.chat_copy_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_copy_tags FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS chat_copy_tags_tags ON public.chat_copy_tags USING gin (tags jsonb_path_ops);

-- Do the stored positions still point at "@Name" in this text? (A moderation notice or a redraw may have replaced it.)
CREATE OR REPLACE FUNCTION public._chat_mentions_fit(p_body text, p_tags jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT p_body IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_tags) x
     WHERE substr(p_body, (x ->> 'at')::integer + 1, char_length(x ->> 'name') + 1) IS DISTINCT FROM '@' || (x ->> 'name'));
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_fit(text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._chat_mentions_copy_tags()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_src  public.chat_messages;
  v_root uuid;
  v_tags jsonb;
BEGIN
  SELECT * INTO v_src FROM public.chat_messages m WHERE m.id = NEW.forwarded_from_message_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(NEW.forward_snapshot -> 'body') = 'string' THEN
    IF v_src.forward_snapshot IS NOT NULL THEN             -- a copy of a copy quotes the copy, never its note
      SELECT c.tags INTO v_tags FROM public.chat_copy_tags c WHERE c.message_id = v_src.id AND c.entry = -1;
    ELSIF EXISTS (SELECT 1 FROM public.report_removals r WHERE r.kind = 'chat_message' AND r.item_id = v_src.id) THEN
      -- hidden by an administrator: the copy shows the notice now, and the words on undo
      SELECT r.original -> 'mentions' INTO v_tags FROM public.report_removals r
       WHERE r.kind = 'chat_message' AND r.item_id = v_src.id;
    ELSIF v_src.body = NEW.forward_snapshot ->> 'body' THEN
      v_tags := v_src.mentions;
    END IF;
    IF jsonb_typeof(v_tags) = 'array' AND jsonb_array_length(v_tags) > 0 THEN
      INSERT INTO public.chat_copy_tags (message_id, entry, tags) VALUES (NEW.id, -1, v_tags);
    END IF;
  END IF;
  IF jsonb_typeof(NEW.forward_snapshot -> 'thread') = 'array' AND jsonb_typeof(v_src.forward_snapshot -> 'thread') = 'array' THEN
    -- a copy of a clarified thread: its replies' tags come from that copy, whatever happened to the replies since
    INSERT INTO public.chat_copy_tags (message_id, entry, tags)
    SELECT DISTINCT ON (t.n) NEW.id, (t.n - 1)::integer, c.tags
      FROM jsonb_array_elements(NEW.forward_snapshot -> 'thread') WITH ORDINALITY t(e, n)
      JOIN jsonb_array_elements(v_src.forward_snapshot -> 'thread') WITH ORDINALITY o(e, n) ON o.e = t.e
      JOIN public.chat_copy_tags c ON c.message_id = v_src.id AND c.entry = (o.n - 1)::integer
     ORDER BY t.n, abs(t.n - o.n)
    ON CONFLICT DO NOTHING;
  ELSIF jsonb_typeof(NEW.forward_snapshot -> 'thread') = 'array' THEN
    v_root := COALESCE(v_src.thread_root_id, v_src.id);
    INSERT INTO public.chat_copy_tags (message_id, entry, tags)
    SELECT NEW.id, (t.n - 1)::integer, q.mentions
      FROM jsonb_array_elements(NEW.forward_snapshot -> 'thread') WITH ORDINALITY t(e, n)
      CROSS JOIN LATERAL (
        -- a reply hidden by an administrator shows the notice here, and its words come back on undo
        SELECT COALESCE(x.mentions, rr.original -> 'mentions') AS mentions FROM public.chat_messages x
          LEFT JOIN public.report_removals rr ON rr.kind = 'chat_message' AND rr.item_id = x.id
         WHERE x.conversation_id = v_src.conversation_id AND (x.id = v_root OR x.thread_root_id = v_root)
           AND jsonb_typeof(COALESCE(x.mentions, rr.original -> 'mentions')) = 'array'
           AND (x.body = t.e ->> 'body' OR rr.item_id IS NOT NULL)
           AND x.created_at = (t.e ->> 'created_at')::timestamptz
           AND (NOT t.e ? 'author_ref' OR t.e ->> 'author_ref' = public._chat_author_ref(x.author_id))
         ORDER BY x.id LIMIT 1) q
     WHERE t.e ? 'created_at'
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_copy_tags() FROM PUBLIC, anon, authenticated;
-- an earlier draft of this change kept the tags inside the copy, where readers could see them (TEST only)
DROP TRIGGER IF EXISTS chat_messages_snapshot_tags ON public.chat_messages;
DROP FUNCTION IF EXISTS public._chat_mentions_snap_tags(), public._chat_mentions_forget_snap(jsonb, uuid),
  public._chat_mentions_unname(text, text[]), public._chat_mentions_unname_snap(jsonb, text[]), public._chat_mentions_unname_copies(uuid[], text[]);
DROP TRIGGER IF EXISTS chat_messages_copy_tags ON public.chat_messages;
CREATE TRIGGER chat_messages_copy_tags AFTER INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.forward_snapshot IS NOT NULL AND NEW.forwarded_from_message_id IS NOT NULL)
  EXECUTE FUNCTION public._chat_mentions_copy_tags();

CREATE OR REPLACE FUNCTION public._chat_mentions_forget()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_msg public.chat_messages;
  v_new jsonb;
BEGIN
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = OLD.message_id AND m.mentions @> jsonb_build_array(jsonb_build_object('id', OLD.profile_id))
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_new := public._chat_mentions_splice(v_msg.body, v_msg.mentions, OLD.profile_id);
  -- text and positions together: the BEFORE trigger leaves a write that sets `mentions` alone
  UPDATE public.chat_messages m SET body = v_new ->> 'body', mentions = NULLIF(v_new -> 'mentions', '[]'::jsonb) WHERE m.id = v_msg.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_forget() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_mentions_forget ON public.chat_mentions;
CREATE TRIGGER chat_mentions_forget AFTER DELETE ON public.chat_mentions
  FOR EACH ROW EXECUTE FUNCTION public._chat_mentions_forget();

-- An erased account also leaves every copy (its tags are kept above) and the original an administrator's removal keeps for
-- undo (P1763). Accepted (founder, 2026-12-17): the moderation records a reader never sees, a removed copy's kept base and
-- a report's evidence copy, keep the name.
CREATE OR REPLACE FUNCTION public._chat_mentions_forget_removed()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_one jsonb := jsonb_build_array(jsonb_build_object('id', OLD.id));
  v_msgs uuid[];
  v_new  jsonb;
  v_txt  text;
  v_path text[];
  r      record;
BEGIN
  -- P1632's Clarify keeps the split text of its owner's message for 30 days and shows it on the owner's story screens. The erasure changes
  -- the words of every message that tagged this person, so that text ends as it does when the message is deleted (P1632's own
  -- _clarify_source_expire_on_delete): every reader refuses an expired source, the hourly job removes it, and a new run splits the new words.
  -- the messages first, then their sources: the order a deletion takes them in (_clarify_source_expire_on_delete), so the two never deadlock
  -- The messages that tag the person now, and those an administrator removed while they did (the tag waits in the kept original).
  v_msgs := ARRAY(SELECT cm.message_id FROM public.chat_mentions cm WHERE cm.profile_id = OLD.id
                  UNION SELECT x.item_id FROM public.report_removals x WHERE x.kind = 'chat_message' AND x.original -> 'mentions' @> v_one);
  PERFORM m.id FROM public.chat_messages m WHERE m.id = ANY (v_msgs) ORDER BY m.id FOR UPDATE;
  UPDATE public.clarify_sources s SET expires_at = now() - interval '1 second'
   WHERE s.expires_at > now() AND s.message_id = ANY (v_msgs);
  -- every copy that names this person, in its words or in a thread reply it holds
  FOR r IN SELECT c.message_id, c.entry, c.tags FROM public.chat_copy_tags c WHERE c.tags @> v_one FOR UPDATE LOOP
    v_path := CASE WHEN r.entry < 0 THEN ARRAY['body'] ELSE ARRAY['thread', r.entry::text, 'body'] END;
    -- the copy is locked first, so an administrator's undo cannot land between reading it and its kept base
    SELECT m.forward_snapshot #>> v_path INTO v_txt FROM public.chat_messages m WHERE m.id = r.message_id FOR UPDATE;
    IF public._chat_mentions_fit(v_txt, r.tags) THEN
      v_new := public._chat_mentions_splice(v_txt, r.tags, OLD.id, 2147483647);
      UPDATE public.chat_messages m SET forward_snapshot = jsonb_set(m.forward_snapshot, v_path, v_new -> 'body')
       WHERE m.id = r.message_id;
      v_new := v_new -> 'mentions';
    ELSE
      -- the copy shows a removal notice: its words wait in the kept base for an undo, and are cut there
      SELECT f.base #>> v_path INTO v_txt FROM public.report_removed_forwards f WHERE f.message_id = r.message_id;
      IF public._chat_mentions_fit(v_txt, r.tags) THEN
        v_new := public._chat_mentions_splice(v_txt, r.tags, OLD.id, 2147483647);
        UPDATE public.report_removed_forwards f SET base = jsonb_set(f.base, v_path, v_new -> 'body') WHERE f.message_id = r.message_id;
        v_new := v_new -> 'mentions';
      ELSE
        SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_new FROM jsonb_array_elements(r.tags) x WHERE x ->> 'id' <> OLD.id::text;
      END IF;
    END IF;
    IF jsonb_array_length(v_new) = 0 THEN
      DELETE FROM public.chat_copy_tags c WHERE c.message_id = r.message_id AND c.entry = r.entry;
    ELSE
      UPDATE public.chat_copy_tags c SET tags = v_new WHERE c.message_id = r.message_id AND c.entry = r.entry;
    END IF;
  END LOOP;
  -- a message an administrator removed keeps its words and tags for undo
  FOR r IN SELECT x.item_id, x.original FROM public.report_removals x
            WHERE x.kind = 'chat_message' AND x.original -> 'mentions' @> v_one FOR UPDATE LOOP
    IF public._chat_mentions_fit(r.original #>> '{row,body}', r.original -> 'mentions') THEN
      v_new := public._chat_mentions_splice(r.original #>> '{row,body}', r.original -> 'mentions', OLD.id);
    ELSE
      v_new := jsonb_build_object('body', r.original #>> '{row,body}', 'mentions', (
        SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(r.original -> 'mentions') x WHERE x ->> 'id' <> OLD.id::text));
    END IF;
    UPDATE public.report_removals x
       SET original = jsonb_set(x.original, '{row,body}', v_new -> 'body') || jsonb_build_object('mentions', v_new -> 'mentions')
     WHERE x.kind = 'chat_message' AND x.item_id = r.item_id;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_forget_removed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS profiles_forget_removed_mentions ON public.profiles;
CREATE TRIGGER profiles_forget_removed_mentions BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._chat_mentions_forget_removed();

-- Reading the chat sees the tags in its main messages, on whichever path the read marker moves (mark_chat_read, or your
-- own send). A tag inside a thread stays until the thread is opened.
CREATE OR REPLACE FUNCTION public._chat_mentions_seen_by_read()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_mentions cm SET seen_at = now()
   WHERE cm.profile_id = NEW.profile_id AND cm.conversation_id = NEW.conversation_id
     AND cm.seen_at IS NULL AND cm.thread_root_id IS NULL AND cm.created_at <= NEW.last_read_at;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_seen_by_read() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_member_state_sees_mentions ON public.chat_member_state;
CREATE TRIGGER chat_member_state_sees_mentions AFTER INSERT OR UPDATE ON public.chat_member_state
  FOR EACH ROW WHEN (NEW.last_read_at IS NOT NULL) EXECUTE FUNCTION public._chat_mentions_seen_by_read();

-- Opening a thread sees the tags in it, up to the newest reply shown. With no thread it sees every tag inside this chat's
-- threads ("Mark as read" on the chat). Only ever the caller's own rows.
CREATE OR REPLACE FUNCTION public.mark_thread_mentions_seen(
  p_conversation uuid, p_thread_root uuid DEFAULT NULL, p_through_message uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_at  timestamptz := clock_timestamp();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation, v_uid) IS NULL THEN
    RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
  END IF;
  IF p_through_message IS NOT NULL THEN
    SELECT m.created_at INTO v_at FROM public.chat_messages m
     WHERE m.id = p_through_message AND m.conversation_id = p_conversation;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.chat_mentions cm SET seen_at = now()
   WHERE cm.profile_id = v_uid AND cm.conversation_id = p_conversation AND cm.seen_at IS NULL
     AND cm.thread_root_id IS NOT NULL AND (p_thread_root IS NULL OR cm.thread_root_id = p_thread_root)
     AND cm.created_at <= v_at;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_thread_mentions_seen(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_thread_mentions_seen(uuid, uuid, uuid) TO authenticated;

-- ============================================================================
-- Alerts: a tag is one more reason in P1810's rule, for email and push alike
-- ============================================================================
-- 20261209101815's body plus the circle branch.
CREATE OR REPLACE FUNCTION public._message_alert_joined_at(p_conversation uuid, p_uid uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE c.kind
    WHEN 'dm' THEN
      CASE WHEN p_uid IS NOT NULL AND (c.dm_user_a = p_uid OR c.dm_user_b = p_uid)
           THEN '-infinity'::timestamptz END
    WHEN 'group' THEN
      (SELECT m.accepted_at FROM public.membership m
        WHERE m.org_id = c.org_id AND m.user_id = p_uid)
    WHEN 'event' THEN
      (SELECT CASE
                WHEN e.host_id = p_uid THEN '-infinity'::timestamptz
                ELSE (SELECT r.rsvped_at FROM public.event_rsvps r
                       WHERE r.event_id = e.id AND r.profile_id = p_uid
                         AND r.rsvped_at <= e.datetime + public.event_grace_interval())
              END
         FROM public.events e WHERE e.id = c.event_id)
    WHEN 'circle' THEN -- P1521: custom groups and meetings, for tags only (see the rule)
      (SELECT cm.joined_at FROM public.chat_circle_members cm
        WHERE cm.conversation_id = c.id AND cm.profile_id = p_uid AND cm.left_at IS NULL)
  END
  FROM public.chat_conversations c
  WHERE c.id = p_conversation;
$$;
REVOKE ALL ON FUNCTION public._message_alert_joined_at(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 20261214161348's body; changed lines are marked P1521.
CREATE OR REPLACE FUNCTION public._message_alert_candidates(
  p_channel text, p_now timestamptz, p_profile uuid DEFAULT NULL)
RETURNS TABLE (
  profile_id      uuid,
  message_id      uuid,
  conversation_id uuid,
  created_at      timestamptz,
  trigger         text,
  personal        boolean,
  fast_event      uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s          public.message_alert_settings;
  v_push     boolean := p_channel = 'push';
  v_since    timestamptz;  -- nothing older than the channel's own start stamp
  v_lookback interval;
  v_chatter  interval;     -- how long before an event's start its plain chat messages alert
BEGIN
  IF p_channel IS NULL OR p_channel NOT IN ('email', 'push') THEN
    RAISE EXCEPTION 'message alerts: unknown channel %', p_channel USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  v_since    := CASE WHEN v_push THEN s.push_since ELSE s.alerts_since END;
  v_lookback := CASE WHEN v_push THEN make_interval(mins => s.push_lookback_minutes) ELSE make_interval(days => s.lookback_days) END;
  v_chatter  := CASE WHEN v_push THEN make_interval(hours => s.push_event_hours) ELSE make_interval(days => s.chatter_days_before) END;

  RETURN QUERY
  WITH msgs AS (
    SELECT m.id, m.conversation_id AS cid, m.author_id, m.created_at AS mat, m.reply_to_id, m.thread_root_id,
           c.kind AS ckind, c.event_id AS cev, c.dm_user_a, c.dm_user_b
      FROM public.chat_messages m
      JOIN public.chat_conversations c ON c.id = m.conversation_id
     WHERE m.created_at >  p_now - v_lookback
       AND m.created_at >= COALESCE(v_since, 'infinity'::timestamptz)
       AND m.created_at <= p_now
       AND m.deleted_at IS NULL
       AND m.author_id IS NOT NULL
       AND m.system_kind IS NULL          -- calls, round roots, listening rounds: never alerts
       AND NOT m.is_transcription         -- transcribed speech posted during an event
       AND c.kind IN ('dm', 'group', 'event', 'circle') -- P1521: circle, for the tag branch only
  ),
  pairs AS (
    -- a direct message: the other participant
    SELECT x.id, x.cid, x.mat, x.author_id,
           CASE WHEN x.author_id = x.dm_user_a THEN x.dm_user_b ELSE x.dm_user_a END AS rcpt,
           'direct'::text AS trig, 1 AS prio
      FROM msgs x WHERE x.ckind = 'dm'
    UNION ALL
    -- P1521: a tag, until it is seen (yourself and a blocked pair are born seen)
    SELECT x.id, x.cid, x.mat, x.author_id, cm.profile_id, 'mention', 2
      FROM msgs x JOIN public.chat_mentions cm ON cm.message_id = x.id AND cm.seen_at IS NULL
     WHERE x.ckind IN ('group', 'event', 'circle')
    UNION ALL
    -- a reply to your message
    SELECT x.id, x.cid, x.mat, x.author_id, p.author_id, 'reply', 3 -- P1521: after a tag
      FROM msgs x JOIN public.chat_messages p ON p.id = x.reply_to_id
     WHERE x.ckind IN ('group', 'event') -- P1521: as before; a custom group's replies alert nobody
       AND p.author_id IS NOT NULL
    UNION ALL
    -- a message in a thread whose root is yours
    SELECT x.id, x.cid, x.mat, x.author_id, r.author_id, 'reply', 3 -- P1521: after a tag
      FROM msgs x JOIN public.chat_messages r ON r.id = x.thread_root_id
     WHERE x.ckind IN ('group', 'event') -- P1521: as before; a custom group's replies alert nobody
       AND r.author_id IS NOT NULL
    UNION ALL
    -- chatter: new messages in an event chat, inside the chatter window
    -- (7 days for email, the 24-hour event window for push, until the grace window ends)
    SELECT x.id, x.cid, x.mat, x.author_id, mem.uid, 'chatter', 4
      FROM msgs x
      JOIN public.events e ON e.id = x.cev
      CROSS JOIN LATERAL (
        SELECT e.host_id AS uid
        UNION
        SELECT r.profile_id FROM public.event_rsvps r WHERE r.event_id = e.id
      ) mem
     WHERE x.ckind = 'event'
       AND e.status IS DISTINCT FROM 'cancelled'
       AND x.mat >= e.datetime - v_chatter
       AND x.mat <= e.datetime + public.event_grace_interval()
  ),
  best AS (
    SELECT DISTINCT ON (pr.id, pr.rcpt) pr.*
      FROM pairs pr
     WHERE pr.rcpt IS NOT NULL AND pr.rcpt <> pr.author_id
       AND (p_profile IS NULL OR pr.rcpt = p_profile)
       -- push: only people with a registered browser, before the per-row checks below
       AND (NOT v_push OR EXISTS (SELECT 1 FROM public.push_registrations pg
                                   WHERE pg.user_id = pr.rcpt AND pg.kind = 'webpush'))
     ORDER BY pr.id, pr.rcpt, pr.prio
  )
  SELECT b.rcpt, b.id, b.cid, b.mat, b.trig, (b.trig <> 'chatter'),
         CASE WHEN b.trig = 'chatter' OR v_push THEN NULL ELSE (
           SELECT e.id
             FROM public.events e
            WHERE e.status IS DISTINCT FROM 'cancelled'
              AND p_now >= e.datetime - make_interval(hours => s.fast_hours_before)
              AND p_now <= e.datetime + public.event_grace_interval()
              AND public._message_alert_event_participant(e.id, b.rcpt)
              AND (e.id = (SELECT c2.event_id FROM public.chat_conversations c2 WHERE c2.id = b.cid)
                   OR ((SELECT c3.kind FROM public.chat_conversations c3 WHERE c3.id = b.cid) = 'dm'
                       AND public._message_alert_event_participant(e.id, b.author_id)))
            ORDER BY e.datetime, e.id
            LIMIT 1) END
    FROM best b
    JOIN public.profiles pf ON pf.id = b.rcpt AND (v_push OR pf.email IS NOT NULL)
    LEFT JOIN public.chat_member_state st ON st.conversation_id = b.cid AND st.profile_id = b.rcpt
   WHERE -- can read it at all, and it was written after they joined
         public._chat_access_since(b.cid, b.rcpt) IS NOT NULL
     AND b.mat >= public._chat_access_since(b.cid, b.rcpt)
     AND public._message_alert_joined_at(b.cid, b.rcpt) IS NOT NULL
     AND b.mat >= public._message_alert_joined_at(b.cid, b.rcpt)
     -- a blocked pair, either direction
     AND NOT public._chat_blocked_either(b.rcpt, b.author_id)
     -- unread, not archived
     -- P1521: a tag inside a thread stays unread until the thread is opened (chat_mentions.seen_at, checked above)
     AND (b.trig = 'mention' OR (b.mat > COALESCE(st.last_read_at, '-infinity'::timestamptz)
          -- a tag they have seen does not come back as a reply or as event chatter
          AND NOT EXISTS (SELECT 1 FROM public.chat_mentions sm
                           WHERE sm.message_id = b.id AND sm.profile_id = b.rcpt AND sm.seen_at IS NOT NULL)))
     AND NOT COALESCE(st.archived, false)
     -- not muted (every channel)
     AND NOT EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
                      WHERE mu.profile_id = b.rcpt AND mu.conversation_id = b.cid)
     -- the channel is on for them: email has P1815's stop for 'messages'; push has the browser's own permission
     AND (v_push OR NOT EXISTS (SELECT 1 FROM public.email_kind_stops ks
                                 WHERE ks.profile_id = b.rcpt AND ks.preference = 'messages'))
     -- never listed before on this channel
     AND CASE WHEN v_push
              THEN NOT EXISTS (SELECT 1 FROM public.message_push_items pi
                                WHERE pi.profile_id = b.rcpt AND pi.message_id = b.id)
              ELSE NOT EXISTS (SELECT 1 FROM public.message_alert_items it
                                WHERE it.profile_id = b.rcpt AND it.message_id = b.id) END;
END;
$$;
REVOKE ALL ON FUNCTION public._message_alert_candidates(text, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

-- 20261209101815's body; the changed lines are marked P1521.
CREATE OR REPLACE FUNCTION public.message_alert_email_items_live(p_email uuid)
RETURNS TABLE (
  message_id        uuid,
  conversation_id   uuid,
  conversation_kind text,
  conversation_title text,
  event_title       text,
  dm_other_name     text,
  author_id         uuid,
  author_name       text,
  trigger           text,
  created_at        timestamptz,
  body              text,
  message_kind      text,
  forward_body      text,
  attachment_kind   text,
  is_voice          boolean,
  -- false for a direct message in a 1:1 where the recipient has never written: the email then names
  -- the sender but not the text (a new 1:1 cannot carry someone's words to a stranger)
  recipient_wrote_here boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT m.id, c.id, c.kind, c.title, e.title,
         CASE WHEN c.kind = 'dm' THEN ap.name END,
         m.author_id, ap.name, it.trigger, m.created_at,
         m.body, m.kind, m.forward_snapshot ->> 'body', m.attachment_kind,
         (m.audio_duration_ms IS NOT NULL),
         (c.kind <> 'dm' OR EXISTS (SELECT 1 FROM public.chat_messages mine
                                     WHERE mine.conversation_id = c.id AND mine.author_id = it.profile_id))
    FROM public.message_alert_items it
    JOIN public.message_alert_emails em ON em.id = it.email_id
    JOIN public.chat_messages m ON m.id = it.message_id
    JOIN public.chat_conversations c ON c.id = m.conversation_id
    LEFT JOIN public.events e ON e.id = c.event_id
    LEFT JOIN public.profiles ap ON ap.id = m.author_id
    LEFT JOIN public.chat_member_state st ON st.conversation_id = c.id AND st.profile_id = it.profile_id
   WHERE it.email_id = p_email
     AND m.deleted_at IS NULL
     AND m.author_id IS NOT NULL
     -- P1521: a tag is unread until it is seen; anything else until the chat is read
     AND CASE WHEN it.trigger = 'mention'
              THEN EXISTS (SELECT 1 FROM public.chat_mentions cm
                            WHERE cm.message_id = m.id AND cm.profile_id = it.profile_id AND cm.seen_at IS NULL)
              ELSE m.created_at > COALESCE(st.last_read_at, '-infinity'::timestamptz)
                   AND NOT EXISTS (SELECT 1 FROM public.chat_mentions cm
                                    WHERE cm.message_id = m.id AND cm.profile_id = it.profile_id AND cm.seen_at IS NOT NULL) END
     AND NOT COALESCE(st.archived, false)
     AND NOT EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
                      WHERE mu.profile_id = it.profile_id AND mu.conversation_id = c.id)
     AND public._chat_access_since(c.id, it.profile_id) IS NOT NULL
     AND m.created_at >= public._chat_access_since(c.id, it.profile_id)
     AND public._message_alert_joined_at(c.id, it.profile_id) IS NOT NULL
     AND m.created_at >= public._message_alert_joined_at(c.id, it.profile_id)
     AND NOT public._chat_blocked_either(it.profile_id, m.author_id)
   ORDER BY m.created_at, m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alert_email_items_live(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_email_items_live(uuid) TO service_role;

-- P1632's story screen: the tick list read the lines of a source without asking whether it had expired, so text an erasure (above) or a
-- deletion (_clarify_source_expire_on_delete) had ended stayed on screen until the hourly job ran. Diffed against
-- 20261204130011_p1632_guess_sweep_card_refusal.sql: one join added to the tick-list query; nothing else changed. Client-safe: same answer shape.
CREATE OR REPLACE FUNCTION public._clarify_draft_story_json(p_d public.clarify_drafts, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ps     jsonb := public._clarify_partner_state(p_d);
  v_gone   boolean := COALESCE((v_ps ->> 'has')::boolean AND (v_ps ->> 'gone')::boolean, false);
  v_src    public.clarify_sources;
  v_cited  jsonb;
  v_ticks  jsonb := NULL;
  v_two    boolean := false;
  v_tochat boolean := false; -- P1632 r20
BEGIN
  IF p_d.source_file_id IS NOT NULL THEN
    SELECT s.* INTO v_src FROM public.clarify_sources s WHERE s.id = p_d.source_file_id AND s.owner_id = p_uid AND s.expires_at > now();
  END IF;
  IF p_d.kind = 'story' AND p_d.state = 'done' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'text', c.t) ORDER BY c.o), '[]'::jsonb) INTO v_cited
      FROM (SELECT x.id, x.o, CASE WHEN x.id = 'instruction' THEN public._clarify_reply_words(p_d) -- P1632 r1: the typed answer
                                   ELSE COALESCE(public._clarify_line_text(x.id, p_uid, p_d), -- P1632 r1: or an earlier correction
                                                 (SELECT public._clarify_reply_words(e) FROM public.clarify_drafts e WHERE e.id::text = x.id AND e.owner_id = p_uid AND e.thread_root_id = p_d.thread_root_id AND e.kind = 'story')) END AS t -- P1632 r1
              FROM unnest(p_d.cited_line_ids) WITH ORDINALITY AS x(id, o)) c WHERE c.t IS NOT NULL; -- P1632 r1
  END IF;
  IF p_d.state = 'ticks' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n), '[]'::jsonb) INTO v_ticks
      FROM public.clarify_source_lines l
      JOIN public.clarify_sources s ON s.id = l.source_id AND s.expires_at > now() -- P1521: an expired source shows no lines, as every other reader already refuses it
     WHERE l.id = ANY (p_d.plan_lines) AND l.owner_id = p_uid;
    IF v_ticks = '[]'::jsonb THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(public._clarify_row_text(m), 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_ticks
        FROM public.chat_messages m WHERE m.id = ANY (p_d.plan_lines) AND public._clarify_owner_line_ok(m, p_uid);
    END IF;
  END IF;
  IF cardinality(p_d.ticked_line_ids) > 0 THEN
    v_two := EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.ticked_line_ids) AND l.speaker IS NOT NULL GROUP BY l.source_id HAVING count(DISTINCT l.speaker) > 1); -- P1632 r1: inside one source
  END IF;
  -- P1632 r20 (decision 31): a story draft of a thread started from a live chat card publishes to that chat
  v_tochat := p_d.kind = 'story' AND CASE WHEN p_d.published_story_id IS NOT NULL -- P1632 r22 (decision 33): a published story says "This chat" while it is bound to a card, live or not
                                          THEN EXISTS (SELECT 1 FROM public.point_chat_stories b WHERE b.story_id = p_d.published_story_id)
                                          ELSE EXISTS (SELECT 1 FROM public.clarify_thread_starts t -- P1632 r22: unpublished: the answer Publish will give (the card is live and readable)
                                                        WHERE t.root_id = p_d.thread_root_id AND t.owner_id = p_uid AND t.card_message_id IS NOT NULL
                                                          AND public._clarify_card_ok(t.card_message_id, p_d.link_point_id, p_uid)) END; -- P1632 r22
  RETURN jsonb_build_object(
    'to_chat', v_tochat, -- P1632 r20
    'kind', p_d.kind, 'story_text', p_d.story_text, 'story_tags', to_jsonb(p_d.story_tags), 'reply_text', public._clarify_reply_words(p_d), -- P1632 r1
    'link_point_id', p_d.link_point_id, 'link_story_id', p_d.link_story_id, 'doc_id', p_d.doc_id,
    'published_story_id', p_d.published_story_id, 'story_published', p_d.story_published_at IS NOT NULL,
    'partner_gone', v_gone OR p_d.partner_lost, 'visibility_locked', p_d.visibility_locked AND NOT v_gone,
    'visibility', CASE WHEN p_d.visibility_locked AND v_gone THEN 'private'
                       -- P1632 r1: what clarify_story_publish will require now. A point needs none of this: its partner is a story, and a story's visibility never changes
                       WHEN p_d.kind = 'story' AND p_d.story_published_at IS NULL AND (p_d.visibility_locked OR p_d.link_point_id IS NOT NULL) THEN COALESCE(v_ps ->> 'vis', p_d.visibility) -- P1632 r1
                       ELSE p_d.visibility END,
    'story_plan', p_d.story_plan, 'offer_state', p_d.offer_state, 'offer_kind', p_d.offer_kind,
    'is_latest_story', CASE WHEN p_d.kind = 'story' THEN public._clarify_story_is_latest(p_d) END,
    'cited_lines', v_cited, 'tick_lines', v_ticks, 'ticked_line_ids', to_jsonb(p_d.ticked_line_ids), 'two_labels', v_two,
    'source', CASE WHEN v_src.id IS NOT NULL THEN jsonb_build_object('id', v_src.id, 'kind', v_src.kind, 'name', v_src.name, 'mode', v_src.mode, 'cut', v_src.cut,
                                                                     'chars_kept', v_src.chars_kept, 'chars_total', v_src.chars_total) END);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_story_json(public.clarify_drafts, uuid) FROM PUBLIC, anon, authenticated;

-- P1632's lines were readable by their owner straight from the table until the hourly job removed an expired source's rows. The owner's
-- read now refuses an expired source too, as every function reading them does. (ALTER, not DROP and CREATE: the rule is replaced in place.)
ALTER POLICY clarify_source_lines_select ON public.clarify_source_lines
  USING (owner_id = (SELECT auth.uid())
         AND EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = clarify_source_lines.source_id AND s.expires_at > now()));
