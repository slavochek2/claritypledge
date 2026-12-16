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
  v_scan  integer;
  v_next  text;
BEGIN
  IF NEW.body IS NULL OR NEW.deleted_at IS NOT NULL THEN
    NEW.mentions := NULL;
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
    IF v_name IS NOT NULL THEN
      v_list := v_list || jsonb_build_object('id', v_id, 'name', v_name, 'at', char_length(v_out));
      IF NOT v_id = ANY (v_ids) THEN v_ids := v_ids || v_id; END IF;
    END IF;
    v_out := v_out || '@' || COALESCE(v_name, v_m[2]);
  END LOOP;
  NEW.body := v_out || v_rest;
  -- A hand-made token inside a token would leave one behind: such a message is plain words and tags nobody.
  IF NEW.body ~ c_token THEN
    WHILE NEW.body ~ c_token LOOP
      NEW.body := regexp_replace(NEW.body, c_token, '@\2', 'g');
    END LOOP;
    v_list := '[]'::jsonb;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_list := '[]'::jsonb;
    FOR v_old IN SELECT x FROM jsonb_array_elements(COALESCE(OLD.mentions, '[]'::jsonb)) WITH ORDINALITY t(x, n) ORDER BY n LOOP
      v_tok := '@' || (v_old ->> 'name');
      v_scan := v_from;
      LOOP
        v_pos := position(v_tok IN substr(NEW.body, v_scan));
        EXIT WHEN v_pos = 0;
        v_pos := v_scan + v_pos - 1;                                   -- 1-based position in the new text
        v_next := substr(NEW.body, v_pos + char_length(v_tok));
        -- "@Ann" does not survive as "@Anna", nor as another tagged person's "@Ann Lee"
        EXIT WHEN v_next !~ '^[[:alnum:]]'
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.mentions) o
                               WHERE char_length(o ->> 'name') > char_length(v_old ->> 'name')
                                 AND starts_with(substr(NEW.body, v_pos), '@' || (o ->> 'name'))
                                 AND substr(NEW.body, v_pos + char_length(o ->> 'name') + 1) !~ '^[[:alnum:]]');
        v_scan := v_pos + 1;
      END LOOP;
      IF v_pos > 0 THEN
        v_list := v_list || jsonb_build_object('id', v_old ->> 'id', 'name', v_old ->> 'name', 'at', v_pos - 1);
        v_from := v_pos + char_length(v_tok);
      END IF;
    END LOOP;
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
  FOR EACH ROW WHEN (OLD.mentions IS NOT NULL OR (NEW.body IS DISTINCT FROM OLD.body AND NEW.body LIKE '%<@%'))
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
    RETURN NULL;
  END IF;
  -- Born seen: yourself, a blocked pair (neither side is told), and a main message the person's read marker already covers.
  INSERT INTO public.chat_mentions (message_id, profile_id, conversation_id, thread_root_id, created_at, seen_at)
  SELECT NEW.id, d.pid, NEW.conversation_id, NEW.thread_root_id, NEW.created_at,
         CASE WHEN d.pid = NEW.author_id
                OR public._chat_blocked_either(d.pid, NEW.author_id)
                OR (NEW.thread_root_id IS NULL
                    AND EXISTS (SELECT 1 FROM public.chat_member_state st
                                 WHERE st.conversation_id = NEW.conversation_id AND st.profile_id = d.pid
                                   AND st.last_read_at >= NEW.created_at))
              THEN now() END
    FROM (SELECT DISTINCT (x ->> 'id')::uuid AS pid FROM jsonb_array_elements(NEW.mentions) x) d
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
CREATE OR REPLACE FUNCTION public._chat_mentions_forget()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_msg   public.chat_messages;
  v_x     jsonb;
  v_label text;
  v_body  text;
  v_list  jsonb;
  v_from  integer;
BEGIN
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = OLD.message_id AND m.mentions @> jsonb_build_array(jsonb_build_object('id', OLD.profile_id))
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- The short label only when the long one would not fit: nobody else's words are ever cut.
  FOREACH v_label IN ARRAY ARRAY['@Deleted user', '@…'] LOOP
    v_body := '';
    v_list := '[]'::jsonb;
    v_from := 0;
    FOR v_x IN SELECT x FROM jsonb_array_elements(v_msg.mentions) x ORDER BY (x ->> 'at')::integer LOOP
      v_body := v_body || substr(v_msg.body, v_from + 1, (v_x ->> 'at')::integer - v_from);
      v_from := (v_x ->> 'at')::integer + char_length(v_x ->> 'name') + 1;
      IF v_x ->> 'id' = OLD.profile_id::text THEN
        v_body := v_body || v_label;
      ELSE
        v_list := v_list || jsonb_set(v_x, '{at}', to_jsonb(char_length(v_body)));
        v_body := v_body || '@' || (v_x ->> 'name');
      END IF;
    END LOOP;
    v_body := v_body || substr(v_msg.body, v_from + 1);
    EXIT WHEN char_length(v_body) <= 4000;
  END LOOP;
  -- text and positions together: the BEFORE trigger leaves a write that sets `mentions` alone
  UPDATE public.chat_messages m SET body = v_body, mentions = NULLIF(v_list, '[]'::jsonb) WHERE m.id = v_msg.id;
  -- forwarded or clarified copies of those same words, and forwards of those
  WITH RECURSIVE copies AS (
    SELECT m.id FROM public.chat_messages m
     WHERE m.forwarded_from_message_id = v_msg.id AND m.forward_snapshot ->> 'body' = v_msg.body
    UNION
    SELECT m.id FROM public.chat_messages m JOIN copies c ON m.forwarded_from_message_id = c.id
     WHERE m.forward_snapshot ->> 'body' = v_msg.body
  )
  UPDATE public.chat_messages m SET forward_snapshot = jsonb_set(m.forward_snapshot, '{body}', to_jsonb(v_body))
    FROM copies c WHERE m.id = c.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_mentions_forget() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chat_mentions_forget ON public.chat_mentions;
CREATE TRIGGER chat_mentions_forget AFTER DELETE ON public.chat_mentions
  FOR EACH ROW EXECUTE FUNCTION public._chat_mentions_forget();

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
