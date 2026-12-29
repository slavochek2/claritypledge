-- P1946: ask someone in a one-to-one chat to ring you, and an email when you miss a call.
--   1. chat_messages.call_request: the mark that shows a Call button. Only request_chat_call sets it.
--   2. request_chat_call: posts the request (one in 7 days per person and chat).
--   3. edit_chat_message: a request keeps its fixed words and its 200-character line.
--   4. chat_call_request_state: what the menu and the box need to know.
--   5. The two call emails, in P1810's alert job: a missed call, and a request, about 10 seconds after it. One switch
--      (off), one daily total, a claim each.
--
-- diffed against: 20261211100048_p1800_new_groups.sql (edit_chat_message), 20261209101815_p1810_message_alerts.sql
--   (message_alert_claim, message_alert_begin_send, send_message_alerts_tick); only the lines marked P1946 differ.
-- client-safe: clients read one new column, with a default. The rest is the server's: a new table, new functions, three columns
--   on message_alert_settings, one on message_alert_emails and two more allowed cadences. The REVOKEs are on the new table and functions only.
--   edit_chat_message keeps its signature and takes the whole text from an app without this change. This migration goes out
--   before the client: chat reads ask for call_request.

-- ============================================================================
-- 1. The mark
-- ============================================================================
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS call_request boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.chat_messages.call_request IS
  'P1946: the newest call request of its author in this chat; shows a Call button to the other person. Set only by request_chat_call. Kept on a deleted row, so deleting does not reset the 7 days.';
CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_one_call_request
  ON public.chat_messages (conversation_id, author_id) WHERE call_request;

-- ============================================================================
-- 2. The request
-- ============================================================================

-- The text of a request: the fixed words, then the optional line (one line, 200 characters at most).
CREATE OR REPLACE FUNCTION public._chat_call_request_body(p_line text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_line text := NULLIF(btrim(regexp_replace(COALESCE(p_line, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF char_length(regexp_replace(v_line, '<@[0-9a-fA-F-]{36}\|([^<>|]{1,200})>', '@\1', 'g')) > 200 THEN -- a tag (P1521) counts as the name people read
    RAISE EXCEPTION 'chat: call request too long' USING ERRCODE = '22023';
  END IF;
  RETURN 'Can you call me?' || COALESCE(' Suggested topic: ' || v_line, '');
END;
$$;

CREATE OR REPLACE FUNCTION public.request_chat_call(
  p_conversation uuid,
  p_line         text DEFAULT NULL,
  p_client_id    uuid DEFAULT NULL
)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_conv  public.chat_conversations;
  v_other uuid;
  v_body  text;
  v_last  timestamptz;
  v_row   public.chat_messages;
BEGIN
  -- Not signed in, not in the chat, blocked, or the other person is gone: the same refusals as any message.
  v_conv := public._chat_assert_can_post(p_conversation, v_uid);
  IF v_conv.kind <> 'dm' THEN
    RAISE EXCEPTION 'chat: a call can only be requested in a one-to-one chat' USING ERRCODE = '22023';
  END IF;
  v_other := CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other)) THEN
    RAISE EXCEPTION 'chat: a call can only be requested in a one-to-one chat' USING ERRCODE = '22023';
  END IF;
  -- the box makes no tags: a pasted one is its name
  v_body := public._chat_call_request_body(regexp_replace(p_line, '<@[0-9a-fA-F-]{36}\|([^<>|]{1,200})>', '@\1', 'g'));

  -- Two requests at once: the second waits here and then reads the first.
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation FOR NO KEY UPDATE;

  -- A retry of the same request returns it. The same id used by an ordinary message is refused, never marked.
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.chat_messages m WHERE m.author_id = v_uid AND m.client_id = p_client_id;
    IF FOUND THEN
      IF v_row.conversation_id <> p_conversation OR NOT v_row.call_request THEN
        RAISE EXCEPTION 'chat: client id already used' USING ERRCODE = '22023';
      END IF;
      RETURN v_row;
    END IF;
  END IF;

  SELECT m.created_at INTO v_last FROM public.chat_messages m
   WHERE m.conversation_id = p_conversation AND m.author_id = v_uid AND m.call_request;
  IF v_last > clock_timestamp() - interval '7 days' THEN
    RAISE EXCEPTION 'chat: call already requested'
      USING ERRCODE = '22023', DETAIL = to_char((v_last + interval '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  END IF;

  -- Only the newest request of this person keeps the button.
  UPDATE public.chat_messages m SET call_request = false
   WHERE m.conversation_id = p_conversation AND m.author_id = v_uid AND m.call_request;

  v_row := public.send_chat_message(p_conversation, v_body, NULL, NULL, NULL, NULL, p_client_id);
  -- An ordinary send with the same client id can still commit in between: its row is not a request.
  IF v_row.body IS DISTINCT FROM v_body OR v_row.kind <> 'message' OR v_row.thread_root_id IS NOT NULL
     OR v_row.reply_to_id IS NOT NULL OR v_row.attachment_id IS NOT NULL OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'chat: client id already used' USING ERRCODE = '22023';
  END IF;
  UPDATE public.chat_messages m SET call_request = true WHERE m.id = v_row.id RETURNING * INTO v_row;
  -- Its email goes out now, not at the job's next round. Whatever fails here, the request stands.
  IF COALESCE((SELECT s.missed_call_enabled FROM public.message_alert_settings s WHERE s.id), false) THEN
    BEGIN
      PERFORM public._message_alerts_post(10);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'request_chat_call: the email job was not started (%)', SQLSTATE;
    END;
  END IF;
  RETURN v_row;
END;
$$;

-- ============================================================================
-- 3. Editing (P1800's body; the P1946 lines are marked)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.edit_chat_message(p_message uuid, p_body text)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_msg  public.chat_messages;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_msg FROM public.chat_messages m
   WHERE m.id = p_message AND m.author_id = v_uid AND m.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;
  IF v_msg.system_kind IN ('call', 'call_unread', 'listening_round', 'circle_event') THEN -- P1800: circle_event
    RAISE EXCEPTION 'chat: a call line cannot be changed' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_assert_can_post(v_msg.conversation_id, v_uid);
  IF v_msg.created_at < public._chat_access_since(v_msg.conversation_id, v_uid) THEN
    RAISE EXCEPTION 'chat: message not available' USING ERRCODE = '42501';
  END IF;

  v_body := NULLIF(btrim(COALESCE(p_body, '')), '');
  IF v_msg.call_request THEN -- P1946: only the line changes; an app without this change sends the fixed words along
    v_body := public._chat_call_request_body(regexp_replace(COALESCE(v_body, ''), '^Can you call me\?(\s*Suggested topic:)?', ''));
  END IF;
  IF v_body IS NULL AND v_msg.attachment_id IS NULL AND v_msg.forward_snapshot IS NULL
     AND v_msg.media IS NULL THEN -- P1813
    RAISE EXCEPTION 'chat: empty message' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat: message too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.chat_messages m SET body = v_body, edited_at = now()
   WHERE m.id = v_msg.id
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;

-- ============================================================================
-- 4. What the menu and the box need to know
-- ============================================================================
-- offered: this chat takes requests at all. next_at: when the caller may ask again (null = now).
-- last_id: the last request, while it exists. phone / browsers / browsers_not_ios: what rings the caller with
-- ClarityPledge closed, by the ring's own rules (_chat_call_push_tokens, _push_browsers), read only. emails: a missed call is mailed.
-- emailed: a call email with the last request in it went out to the other person. False says nothing about why. A normal alert is
-- not counted: when those go out tells how long somebody has been away.
CREATE OR REPLACE FUNCTION public.chat_call_request_state(p_conversation uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_conv  public.chat_conversations;
  v_other uuid;
  v_id    uuid;
  v_last  timestamptz;
  v_phone boolean := false;
  v_web   integer := 0;
  v_ios   integer := 0;
BEGIN
  v_conv := public._chat_assert_can_post(p_conversation, v_uid);
  v_other := CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END;
  IF v_conv.kind <> 'dm'
     OR EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other)) THEN
    RETURN jsonb_build_object('offered', false);
  END IF;

  SELECT CASE WHEN m.deleted_at IS NULL THEN m.id END, m.created_at INTO v_id, v_last FROM public.chat_messages m
   WHERE m.conversation_id = p_conversation AND m.author_id = v_uid AND m.call_request;

  -- A person who is not offered calls here is never rung.
  IF public._chat_call_may(v_uid, p_conversation) THEN
    WITH live AS (
      SELECT r.kind, r.rings, r.platform FROM public.push_registrations r
       WHERE r.user_id = v_uid
         AND EXISTS (SELECT 1 FROM auth.sessions s
                      WHERE s.id = r.session_id AND s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > now()))
    )
    SELECT EXISTS (SELECT 1 FROM live WHERE kind = 'fcm' AND rings),
           count(*) FILTER (WHERE kind = 'webpush'),
           count(*) FILTER (WHERE kind = 'webpush' AND platform = 'ios')
      INTO v_phone, v_web, v_ios FROM live;
    IF NOT COALESCE((SELECT s.push_enabled FROM public.message_alert_settings s WHERE s.id), false) THEN
      v_web := 0;
      v_ios := 0;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'offered', true,
    'last_id', v_id,
    'next_at', CASE WHEN v_last > now() - interval '7 days' THEN v_last + interval '7 days' END,
    'phone', v_phone,
    'browsers', v_web,
    'browsers_not_ios', v_web - v_ios,
    'emailed', EXISTS (SELECT 1 FROM public.message_alert_items it JOIN public.message_alert_emails em ON em.id = it.email_id
                        WHERE it.message_id = v_id AND it.profile_id = v_other AND em.status = 'sent'
                          AND em.cadence IN ('call_request', 'missed_call')
                          -- a missed call days later takes an unread request along; saying so would tell that the chat was never opened
                          AND em.created_at < v_last + interval '2 hours'));
END;
$$;

-- ============================================================================
-- 5. The call emails: a missed call, and a request
-- ============================================================================
ALTER TABLE public.message_alert_settings
  ADD COLUMN IF NOT EXISTS missed_call_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS missed_call_since timestamptz,
  -- NULL makes every claim raise: a total that is not set sends nothing.
  ADD COLUMN IF NOT EXISTS missed_call_daily_ceiling integer DEFAULT 20
    CHECK (missed_call_daily_ceiling IS NULL OR missed_call_daily_ceiling >= 0);

ALTER TABLE public.message_alert_emails DROP CONSTRAINT IF EXISTS message_alert_emails_cadence_check;
ALTER TABLE public.message_alert_emails ADD CONSTRAINT message_alert_emails_cadence_check
  CHECK (cadence IN ('normal', 'fast', 'missed_call', 'call_request'));
-- The request an email is about. The unique index is its at-most-once rule: an email that was cancelled or failed is not
-- made again, and the request goes back to the normal alert.
ALTER TABLE public.message_alert_emails
  ADD COLUMN IF NOT EXISTS request_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS message_alert_emails_request ON public.message_alert_emails (request_id) WHERE request_id IS NOT NULL;

-- One row per missed call, once it is decided. The primary key is the at-most-once rule.
CREATE TABLE IF NOT EXISTS public.message_alert_calls (
  call_id         uuid PRIMARY KEY REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE, -- the person who was called
  caller_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  email_id        uuid REFERENCES public.message_alert_emails(id) ON DELETE SET NULL,
  dropped_reason  text, -- null = listed in email_id
  decided_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS message_alert_calls_email ON public.message_alert_calls (email_id);
CREATE INDEX IF NOT EXISTS message_alert_calls_pair ON public.message_alert_calls (conversation_id, decided_at DESC);
ALTER TABLE public.message_alert_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.message_alert_calls FROM PUBLIC, anon, authenticated;

-- Why this call gets no email at p_now, or null when it does. Asked at the claim and again at hand-over.
CREATE OR REPLACE FUNCTION public._message_alert_call_refusal(p_call uuid, p_now timestamptz)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c       record;
  v_to    uuid;
  st      public.chat_member_state;
  v_since timestamptz;
BEGIN
  -- rang_out: when it stopped ringing. ended_at is later when the sweep that ends calls was down.
  SELECT x.id, x.conversation_id, x.started_by, x.started_at, x.answered_at, x.ended_at, x.end_reason,
         LEAST(x.ended_at, x.ring_until) AS rang_out, cv.kind, cv.dm_user_a, cv.dm_user_b
    INTO c
    FROM public.chat_calls x JOIN public.chat_conversations cv ON cv.id = x.conversation_id
   WHERE x.id = p_call;
  IF c.id IS NULL OR c.kind <> 'dm' OR c.ended_at IS NULL THEN RETURN 'not a finished one-to-one call'; END IF;
  v_to := CASE c.started_by WHEN c.dm_user_a THEN c.dm_user_b WHEN c.dm_user_b THEN c.dm_user_a END;
  IF v_to IS NULL THEN RETURN 'one side is gone'; END IF;

  -- what counts as missed
  IF c.answered_at IS NOT NULL THEN RETURN 'answered'; END IF;
  IF c.end_reason = 'declined' THEN RETURN 'declined'; END IF;
  IF c.end_reason = 'cancelled' AND c.ended_at - c.started_at < interval '5 seconds' THEN RETURN 'cancelled at once'; END IF;

  -- how old it may be
  SELECT s.missed_call_since INTO v_since FROM public.message_alert_settings s WHERE s.id;
  IF c.rang_out < COALESCE(v_since, 'infinity'::timestamptz) THEN RETURN 'before the switch'; END IF;
  IF c.rang_out < p_now - interval '1 hour' THEN RETURN 'older than an hour'; END IF;

  -- what the two did since
  SELECT * INTO st FROM public.chat_member_state x WHERE x.conversation_id = c.conversation_id AND x.profile_id = v_to;
  IF st.last_read_at >= c.rang_out THEN RETURN 'chat opened'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = c.conversation_id AND m.author_id = v_to
                AND m.system_kind IS NULL AND m.created_at > c.started_at) THEN RETURN 'wrote back'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_calls o
              WHERE o.conversation_id = c.conversation_id AND o.answered_at > c.started_at) THEN RETURN 'talked since'; END IF;
  -- nobody answered, so the caller asked for a call back, and that email is handed over: it is the one. Before that the call's
  -- email takes the request along, so a request email that never goes out loses nothing.
  IF EXISTS (SELECT 1 FROM public.message_alert_emails em JOIN public.chat_messages m ON m.id = em.request_id
              WHERE em.profile_id = v_to AND m.conversation_id = c.conversation_id AND m.author_id = c.started_by
                AND m.created_at > c.started_at AND em.status IN ('sending', 'sent', 'unknown')) THEN RETURN 'asked since'; END IF;

  -- what the person called chose
  IF COALESCE(st.archived, false) THEN RETURN 'archived'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
              WHERE mu.profile_id = v_to AND mu.conversation_id = c.conversation_id) THEN RETURN 'muted'; END IF;
  IF public._chat_blocked_either(v_to, c.started_by) THEN RETURN 'blocked'; END IF;
  IF EXISTS (SELECT 1 FROM public.email_kind_stops ks
              WHERE ks.profile_id = v_to AND ks.preference = 'messages') THEN RETURN 'message emails off'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = v_to AND pf.email IS NOT NULL) THEN RETURN 'no email address'; END IF;
  RETURN NULL;
END;
$$;

-- The unread messages of one chat go along in a call email, by the normal alert's own rule, and count as mailed. With the normal
-- alerts switched off only a call request does. Returns how many.
CREATE OR REPLACE FUNCTION public._message_alert_take_unread(p_profile uuid, p_conversation uuid, p_email uuid, p_now timestamptz)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s       public.message_alert_settings;
  v_moved integer;
  v_n     integer;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  -- A person told that message emails have stopped until their next visit gets the call without the messages. The notice
  -- counts only once it went out: one still held here loses its messages to this email, and is undone.
  IF EXISTS (
       SELECT 1 FROM public.message_alert_state st
        WHERE st.profile_id = p_profile AND st.paused_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.message_alert_emails em
                           WHERE em.profile_id = p_profile AND em.is_paused_notice AND em.status IN ('claimed', 'retry'))) THEN
    RETURN 0;
  END IF;
  -- first the ones an alert that is not handed over yet still holds
  PERFORM 1 FROM public.message_alert_emails em
    WHERE em.profile_id = p_profile AND em.id <> p_email AND em.cadence <> 'missed_call' AND em.status IN ('claimed', 'retry')
    ORDER BY em.id FOR UPDATE;
  UPDATE public.message_alert_items it SET email_id = p_email
   WHERE it.profile_id = p_profile AND it.conversation_id = p_conversation
     AND EXISTS (SELECT 1 FROM public.message_alert_emails em
                  WHERE em.id = it.email_id AND em.id <> p_email AND em.cadence <> 'missed_call' AND em.status IN ('claimed', 'retry'))
     AND (s.enabled OR EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = it.message_id AND m.call_request));
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  IF NOT s.enabled THEN
    INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger)
    SELECT p_profile, m.id, p_email, p_conversation, 'direct'
      FROM public.chat_messages m
     WHERE m.conversation_id = p_conversation AND m.call_request AND m.author_id <> p_profile
       AND m.created_at >= COALESCE(s.missed_call_since, 'infinity'::timestamptz) AND m.created_at <= p_now
       AND public._message_alert_request_refusal(m.id) IS NULL
    ON CONFLICT (profile_id, message_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n + v_moved;
  END IF;
  INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger)
  SELECT cand.profile_id, cand.message_id, p_email, cand.conversation_id, cand.trigger
    FROM public._message_alert_candidates('email', p_now, p_profile) cand
   WHERE cand.conversation_id = p_conversation
  ON CONFLICT (profile_id, message_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n + v_moved;
END;
$$;

-- Decides every missed call that is due and returns the emails to send. Runs before the pass plans its normal alerts, so a
-- message shown here is never planned there. p_only_emails: the non-production allowlist; other people's calls stay undecided.
CREATE OR REPLACE FUNCTION public.message_alert_claim_missed_calls(
  p_now timestamptz DEFAULT now(), p_only_emails text[] DEFAULT NULL)
RETURNS TABLE (email_id uuid, call_count integer, item_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s       public.message_alert_settings;
  g       record;
  v_used  integer;
  v_why   text;
  v_email uuid;
  v_n     integer;
BEGIN
  -- the settings lock is the one message_alert_claim takes: two passes at once cannot decide a call twice
  SELECT * INTO s FROM public.message_alert_settings WHERE id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  IF NOT s.missed_call_enabled THEN
    RETURN;
  END IF;
  IF s.missed_call_daily_ceiling IS NULL THEN
    RAISE EXCEPTION 'message alerts: missed-call total not set (failing closed)' USING ERRCODE = 'P0001';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _p1946_calls (
    call_id uuid, profile_id uuid, caller_id uuid, conversation_id uuid, ended_at timestamptz, refusal text
  ) ON COMMIT DROP;
  TRUNCATE _p1946_calls;
  -- a little past the hour, so a call the job was too late for is decided too and never looked at again
  INSERT INTO _p1946_calls
  SELECT x.id, pf.id, x.started_by, x.conversation_id, x.ended_at, public._message_alert_call_refusal(x.id, p_now)
    FROM public.chat_calls x
    JOIN public.chat_conversations cv ON cv.id = x.conversation_id AND cv.kind = 'dm'
    JOIN public.profiles pf ON pf.id = CASE x.started_by WHEN cv.dm_user_a THEN cv.dm_user_b WHEN cv.dm_user_b THEN cv.dm_user_a END
   WHERE x.ended_at IS NOT NULL AND x.ended_at <= p_now AND x.ended_at > p_now - interval '2 hours'
     AND (p_only_emails IS NULL OR lower(pf.email) = ANY (p_only_emails))
     AND NOT EXISTS (SELECT 1 FROM public.message_alert_calls d WHERE d.call_id = x.id);

  -- due and refused: decided, no email
  INSERT INTO public.message_alert_calls (call_id, profile_id, caller_id, conversation_id, dropped_reason, decided_at)
  SELECT k.call_id, k.profile_id, k.caller_id, k.conversation_id, k.refusal, p_now
    FROM _p1946_calls k
   WHERE k.refusal IS NOT NULL AND k.ended_at <= p_now - interval '5 minutes';
  DELETE FROM _p1946_calls k WHERE k.refusal IS NOT NULL;

  SELECT count(*) INTO v_used FROM public.message_alert_emails em
   WHERE em.cadence IN ('missed_call', 'call_request') AND em.created_at > p_now - interval '24 hours' AND em.status <> 'cancelled';

  FOR g IN
    SELECT k.conversation_id, k.caller_id, k.profile_id, count(*)::integer AS n
      FROM _p1946_calls k
     GROUP BY k.conversation_id, k.caller_id, k.profile_id
    HAVING min(k.ended_at) <= p_now - interval '5 minutes'
     ORDER BY min(k.ended_at), k.conversation_id, k.caller_id
  LOOP
    v_why := NULL;
    -- one an hour for the same two people: a one-to-one chat is one pair, whoever of them called
    IF EXISTS (SELECT 1 FROM public.message_alert_calls d JOIN public.message_alert_emails em ON em.id = d.email_id
                WHERE d.conversation_id = g.conversation_id
                  AND em.created_at > p_now - interval '1 hour' AND em.status NOT IN ('cancelled', 'failed')) THEN
      v_why := 'one an hour';
    ELSIF v_used >= s.missed_call_daily_ceiling THEN
      v_why := 'daily total';
      RAISE LOG 'message alerts: missed-call total % reached', s.missed_call_daily_ceiling;
    END IF;
    IF v_why IS NOT NULL THEN
      INSERT INTO public.message_alert_calls (call_id, profile_id, caller_id, conversation_id, dropped_reason, decided_at)
      SELECT k.call_id, k.profile_id, k.caller_id, k.conversation_id, v_why, p_now
        FROM _p1946_calls k
       WHERE k.conversation_id = g.conversation_id AND k.caller_id = g.caller_id AND k.ended_at <= p_now - interval '5 minutes';
      CONTINUE;
    END IF;

    INSERT INTO public.message_alert_emails (profile_id, cadence, created_at)
    VALUES (g.profile_id, 'missed_call', p_now) RETURNING id INTO v_email;
    v_used := v_used + 1;
    INSERT INTO public.message_alert_calls (call_id, profile_id, caller_id, conversation_id, email_id, decided_at)
    SELECT k.call_id, k.profile_id, k.caller_id, k.conversation_id, v_email, p_now
      FROM _p1946_calls k WHERE k.conversation_id = g.conversation_id AND k.caller_id = g.caller_id;

    v_n := public._message_alert_take_unread(g.profile_id, g.conversation_id, v_email, p_now);
    RETURN QUERY SELECT v_email, g.n, v_n;
  END LOOP;
END;
$$;

-- The calls a missed-call email still has to tell about.
CREATE OR REPLACE FUNCTION public.message_alert_missed_calls_live(p_email uuid, p_now timestamptz DEFAULT now())
RETURNS TABLE (call_id uuid, conversation_id uuid, caller_id uuid, caller_name text, started_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.call_id, d.conversation_id, d.caller_id, pf.name, x.started_at
    FROM public.message_alert_calls d
    JOIN public.chat_calls x ON x.id = d.call_id
    JOIN public.profiles pf ON pf.id = d.caller_id
   WHERE d.email_id = p_email AND public._message_alert_call_refusal(d.call_id, p_now) IS NULL
   ORDER BY x.started_at, d.call_id;
$$;

-- Why this request gets no email of its own, or null when it does. Asked at the claim and again at hand-over.
CREATE OR REPLACE FUNCTION public._message_alert_request_refusal(p_request uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  m    record;
  v_to uuid;
  st   public.chat_member_state;
BEGIN
  SELECT x.conversation_id, x.author_id, x.created_at, cv.dm_user_a, cv.dm_user_b
    INTO m
    FROM public.chat_messages x JOIN public.chat_conversations cv ON cv.id = x.conversation_id AND cv.kind = 'dm'
   WHERE x.id = p_request AND x.call_request AND x.deleted_at IS NULL AND left(x.body, 16) = 'Can you call me?';
  IF NOT FOUND THEN RETURN 'not a request any more'; END IF;
  v_to := CASE m.author_id WHEN m.dm_user_a THEN m.dm_user_b WHEN m.dm_user_b THEN m.dm_user_a END;
  IF v_to IS NULL THEN RETURN 'one side is gone'; END IF;

  SELECT * INTO st FROM public.chat_member_state x WHERE x.conversation_id = m.conversation_id AND x.profile_id = v_to;
  IF st.last_read_at >= m.created_at THEN RETURN 'chat opened'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_calls o
              WHERE o.conversation_id = m.conversation_id AND (o.started_by = v_to OR o.answered_at IS NOT NULL)
                AND o.started_at > m.created_at) THEN RETURN 'called since'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_messages w
              WHERE w.conversation_id = m.conversation_id AND w.author_id = v_to AND w.system_kind IS NULL
                AND w.created_at > m.created_at) THEN RETURN 'wrote back'; END IF;

  IF COALESCE(st.archived, false) THEN RETURN 'archived'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
              WHERE mu.profile_id = v_to AND mu.conversation_id = m.conversation_id) THEN RETURN 'muted'; END IF;
  IF public._chat_blocked_either(v_to, m.author_id) THEN RETURN 'blocked'; END IF;
  IF EXISTS (SELECT 1 FROM public.email_kind_stops ks
              WHERE ks.profile_id = v_to AND ks.preference = 'messages') THEN RETURN 'message emails off'; END IF;
  -- They were told that message emails stop until their next visit, and a request is a message. A pause that began with or
  -- after this request's own email does not stop it, nor does one whose notice has not gone out: nobody else would mail it.
  IF EXISTS (SELECT 1 FROM public.message_alert_state x
              WHERE x.profile_id = v_to
                AND x.paused_at < COALESCE((SELECT em.created_at FROM public.message_alert_emails em WHERE em.request_id = p_request), 'infinity'::timestamptz)
                AND NOT EXISTS (SELECT 1 FROM public.message_alert_emails nt
                                 WHERE nt.profile_id = v_to AND nt.is_paused_notice AND nt.status IN ('claimed', 'retry'))) THEN RETURN 'paused'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = v_to AND pf.email IS NOT NULL) THEN RETURN 'no email address'; END IF;
  RETURN NULL;
END;
$$;

-- One email per request nobody has seen. request_chat_call wakes the job, which first waits a few seconds for somebody who has
-- the chat open; its 5-minute round finds what that missed. Runs after the missed calls and before the normal alerts. A
-- request refused, or left over at the daily total, is looked at again until it is 2 hours old; the normal alert has it anyway.
CREATE OR REPLACE FUNCTION public.message_alert_claim_requests(
  p_now timestamptz DEFAULT now(), p_only_emails text[] DEFAULT NULL)
RETURNS TABLE (email_id uuid, item_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s       public.message_alert_settings;
  g       record;
  v_used  integer;
  v_email uuid;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id FOR UPDATE; -- the same lock as every claim
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  IF NOT s.missed_call_enabled THEN
    RETURN;
  END IF;
  IF s.missed_call_daily_ceiling IS NULL THEN
    RAISE EXCEPTION 'message alerts: missed-call total not set (failing closed)' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO v_used FROM public.message_alert_emails em
   WHERE em.cadence IN ('missed_call', 'call_request') AND em.created_at > p_now - interval '24 hours' AND em.status <> 'cancelled';

  FOR g IN
    SELECT m.id, m.conversation_id, pf.id AS profile_id
      FROM public.chat_messages m
      JOIN public.chat_conversations cv ON cv.id = m.conversation_id AND cv.kind = 'dm'
      JOIN public.profiles pf ON pf.id = CASE m.author_id WHEN cv.dm_user_a THEN cv.dm_user_b WHEN cv.dm_user_b THEN cv.dm_user_a END
     WHERE m.call_request AND m.deleted_at IS NULL
       -- a run that was not started for this request leaves it to the one that was, 10 seconds after it (clocks may differ)
       AND m.created_at > p_now - interval '2 hours' AND m.created_at <= p_now - interval '5 seconds'
       AND m.created_at >= COALESCE(s.missed_call_since, 'infinity'::timestamptz)
       AND (p_only_emails IS NULL OR lower(pf.email) = ANY (p_only_emails))
       AND NOT EXISTS (SELECT 1 FROM public.message_alert_emails em WHERE em.request_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM public.message_alert_items it WHERE it.message_id = m.id AND it.profile_id = pf.id)
       -- told about a missed call of these two in the last hour: wait
       AND NOT EXISTS (SELECT 1 FROM public.message_alert_calls d JOIN public.message_alert_emails em ON em.id = d.email_id
                        WHERE d.conversation_id = m.conversation_id AND d.profile_id = pf.id
                          AND em.created_at > p_now - interval '1 hour' AND em.status NOT IN ('cancelled', 'failed'))
       -- the same person is ringing, or rang after asking and the call is not decided yet: wait, its email takes the request along
       AND NOT EXISTS (SELECT 1 FROM public.chat_calls r
                        WHERE r.conversation_id = m.conversation_id AND r.started_by = m.author_id
                          AND (r.ended_at IS NULL OR (r.started_at > m.created_at AND r.ended_at > p_now - interval '1 hour'
                               AND NOT EXISTS (SELECT 1 FROM public.message_alert_calls d WHERE d.call_id = r.id))))
       AND public._message_alert_request_refusal(m.id) IS NULL
     ORDER BY m.created_at, m.id
  LOOP
    IF v_used >= s.missed_call_daily_ceiling THEN
      RAISE LOG 'message alerts: missed-call total % reached', s.missed_call_daily_ceiling;
      EXIT;
    END IF;
    INSERT INTO public.message_alert_emails (profile_id, cadence, created_at, request_id)
    VALUES (g.profile_id, 'call_request', p_now, g.id) RETURNING id INTO v_email;
    v_used := v_used + 1;
    INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger)
    VALUES (g.profile_id, g.id, v_email, g.conversation_id, 'direct');
    RETURN QUERY SELECT v_email, 1 + public._message_alert_take_unread(g.profile_id, g.conversation_id, v_email, p_now);
  END LOOP;
END;
$$;

-- The request a call-request email still has to tell about.
CREATE OR REPLACE FUNCTION public.message_alert_request_live(p_email uuid)
RETURNS TABLE (message_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT em.request_id FROM public.message_alert_emails em
   WHERE em.id = p_email AND em.request_id IS NOT NULL AND public._message_alert_request_refusal(em.request_id) IS NULL;
$$;

-- P1810's claim, with one change: call emails have their own total and never use up this one.
CREATE OR REPLACE FUNCTION public.message_alert_claim(p_profile uuid, p_now timestamptz DEFAULT now())
RETURNS TABLE (email_id uuid, cadence text, item_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s       public.message_alert_settings;
  st      public.message_alert_state;
  p       record;
  v_used  integer;
  v_email uuid;
  v_n     integer;
BEGIN
  -- the settings lock serializes claims, which makes the ceiling exact
  SELECT * INTO s FROM public.message_alert_settings WHERE id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  IF NOT s.enabled THEN
    RETURN;
  END IF;
  IF s.daily_ceiling IS NULL THEN
    RAISE EXCEPTION 'message alerts: daily ceiling not set (failing closed)' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.message_alert_state (profile_id) VALUES (p_profile)
    ON CONFLICT (profile_id) DO NOTHING;
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = p_profile FOR UPDATE;

  SELECT * INTO p FROM public._message_alert_plan_for(p_profile, p_now) LIMIT 1;
  IF p.cadence IS NULL OR p.message_ids IS NULL OR cardinality(p.message_ids) = 0 THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_used FROM public.message_alert_emails em
   WHERE em.created_at > p_now - interval '24 hours' AND em.status <> 'cancelled'
     AND em.cadence NOT IN ('missed_call', 'call_request'); -- P1946
  IF v_used IS NULL THEN
    RAISE EXCEPTION 'message alerts: ceiling count failed (failing closed)' USING ERRCODE = 'P0001';
  END IF;
  IF v_used >= s.daily_ceiling THEN
    RAISE LOG 'message alerts: daily ceiling % reached; % deferred', s.daily_ceiling, p_profile;
    RETURN;
  END IF;

  INSERT INTO public.message_alert_emails (profile_id, cadence, event_id, is_first, is_paused_notice, created_at,
                                           prev_last_normal_sent_at, prev_ignored_streak)
  VALUES (p_profile, p.cadence, p.event_id, st.first_alert_at IS NULL, p.is_paused_notice, p_now,
          st.last_normal_sent_at, COALESCE(st.ignored_streak, 0))
  RETURNING id INTO v_email;

  -- _p1810_cand was filled by _message_alert_plan_for above, in this transaction
  INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger)
  SELECT p_profile, c.message_id, v_email, c.conversation_id, c.trigger
    FROM _p1810_cand c
   WHERE c.message_id = ANY (p.message_ids)
  ON CONFLICT (profile_id, message_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  IF v_n = 0 THEN
    DELETE FROM public.message_alert_emails WHERE id = v_email;
    RETURN;
  END IF;

  UPDATE public.message_alert_state
     SET first_alert_at = COALESCE(first_alert_at, p_now),
         last_normal_sent_at = CASE WHEN p.cadence = 'normal' THEN p_now ELSE last_normal_sent_at END,
         ignored_streak      = CASE WHEN p.cadence = 'normal' THEN p.new_streak ELSE ignored_streak END,
         paused_at           = CASE WHEN p.cadence = 'normal' AND p.is_paused_notice THEN p_now ELSE paused_at END
   WHERE profile_id = p_profile;

  RETURN QUERY SELECT v_email, p.cadence, v_n;
END;
$$;

-- P1810's hand-over check, with a branch for the call emails: their own switch, and a call or request left to tell about.
CREATE OR REPLACE FUNCTION public.message_alert_begin_send(p_email uuid, p_now timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s  public.message_alert_settings;
  em public.message_alert_emails;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  SELECT * INTO em FROM public.message_alert_emails WHERE id = p_email FOR UPDATE;
  IF NOT FOUND OR em.status NOT IN ('claimed', 'retry') THEN
    RETURN false;
  END IF;
  IF s.id IS NULL
     OR NOT (CASE WHEN em.cadence IN ('missed_call', 'call_request') THEN s.missed_call_enabled ELSE s.enabled END) -- P1946
     OR EXISTS (SELECT 1 FROM public.email_kind_stops ks
                 WHERE ks.profile_id = em.profile_id AND ks.preference = 'messages')
     OR NOT EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = em.profile_id AND pf.email IS NOT NULL)
     OR (CASE em.cadence -- P1946
              WHEN 'missed_call' THEN NOT EXISTS (SELECT 1 FROM public.message_alert_missed_calls_live(p_email, p_now))
              WHEN 'call_request' THEN public._message_alert_request_refusal(em.request_id) IS NOT NULL
              ELSE NOT EXISTS (SELECT 1 FROM public.message_alert_email_items_live(p_email)) END) THEN
    PERFORM public._message_alert_release(p_email, 'cancelled', 'stopped or nothing left unread at hand-over');
    RETURN false;
  END IF;
  UPDATE public.message_alert_emails
     SET status = 'sending', attempts = attempts + 1, attempt_started_at = p_now
   WHERE id = p_email;
  RETURN true;
END;
$$;

-- The switch (service role, on purpose). Turning it on stamps the start: no earlier call is ever mailed.
CREATE OR REPLACE FUNCTION public.message_alerts_set_missed_calls(p_enabled boolean)
RETURNS TABLE (missed_call_enabled boolean, missed_call_since timestamptz)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.message_alert_settings s
     SET missed_call_enabled = p_enabled,
         missed_call_since = CASE WHEN p_enabled AND NOT s.missed_call_enabled THEN now()
                                  WHEN p_enabled THEN COALESCE(s.missed_call_since, now())
                                  ELSE s.missed_call_since END,
         updated_at = now()
   WHERE s.id
  RETURNING s.missed_call_enabled, s.missed_call_since;
$$;

-- The call P1810's tick made, now also used for a request. p_wait: seconds the job waits before it looks.
CREATE OR REPLACE FUNCTION public._message_alerts_post(p_wait integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'send_message_alerts_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    RAISE WARNING 'send_message_alerts_tick: vault config missing (url: %, secret: %, jwt: %) — skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := jsonb_build_object('wait', p_wait),
    timeout_milliseconds := 60000
  );
END
$function$;

-- P1810's tick, with two changes: it also runs when only the call emails are on, and _message_alerts_post makes the call.
CREATE OR REPLACE FUNCTION public.send_message_alerts_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  -- Nothing to do while both switches are off: no request at all.
  IF COALESCE((SELECT enabled OR missed_call_enabled FROM public.message_alert_settings WHERE id), false) THEN
    PERFORM public._message_alerts_post(0);
  END IF;
END
$function$;

-- ============================================================================
-- 6. Grants, and the check that they are what they should be
-- ============================================================================
REVOKE ALL ON FUNCTION public._chat_call_request_body(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.request_chat_call(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_chat_call(uuid, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.chat_call_request_state(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_request_state(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public._message_alert_call_refusal(uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._message_alert_take_unread(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._message_alert_request_refusal(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.message_alert_claim_requests(timestamptz, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_claim_requests(timestamptz, text[]) TO service_role;
REVOKE ALL ON FUNCTION public.message_alert_request_live(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_request_live(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.message_alert_claim_missed_calls(timestamptz, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_alert_missed_calls_live(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_alerts_set_missed_calls(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_claim_missed_calls(timestamptz, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.message_alert_missed_calls_live(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.message_alerts_set_missed_calls(boolean) TO service_role;
REVOKE ALL ON FUNCTION public._message_alerts_post(integer) FROM PUBLIC, anon, authenticated, service_role;

DO $grants$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND (p.proname ~ '^_?message_alert' OR p.proname IN ('send_message_alerts_tick', '_chat_call_request_body'))
  LOOP
    IF has_function_privilege('anon', f.sig, 'EXECUTE') OR has_function_privilege('authenticated', f.sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1946 grant check: a client role can execute %', f.sig;
    END IF;
  END LOOP;
  FOR f IN SELECT unnest(ARRAY['public.request_chat_call(uuid,text,uuid)', 'public.chat_call_request_state(uuid)',
                               'public.edit_chat_message(uuid,text)']) AS sig LOOP
    IF has_function_privilege('anon', f.sig, 'EXECUTE') OR NOT has_function_privilege('authenticated', f.sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1946 grant check: wrong grants on %', f.sig;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.message_alert_calls', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('anon', 'public.message_alert_calls', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated', 'public.chat_messages', 'INSERT,UPDATE,DELETE')
     OR has_column_privilege('authenticated', 'public.chat_messages', 'call_request', 'INSERT,UPDATE') THEN
    RAISE EXCEPTION 'P1946 grant check: a client role can write where it must not';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';
