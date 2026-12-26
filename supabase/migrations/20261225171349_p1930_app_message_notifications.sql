-- P1930: message notifications in the Android app.
--
-- diffed against: 20261214161348_p1812_phone_alerts.sql (register_push_token, _chat_call_push_tokens, message_push_claim),
--   20261216140902_p1521_chat_mentions.sql (_message_alert_candidates)
-- client-safe: register_push_token gains two parameters with defaults, so the three-argument call of pages and apps already
--   open keeps working and means what it meant: this phone rings and takes no messages.
--
-- A phone says what it can do: rings (receive calls on, notifications on, full-screen alert allowed) and messages (this app
-- version shows them, and Android allows it). Calls go to the first kind only, messages to the second only. No phone
-- reports messages until an app version that carries P1930 is installed, so this file alone sends nothing new.
-- KILL SWITCH: P1812's message_alert_settings.push_enabled covers these pushes too.

ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS rings boolean NOT NULL DEFAULT true;
ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS messages boolean NOT NULL DEFAULT false;
-- a browser's row never claims an app's abilities (rings keeps its default there and is read for phones only)
ALTER TABLE public.push_registrations DROP CONSTRAINT IF EXISTS push_registrations_messages_check;
ALTER TABLE public.push_registrations ADD CONSTRAINT push_registrations_messages_check
  CHECK ((kind = 'fcm' AND (rings OR messages)) OR (kind <> 'fcm' AND NOT messages));

-- One function, not an overload: with both, the three-argument call would be ambiguous.
DROP FUNCTION IF EXISTS public.register_push_token(text, text, text);
CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_shell text, p_app_version text DEFAULT NULL,
  p_rings boolean DEFAULT true, p_messages boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_session uuid := NULLIF((SELECT auth.jwt()) ->> 'session_id', '')::uuid;
BEGIN
  IF v_uid IS NULL OR v_session IS NULL OR COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'push: not authenticated' USING ERRCODE = '42501';
  END IF;
  -- F1: one registration per account at a time, so two at once cannot both keep 9 others and leave 11.
  -- F3: taken before the session check, so a call that waited here sees a sign-out that happened while it waited.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1738.push_registrations:' || v_uid::text, 0));
  -- An access token outlives a sign-out until it expires; a session that is gone may not register.
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = v_session AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'push: session ended' USING ERRCODE = '42501';
  END IF;
  -- Postgres caps a regex repeat count at 255, so the length bound is a separate test.
  IF p_token IS NULL OR length(p_token) NOT BETWEEN 20 AND 1024 OR p_token !~ '^[A-Za-z0-9_:.-]+$' THEN
    RAISE EXCEPTION 'push: bad token' USING ERRCODE = '22023';
  END IF;
  IF p_shell IS NULL OR p_shell NOT IN ('twa', 'capacitor') THEN
    RAISE EXCEPTION 'push: bad shell' USING ERRCODE = '22023';
  END IF;
  IF p_app_version IS NOT NULL AND p_app_version !~ '^[0-9]+(\.[0-9]+){0,3}$' THEN
    RAISE EXCEPTION 'push: bad app version' USING ERRCODE = '22023';
  END IF;

  IF p_rings IS NULL OR p_messages IS NULL OR NOT (p_rings OR p_messages) THEN
    RAISE EXCEPTION 'push: a phone must take calls or messages' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.push_registrations AS r (token, user_id, session_id, shell, app_version, rings, messages)
  VALUES (p_token, v_uid, v_session, p_shell, p_app_version, p_rings, p_messages)
  ON CONFLICT (token) DO UPDATE
    SET created_at = CASE WHEN r.user_id = EXCLUDED.user_id THEN r.created_at ELSE now() END,
        user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        shell = EXCLUDED.shell,
        app_version = EXCLUDED.app_version,
        rings = EXCLUDED.rings,
        messages = EXCLUDED.messages,
        updated_at = now();

  -- R6: drop this account's phones whose session has ended.
  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now()));
  -- R3: keep this phone and the account's 9 other most recently registered phones.
  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND r.kind = 'fcm'
     AND r.token <> p_token
     AND r.token NOT IN (SELECT k.token FROM public.push_registrations k
                          WHERE k.user_id = v_uid AND k.kind = 'fcm' AND k.token <> p_token
                          ORDER BY k.updated_at DESC, k.token
                          LIMIT 9);
END;
$$;
REVOKE ALL ON FUNCTION public.register_push_token(text, text, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text, boolean, boolean) TO authenticated;

-- Phones to ring. P1930: only those that can. A phone that takes only messages is not rung, and does not keep the call
-- notice from the person's Android browser (_chat_call_push_browsers counts this list).
CREATE OR REPLACE FUNCTION public._chat_call_push_tokens(p_user uuid)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tokens text[];
BEGIN
  DELETE FROM public.push_registrations r
   WHERE r.user_id = p_user
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  SELECT COALESCE(array_agg(r.token ORDER BY r.updated_at DESC), '{}') INTO v_tokens
    FROM public.push_registrations r
   WHERE r.user_id = p_user AND r.kind = 'fcm' AND r.rings
     AND EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  RETURN v_tokens;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_push_tokens(uuid) FROM PUBLIC, anon, authenticated;

-- Phones to send messages to: the same live-session rule.
CREATE OR REPLACE FUNCTION public._push_message_phones(p_user uuid)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tokens text[];
BEGIN
  DELETE FROM public.push_registrations r
   WHERE r.user_id = p_user
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  SELECT COALESCE(array_agg(r.token ORDER BY r.updated_at DESC), '{}') INTO v_tokens
    FROM public.push_registrations r
   WHERE r.user_id = p_user AND r.kind = 'fcm' AND r.messages
     AND EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  RETURN v_tokens;
END;
$$;
REVOKE ALL ON FUNCTION public._push_message_phones(uuid) FROM PUBLIC, anon, authenticated;

-- 20261216140902's body; the changed line is marked P1930.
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
       -- push: only people with a registered browser or (P1930) an app that takes messages, before the per-row checks below
       AND (NOT v_push OR EXISTS (SELECT 1 FROM public.push_registrations pg
                                   WHERE pg.user_id = pr.rcpt AND (pg.kind = 'webpush' OR pg.messages)))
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

-- 20261214161348's body; the changed lines are marked P1930 ('for' and 'phones' are new).
CREATE OR REPLACE FUNCTION public.message_push_claim(p_limit integer DEFAULT 100, p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  d         record;
  v_phones   text[];
  v_browsers jsonb;
  v_send    uuid;
  v_item    jsonb;
  v_out     jsonb := '[]'::jsonb;
BEGIN
  -- One claim at a time, so two runs can never push the same message.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1812:message_push_claim', 0));
  FOR d IN SELECT * FROM public._message_push_due(p_now) LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500) LOOP
    -- P1930: phones whose app takes messages; an Android browser then stays quiet, so one phone never shows it twice
    v_phones := public._push_message_phones(d.profile_id);
    v_browsers := public._push_browsers(d.profile_id, cardinality(v_phones) > 0);
    CONTINUE WHEN cardinality(v_phones) = 0 AND jsonb_array_length(v_browsers) = 0;
    INSERT INTO public.message_push_sends (profile_id, conversation_id, created_at)
    VALUES (d.profile_id, d.conversation_id, p_now) RETURNING id INTO v_send;
    INSERT INTO public.message_push_items (profile_id, message_id, send_id)
    SELECT d.profile_id, x, v_send FROM unnest(d.message_ids) x;
    SELECT jsonb_build_object(
             'conversation_id', k.id,
             'conversation_kind', k.kind,
             'conversation_title', k.title,
             'event_title', e.title,
             'author_id', m.author_id,
             'author_name', ap.name,
             'body', m.body,
             'forward_body', m.forward_snapshot ->> 'body',
             'attachment_kind', m.attachment_kind,
             'is_voice', (m.audio_duration_ms IS NOT NULL),
             -- as P1810's email: a direct message from someone this person never wrote to names the sender, not the text
             'recipient_wrote_here', (k.kind <> 'dm' OR EXISTS (SELECT 1 FROM public.chat_messages mine
                                       WHERE mine.conversation_id = k.id AND mine.author_id = d.profile_id)),
             'count', cardinality(d.message_ids),
             'for', d.profile_id,
             'phones', to_jsonb(v_phones),
             'web', v_browsers)
      INTO v_item
      FROM public.chat_messages m
      JOIN public.chat_conversations k ON k.id = m.conversation_id
      LEFT JOIN public.events e ON e.id = k.event_id
      LEFT JOIN public.profiles ap ON ap.id = m.author_id
     WHERE m.id = d.message_ids[cardinality(d.message_ids)];
    IF v_item IS NOT NULL THEN
      v_out := v_out || v_item;
    END IF;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.message_push_claim(integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_push_claim(integer, timestamptz) TO service_role;

DO $check$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public._push_message_phones(uuid)', 'public._chat_call_push_tokens(uuid)',
    'public._message_alert_candidates(text, timestamptz, uuid)', 'public.message_push_claim(integer, timestamptz)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1930: reachable by a client role: %', f;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.register_push_token(text, text, text, boolean, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.register_push_token(text, text, text, boolean, boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1930: register_push_token grants';
  END IF;
END;
$check$;
NOTIFY pgrst, 'reload schema';
