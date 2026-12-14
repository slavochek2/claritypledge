-- P1812: phone alerts through the browser's own push, for messages and calls.
--
-- diffed against: 20261209101815_p1810_message_alerts.sql (_message_alert_candidates),
--   20261128073637_p1738_push_registrations_fix_3.sql (register_push_token),
--   20261208022100_p1738_ring_push.sql (_chat_call_push_tokens, chat_call_push_stop, push_registrations_sweep),
--   20261208032657_p1738_ring_token_check_before_lock.sql (chat_call_push_ring)
-- client-safe: every function a client already calls keeps its signature, grants and result. One new function is granted
--   to authenticated (register_web_push). Nothing is sent until message_push_set_enabled(true).
--
-- One store (P1738's push_registrations) and one rule (P1810's _message_alert_candidates), each with a second kind.
-- Sender: the call-push edge function, asked by P1738's trigger for calls and by a 1-minute job here for messages. The job
-- posts only when something is due, so an idle minute costs no function call. It reads P1738's three vault entries.
--
-- KILL SWITCH: message_alert_settings.push_enabled ships FALSE. It stops everything this file adds (message pushes and
-- browser call pushes), not the Android app's ringing, which is P1738's.

-- ============================================================================
-- 1. The store: a browser is a second kind of registration
-- ============================================================================
ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'fcm';
ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS p256dh text;
ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS auth_secret text;
ALTER TABLE public.push_registrations ADD COLUMN IF NOT EXISTS platform text;

-- The endpoint is an address our server posts to, so only the push services' own hosts are accepted (here and again in
-- the sender). Anything else would let a caller point our server at a machine of their choosing.
CREATE OR REPLACE FUNCTION public._push_endpoint_ok(p_endpoint text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(length(p_endpoint) BETWEEN 30 AND 1024 AND p_endpoint ~
    '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[A-Za-z0-9_:.~%/?=&+-]+$', false);
$$;
REVOKE ALL ON FUNCTION public._push_endpoint_ok(text) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.push_registrations DROP CONSTRAINT IF EXISTS push_registrations_token_check;
ALTER TABLE public.push_registrations DROP CONSTRAINT IF EXISTS push_registrations_shell_check;
ALTER TABLE public.push_registrations DROP CONSTRAINT IF EXISTS push_registrations_kind_check;
ALTER TABLE public.push_registrations ADD CONSTRAINT push_registrations_kind_check CHECK (
  (kind = 'fcm' AND shell IN ('twa', 'capacitor') AND p256dh IS NULL AND auth_secret IS NULL AND platform IS NULL
     AND length(token) BETWEEN 20 AND 1024 AND token ~ '^[A-Za-z0-9_:.-]+$')
  OR
  (kind = 'webpush' AND shell = 'browser' AND p256dh IS NOT NULL AND p256dh ~ '^[A-Za-z0-9_-]{87}$'
     AND auth_secret IS NOT NULL AND auth_secret ~ '^[A-Za-z0-9_-]{22}$'
     AND platform IS NOT NULL AND platform IN ('android', 'ios', 'desktop')
     AND length(token) BETWEEN 30 AND 1024 AND token LIKE 'https://%'));
COMMENT ON TABLE public.push_registrations IS
  'P1738, P1812: every device that can be pushed to, one row per Firebase token (kind fcm, the Android app) or browser push endpoint (kind webpush), bound to the auth session that registered it. Read only by the server role that sends.';

-- P1738's function, unchanged except that its ten-phones limit counts phones only: browsers must never push a ringing
-- phone off the list.
CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_shell text, p_app_version text DEFAULT NULL)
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

  INSERT INTO public.push_registrations AS r (token, user_id, session_id, shell, app_version)
  VALUES (p_token, v_uid, v_session, p_shell, p_app_version)
  ON CONFLICT (token) DO UPDATE
    SET created_at = CASE WHEN r.user_id = EXCLUDED.user_id THEN r.created_at ELSE now() END,
        user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        shell = EXCLUDED.shell,
        app_version = EXCLUDED.app_version,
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

REVOKE ALL ON FUNCTION public.register_push_token(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text) TO authenticated;

-- A signed-in browser registers its push subscription. Same order as register_push_token: the per-account lock, then the
-- live-session check. An endpoint another account held moves to this one. Removal is P1738's unregister_push_token.
CREATE OR REPLACE FUNCTION public.register_web_push(p_endpoint text, p_p256dh text, p_auth text, p_platform text)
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
  PERFORM pg_advisory_xact_lock(hashtextextended('p1738.push_registrations:' || v_uid::text, 0));
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = v_session AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now())) THEN
    RAISE EXCEPTION 'push: session ended' USING ERRCODE = '42501';
  END IF;
  IF NOT public._push_endpoint_ok(p_endpoint) THEN
    RAISE EXCEPTION 'push: bad endpoint' USING ERRCODE = '22023';
  END IF;
  IF p_p256dh IS NULL OR p_p256dh !~ '^[A-Za-z0-9_-]{87}$' OR p_auth IS NULL OR p_auth !~ '^[A-Za-z0-9_-]{22}$' THEN
    RAISE EXCEPTION 'push: bad keys' USING ERRCODE = '22023';
  END IF;
  IF p_platform IS NULL OR p_platform NOT IN ('android', 'ios', 'desktop') THEN
    RAISE EXCEPTION 'push: bad platform' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.push_registrations AS r (token, user_id, session_id, shell, kind, p256dh, auth_secret, platform)
  VALUES (p_endpoint, v_uid, v_session, 'browser', 'webpush', p_p256dh, p_auth, p_platform)
  ON CONFLICT (token) DO UPDATE
    SET created_at = CASE WHEN r.user_id = EXCLUDED.user_id THEN r.created_at ELSE now() END,
        user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        p256dh = EXCLUDED.p256dh,
        auth_secret = EXCLUDED.auth_secret,
        platform = EXCLUDED.platform,
        updated_at = now();

  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now()));
  DELETE FROM public.push_registrations r
   WHERE r.user_id = v_uid
     AND r.kind = 'webpush'
     AND r.token <> p_endpoint
     AND r.token NOT IN (SELECT k.token FROM public.push_registrations k
                          WHERE k.user_id = v_uid AND k.kind = 'webpush' AND k.token <> p_endpoint
                          ORDER BY k.updated_at DESC, k.token
                          LIMIT 9);
END;
$$;
REVOKE ALL ON FUNCTION public.register_web_push(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_web_push(text, text, text, text) TO authenticated;

-- A person's live browsers, as the sender needs them; deletes the ones whose session ended.
CREATE OR REPLACE FUNCTION public._push_browsers(p_user uuid, p_skip_android boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v jsonb;
BEGIN
  DELETE FROM public.push_registrations r
   WHERE r.user_id = p_user
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  SELECT COALESCE(jsonb_agg(jsonb_build_object('endpoint', r.token, 'p256dh', r.p256dh, 'auth', r.auth_secret)
                            ORDER BY r.updated_at DESC), '[]'::jsonb)
    INTO v
    FROM public.push_registrations r
   WHERE r.user_id = p_user AND r.kind = 'webpush' AND NOT (p_skip_android AND r.platform = 'android')
     -- again here, so a session that ends between the two statements gets nothing either
     AND EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public._push_browsers(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Settings and the at-most-once record
-- ============================================================================
ALTER TABLE public.message_alert_settings
  ADD COLUMN IF NOT EXISTS push_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS push_since timestamptz,
  ADD COLUMN IF NOT EXISTS push_grace_seconds integer NOT NULL DEFAULT 30 CHECK (push_grace_seconds BETWEEN 0 AND 600),
  ADD COLUMN IF NOT EXISTS push_window_minutes integer NOT NULL DEFAULT 10 CHECK (push_window_minutes BETWEEN 1 AND 1440),
  ADD COLUMN IF NOT EXISTS push_event_hours integer NOT NULL DEFAULT 24 CHECK (push_event_hours BETWEEN 0 AND 168),
  ADD COLUMN IF NOT EXISTS push_lookback_minutes integer NOT NULL DEFAULT 60 CHECK (push_lookback_minutes BETWEEN 15 AND 1440);

-- One row per message push (person and chat), and one per message in it. Written before sending and never undone: a crash
-- loses a push (email still follows), and no message is ever pushed twice to a person.
CREATE TABLE IF NOT EXISTS public.message_push_sends (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_push_sends_pair ON public.message_push_sends (profile_id, conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS message_push_sends_created ON public.message_push_sends (created_at);
CREATE TABLE IF NOT EXISTS public.message_push_items (
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  send_id    uuid NOT NULL REFERENCES public.message_push_sends(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, message_id)
);
CREATE INDEX IF NOT EXISTS message_push_items_send ON public.message_push_items (send_id);
CREATE INDEX IF NOT EXISTS message_push_items_message ON public.message_push_items (message_id);
ALTER TABLE public.message_push_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_push_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.message_push_sends, public.message_push_items FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. The rule: P1810's, with 'push' as a second channel
-- ============================================================================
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
       AND c.kind IN ('dm', 'group', 'event')
  ),
  pairs AS (
    -- a direct message: the other participant
    SELECT x.id, x.cid, x.mat, x.author_id,
           CASE WHEN x.author_id = x.dm_user_a THEN x.dm_user_b ELSE x.dm_user_a END AS rcpt,
           'direct'::text AS trig, 1 AS prio
      FROM msgs x WHERE x.ckind = 'dm'
    UNION ALL
    -- a reply to your message
    SELECT x.id, x.cid, x.mat, x.author_id, p.author_id, 'reply', 2
      FROM msgs x JOIN public.chat_messages p ON p.id = x.reply_to_id
     WHERE x.ckind <> 'dm' AND p.author_id IS NOT NULL
    UNION ALL
    -- a message in a thread whose root is yours
    SELECT x.id, x.cid, x.mat, x.author_id, r.author_id, 'reply', 2
      FROM msgs x JOIN public.chat_messages r ON r.id = x.thread_root_id
     WHERE x.ckind <> 'dm' AND r.author_id IS NOT NULL
    UNION ALL
    -- chatter: new messages in an event chat, inside the chatter window
    -- (7 days for email, the 24-hour event window for push, until the grace window ends)
    SELECT x.id, x.cid, x.mat, x.author_id, mem.uid, 'chatter', 3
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
     AND b.mat > COALESCE(st.last_read_at, '-infinity'::timestamptz)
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

-- Which chats are due a push, per person: the oldest waiting message is past the grace, and no push went to this person
-- about this chat inside the window. Everything waiting in the chat goes in that one push.
CREATE OR REPLACE FUNCTION public._message_push_due(p_now timestamptz)
RETURNS TABLE (profile_id uuid, conversation_id uuid, message_ids uuid[], oldest timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s public.message_alert_settings;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  IF NOT FOUND OR NOT s.push_enabled THEN
    RETURN;
  END IF;
  -- The common minute: nobody wrote anything. One index read, no rule.
  IF NOT EXISTS (SELECT 1 FROM public.chat_messages m
                  WHERE m.created_at > p_now - make_interval(mins => s.push_lookback_minutes) AND m.created_at <= p_now) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT c.profile_id, c.conversation_id, array_agg(c.message_id ORDER BY c.created_at, c.message_id), min(c.created_at)
    FROM public._message_alert_candidates('push', p_now) c
   GROUP BY c.profile_id, c.conversation_id
  HAVING min(c.created_at) <= p_now - make_interval(secs => s.push_grace_seconds)
     AND NOT EXISTS (SELECT 1 FROM public.message_push_sends ps
                      WHERE ps.profile_id = c.profile_id AND ps.conversation_id = c.conversation_id
                        AND ps.created_at > p_now - make_interval(mins => s.push_window_minutes))
   ORDER BY min(c.created_at), c.profile_id, c.conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public._message_push_due(timestamptz) FROM PUBLIC, anon, authenticated;

-- Claim what is due and return what to send: one object per person and chat, with the newest message's display fields
-- (the sender trims and cleans them) and the person's live browsers. Nothing for a person whose sessions all ended.
CREATE OR REPLACE FUNCTION public.message_push_claim(p_limit integer DEFAULT 100, p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  d         record;
  v_browsers jsonb;
  v_send    uuid;
  v_item    jsonb;
  v_out     jsonb := '[]'::jsonb;
BEGIN
  -- One claim at a time, so two runs can never push the same message.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1812:message_push_claim', 0));
  FOR d IN SELECT * FROM public._message_push_due(p_now) LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500) LOOP
    v_browsers := public._push_browsers(d.profile_id);
    CONTINUE WHEN jsonb_array_length(v_browsers) = 0;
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

-- Addresses a push service reported gone, in one statement. Browsers only: phones keep chat_call_push_drop.
CREATE OR REPLACE FUNCTION public.web_push_drop(p_endpoints text[])
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.push_registrations r WHERE r.kind = 'webpush' AND r.token = ANY (p_endpoints);
$$;
REVOKE ALL ON FUNCTION public.web_push_drop(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_drop(text[]) TO service_role;

-- The switch. Every turn from off to on stamps push_since, so nothing written while it was off is ever pushed.
CREATE OR REPLACE FUNCTION public.message_push_set_enabled(p_enabled boolean)
RETURNS TABLE (push_enabled boolean, push_since timestamptz)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.message_alert_settings s
     SET push_enabled = p_enabled,
         push_since = CASE WHEN p_enabled AND NOT s.push_enabled THEN now()
                           WHEN p_enabled THEN COALESCE(s.push_since, now())
                           ELSE s.push_since END,
         updated_at = now()
   WHERE s.id
  RETURNING s.push_enabled, s.push_since;
$$;
REVOKE ALL ON FUNCTION public.message_push_set_enabled(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_push_set_enabled(boolean) TO service_role;

-- ============================================================================
-- 4. Calls: P1738's functions also return the browsers to push to
-- ============================================================================
-- Phones only: a browser endpoint handed to Firebase would be refused.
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
   WHERE r.user_id = p_user AND r.kind = 'fcm'
     AND EXISTS (SELECT 1 FROM auth.sessions s
                  WHERE s.id = r.session_id AND s.user_id = p_user AND (s.not_after IS NULL OR s.not_after > now()));
  RETURN v_tokens;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_push_tokens(uuid) FROM PUBLIC, anon, authenticated;

-- The browsers a call push goes to: none while the switch is off. Someone whose Android app is registered gets no call push
-- in an Android browser (the app rings); their computer still gets one.
CREATE OR REPLACE FUNCTION public._chat_call_push_browsers(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT COALESCE((SELECT s.push_enabled FROM public.message_alert_settings s WHERE s.id), false) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN public._push_browsers(p_user, cardinality(public._chat_call_push_tokens(p_user)) > 0);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_push_browsers(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_push_ring(p_call uuid, p_token_hash bytea)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c        record;
  cv       record;
  v_callee uuid;
  v_name   text;
  v_photo  text;
BEGIN
  IF p_token_hash IS NULL OR length(p_token_hash) <> 32 THEN
    RAISE EXCEPTION 'push: bad token hash' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  IF c.id IS NULL OR c.ring_until IS NULL OR c.ended_at IS NOT NULL OR c.answered_at IS NOT NULL OR now() >= c.ring_until THEN
    RETURN NULL;
  END IF;
  SELECT y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  IF cv.kind IS DISTINCT FROM 'dm' THEN
    RETURN NULL;
  END IF;
  v_callee := CASE WHEN cv.dm_user_a = c.started_by THEN cv.dm_user_b ELSE cv.dm_user_a END;
  IF v_callee IS NULL OR v_callee = c.started_by THEN
    RETURN NULL;
  END IF;
  -- Review round 3 (GLM): the person called must still be allowed to be called here (P1711's own check, again at push
  -- time), so no caller name or photo reaches a lock screen it should not.
  IF NOT public._chat_call_may(v_callee, c.conversation_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.chat_call_ring_tokens (call_id, user_id, token_hash)
  VALUES (c.id, v_callee, p_token_hash)
  ON CONFLICT (call_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN NULL; -- a second ring post for the same call (pg_net retry): the first one already rang
  END IF;
  SELECT p.name, p.avatar_url INTO v_name, v_photo FROM public.profiles p WHERE p.id = c.started_by;
  RETURN jsonb_build_object(
    'call_id', c.id,
    'conversation_id', c.conversation_id,
    'callee', v_callee,
    'caller_name', v_name,
    'caller_photo', v_photo,
    'video', c.video,
    'ring_until', c.ring_until,
    'server_now', now(),
    'tokens', to_jsonb(public._chat_call_push_tokens(v_callee)),
    'web', public._chat_call_push_browsers(v_callee));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_ring(uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_ring(uuid, bytea) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_push_stop(p_call uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c        record;
  cv       record;
  v_callee uuid;
  v_name   text;
  v_reason text;
BEGIN
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call;
  IF c.id IS NULL OR c.ring_until IS NULL OR (c.ended_at IS NULL AND c.answered_at IS NULL) THEN
    RETURN NULL;
  END IF;
  SELECT y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  IF cv.kind IS DISTINCT FROM 'dm' THEN
    RETURN NULL;
  END IF;
  v_callee := CASE WHEN cv.dm_user_a = c.started_by THEN cv.dm_user_b ELSE cv.dm_user_a END;
  IF v_callee IS NULL THEN
    RETURN NULL;
  END IF;
  DELETE FROM public.chat_call_ring_tokens t WHERE t.call_id = c.id;
  v_reason := CASE
    WHEN c.answered_at IS NOT NULL THEN 'answered'
    WHEN c.end_reason = 'declined' THEN 'declined'
    ELSE 'missed' END;  -- cancelled, missed, and anything else that ended an unanswered ring
  SELECT p.name INTO v_name FROM public.profiles p WHERE p.id = c.started_by;
  RETURN jsonb_build_object(
    'call_id', c.id,
    'conversation_id', c.conversation_id,
    'callee', v_callee,
    'caller_name', v_name,
    'reason', v_reason,
    -- blocked (or no longer callable) since it rang: the browser's ending names nobody
    'web_unnamed', NOT public._chat_call_may(v_callee, c.conversation_id),
    'tokens', to_jsonb(public._chat_call_push_tokens(v_callee)),
    'web', public._chat_call_push_browsers(v_callee));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_stop(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_stop(uuid) TO service_role;

-- ============================================================================
-- 5. The schedule, and the daily sweep
-- ============================================================================
CREATE OR REPLACE FUNCTION public.message_push_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public._message_push_due(now())) THEN
    RETURN;
  END IF;
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'chat_call_push_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'chat_call_push_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_call_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    RAISE WARNING 'message_push_tick: vault config missing (url: %, secret: %, jwt: %), no push',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-push-secret', v_secret),
    body    := jsonb_build_object('kind', 'messages'),
    timeout_milliseconds := 60000);
END;
$$;
REVOKE ALL ON FUNCTION public.message_push_tick() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.push_registrations_sweep()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.push_registrations r WHERE r.updated_at < now() - interval '90 days';
  DELETE FROM public.chat_call_ring_tokens t WHERE t.created_at < now() - interval '1 day';
  -- past any lookback (at most one day), so a swept message can never be pushed again
  DELETE FROM public.message_push_sends p WHERE p.created_at < now() - interval '2 days';
$$;
REVOKE ALL ON FUNCTION public.push_registrations_sweep() FROM PUBLIC, anon, authenticated;

DO $sched$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'message_push';
    PERFORM cron.schedule('message_push', '* * * * *', $job$ SELECT public.message_push_tick(); $job$);
  END IF;
END;
$sched$;

-- ============================================================================
-- 6. Deploy-time check: a client can reach register_web_push (signed in) and nothing else here
-- ============================================================================
DO $check$
DECLARE
  f text;
  bad text := '';
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._push_endpoint_ok(text)', 'public._push_browsers(uuid, boolean)', 'public._message_push_due(timestamptz)',
    'public.message_push_claim(integer, timestamptz)', 'public.message_push_set_enabled(boolean)', 'public.web_push_drop(text[])',
    'public._chat_call_push_browsers(uuid)', 'public._chat_call_push_tokens(uuid)', 'public.message_push_tick()',
    'public.chat_call_push_ring(uuid, bytea)', 'public.chat_call_push_stop(uuid)',
    'public._message_alert_candidates(text, timestamptz, uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      bad := bad || ' ' || f;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.register_web_push(text, text, text, text)', 'EXECUTE') THEN
    bad := bad || ' register_web_push(anon)';
  END IF;
  IF has_table_privilege('authenticated', 'public.message_push_sends', 'SELECT')
     OR has_table_privilege('authenticated', 'public.message_push_items', 'SELECT')
     OR has_table_privilege('anon', 'public.message_push_sends', 'SELECT')
     OR has_table_privilege('anon', 'public.message_push_items', 'SELECT') THEN
    bad := bad || ' message_push tables';
  END IF;
  IF bad <> '' THEN
    RAISE EXCEPTION 'P1812: reachable by a client role:%', bad;
  END IF;
END;
$check$;
