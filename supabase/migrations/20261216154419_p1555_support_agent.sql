-- P1555: ClarityPledge Support. Its own tables, not a Clarity Chat conversation kind, so no chat feature
-- (forward, Clarify, calls, photos, voice, transcription, reactions, alerts, search) has a path into it:
-- the team may read these chats, so no other member's words may ever get in.
-- client-safe: new tables and functions only. Nothing existing is redefined.
-- Off by default: visibility 'off', AI off.
-- Rollback: DROP the functions and tables below; nothing else refers to them.

-- ============================================================================
-- 1. Settings
-- ============================================================================
-- visibility: who sees Support and may use it. ai_enabled: whether it answers; "Ask the team" does not read it.
CREATE TABLE public.support_settings (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  visibility text NOT NULL DEFAULT 'off' CHECK (visibility IN ('off', 'testers', 'everyone')),
  ai_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.support_settings (id) VALUES (true);

CREATE TABLE public.support_testers (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE
);

-- ============================================================================
-- 2. The chat
-- ============================================================================
CREATE TABLE public.support_chats (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- role 'sent': the receipt of an "Ask the team" email (its date; never the email's text).
CREATE TABLE public.support_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id     uuid NOT NULL REFERENCES public.support_chats(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('member', 'agent', 'sent')),
  body        text NOT NULL CHECK (char_length(body) <= 4000),
  links       text[] NOT NULL DEFAULT '{}',
  offer_team  boolean NOT NULL DEFAULT false,
  reply_to_id uuid REFERENCES public.support_messages(id) ON DELETE CASCADE,
  client_id   uuid,
  -- member rows only: what happened to the answer
  state       text CHECK (state IN ('running', 'done', 'failed', 'capped')),
  attempt     integer NOT NULL DEFAULT 0,
  started_at  timestamptz,
  error_code  text CHECK (error_code IS NULL OR char_length(error_code) <= 40),
  spend_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT support_messages_shape CHECK ((role = 'member') = (state IS NOT NULL)
    AND (role = 'agent') = (reply_to_id IS NOT NULL))
);
CREATE UNIQUE INDEX support_messages_client ON public.support_messages (chat_id, role, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX support_messages_one_reply ON public.support_messages (reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE INDEX support_messages_chat ON public.support_messages (chat_id, created_at, id);

-- Spending and sends outlive the account without naming it: the day's totals must keep counting them.
CREATE TABLE public.support_spend (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reserved_usd numeric(10, 6) NOT NULL CHECK (reserved_usd > 0),
  actual_usd   numeric(10, 6) CHECK (actual_usd IS NULL OR actual_usd >= 0),
  state        text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'settled', 'released')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_spend_day ON public.support_spend (created_at);
CREATE INDEX support_spend_owner ON public.support_spend (owner_id, created_at);

CREATE TABLE public.support_sends (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  client_id  uuid NOT NULL,
  state      text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'sent', 'failed')),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, client_id)
);
CREATE INDEX support_sends_day ON public.support_sends (created_at);

-- Who on the team opened whose chat. reader_id has no foreign key on purpose: a reader who deletes their
-- account must not erase the record. The member's side loses the name with the account.
CREATE TABLE public.support_reads (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reader_id uuid NOT NULL,
  owner_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  read_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_reads_at ON public.support_reads (read_at);
CREATE INDEX support_reads_owner ON public.support_reads (owner_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_settings', 'support_testers', 'support_chats', 'support_messages',
                           'support_spend', 'support_sends', 'support_reads'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

-- Members read their own chat and nothing else; nobody writes from the browser.
GRANT SELECT (id, owner_id, created_at) ON public.support_chats TO authenticated;
CREATE POLICY support_chats_own ON public.support_chats FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()));
GRANT SELECT (id, chat_id, role, body, links, offer_team, reply_to_id, client_id, state, started_at, created_at)
  ON public.support_messages TO authenticated;
CREATE POLICY support_messages_own ON public.support_messages FOR SELECT TO authenticated
  USING (chat_id IN (SELECT c.id FROM public.support_chats c WHERE c.owner_id = (SELECT auth.uid())));

-- ============================================================================
-- 3. Who may use it, and the limits
-- ============================================================================
CREATE FUNCTION public._support_visible(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid)
     AND NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p_uid) -- shared accounts: the next visitor would read it
     AND COALESCE((SELECT s.visibility = 'everyone'
                       OR (s.visibility = 'testers' AND EXISTS (SELECT 1 FROM public.support_testers t WHERE t.profile_id = p_uid))
                     FROM public.support_settings s WHERE s.id), false)
$$;

-- Answers only about the caller: the app shows Help by it.
CREATE FUNCTION public.support_my_access() RETURNS TABLE (visible boolean, ai_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.visible, v.visible AND COALESCE((SELECT s.ai_enabled FROM public.support_settings s WHERE s.id), false)
    FROM (SELECT public._support_visible(auth.uid()) AS visible) v
$$;

-- Numbers and their arithmetic: the spec's Cost Budget. reply_max_usd = (15000 in x $1.50 + 1200 out x $7.50) / 1e6 x 1.25.
CREATE FUNCTION public._support_limits() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'reply_max_usd',      0.0394,
    'person_daily_count', 30,
    'person_daily_usd',   1.20,
    'total_daily_usd',    3.00,
    'person_daily_sends', 3,
    'total_daily_sends',  30)
$$;

CREATE FUNCTION public._support_day() RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
$$;

-- Reserve one answer's worst-case price, or NULL when any limit would be passed. One lock serialises
-- every reservation, so concurrent questions cannot all see room.
CREATE FUNCTION public._support_reserve(p_owner uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_lim jsonb := public._support_limits();
  v_max numeric := (public._support_limits() ->> 'reply_max_usd')::numeric;
  v_n integer; v_person numeric; v_total numeric; v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('p1555_support_spend'));
  SELECT count(*) FILTER (WHERE s.owner_id = p_owner),
         COALESCE(sum(COALESCE(s.actual_usd, s.reserved_usd)) FILTER (WHERE s.owner_id = p_owner), 0),
         COALESCE(sum(COALESCE(s.actual_usd, s.reserved_usd)), 0)
    INTO v_n, v_person, v_total
    FROM public.support_spend s WHERE s.created_at >= public._support_day() AND s.state <> 'released';
  IF v_n >= (v_lim ->> 'person_daily_count')::integer
     OR v_person + v_max > (v_lim ->> 'person_daily_usd')::numeric
     OR v_total + v_max > (v_lim ->> 'total_daily_usd')::numeric THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.support_spend (owner_id, reserved_usd) VALUES (p_owner, v_max) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE FUNCTION public._support_chat_of(p_owner uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.support_chats (owner_id) VALUES (p_owner) ON CONFLICT (owner_id) DO NOTHING;
  SELECT c.id INTO v_id FROM public.support_chats c WHERE c.owner_id = p_owner;
  RETURN v_id;
END $$;

-- ============================================================================
-- 4. One question, one answer (called by the support-agent function with the service role)
-- ============================================================================
-- status: run (call the model) | done | running | capped | hidden | disabled. Idempotent per client id: a repeat
-- returns what the first one ended in, and a failed, capped or abandoned (90 s) question is tried again.
CREATE FUNCTION public._support_begin(p_owner uuid, p_client_id uuid, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_chat uuid; v_msg public.support_messages; v_spend uuid; v_body text := btrim(COALESCE(p_body, ''));
BEGIN
  IF NOT public._support_visible(p_owner) THEN RETURN jsonb_build_object('status', 'hidden'); END IF;
  IF NOT COALESCE((SELECT s.ai_enabled FROM public.support_settings s WHERE s.id), false) THEN
    RETURN jsonb_build_object('status', 'disabled');
  END IF;
  IF p_client_id IS NULL OR v_body = '' OR char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'support: bad question' USING ERRCODE = '22023';
  END IF;
  v_chat := public._support_chat_of(p_owner);
  PERFORM 1 FROM public.support_chats c WHERE c.id = v_chat FOR UPDATE; -- one question of a chat at a time from here
  SELECT * INTO v_msg FROM public.support_messages m
   WHERE m.chat_id = v_chat AND m.role = 'member' AND m.client_id = p_client_id;
  IF FOUND THEN
    IF v_msg.state = 'done' THEN RETURN jsonb_build_object('status', 'done', 'message_id', v_msg.id); END IF;
    IF v_msg.state = 'running' AND v_msg.started_at > now() - interval '90 seconds' THEN
      RETURN jsonb_build_object('status', 'running', 'message_id', v_msg.id);
    END IF;
  END IF;

  v_spend := public._support_reserve(p_owner);
  IF v_msg.id IS NULL THEN
    INSERT INTO public.support_messages (chat_id, role, body, client_id, state, attempt, started_at, spend_id)
    VALUES (v_chat, 'member', v_body, p_client_id, CASE WHEN v_spend IS NULL THEN 'capped' ELSE 'running' END,
            CASE WHEN v_spend IS NULL THEN 0 ELSE 1 END, now(), v_spend)
    RETURNING * INTO v_msg;
  ELSE
    UPDATE public.support_messages m
       SET state = CASE WHEN v_spend IS NULL THEN 'capped' ELSE 'running' END,
           attempt = m.attempt + CASE WHEN v_spend IS NULL THEN 0 ELSE 1 END,
           started_at = now(), spend_id = v_spend, error_code = NULL
     WHERE m.id = v_msg.id RETURNING * INTO v_msg;
  END IF;
  IF v_spend IS NULL THEN RETURN jsonb_build_object('status', 'capped', 'message_id', v_msg.id); END IF;

  RETURN jsonb_build_object(
    'status', 'run', 'message_id', v_msg.id, 'attempt', v_msg.attempt, 'question', v_msg.body,
    'name', (SELECT p.name FROM public.profiles p WHERE p.id = p_owner),
    -- newest first; the function keeps what fits
    'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('role', h.role, 'body', h.body) ORDER BY h.created_at DESC, h.id DESC)
      FROM (SELECT m.id, m.role, m.body, m.created_at FROM public.support_messages m
             WHERE m.chat_id = v_chat AND m.role IN ('member', 'agent') AND m.id <> v_msg.id
             ORDER BY m.created_at DESC, m.id DESC LIMIT 30) h), '[]'::jsonb));
END $$;

-- Both act only on their own attempt, so a late answer cannot overwrite a retry.
CREATE FUNCTION public._support_finish(p_message uuid, p_attempt integer, p_text text, p_links text[], p_offer_team boolean, p_cost numeric)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_msg public.support_messages;
BEGIN
  SELECT * INTO v_msg FROM public.support_messages m WHERE m.id = p_message FOR UPDATE;
  IF NOT FOUND OR v_msg.state <> 'running' OR v_msg.attempt <> p_attempt THEN RETURN false; END IF;
  INSERT INTO public.support_messages (chat_id, role, body, links, offer_team, reply_to_id)
  VALUES (v_msg.chat_id, 'agent', p_text, COALESCE(p_links, '{}'), COALESCE(p_offer_team, false), v_msg.id);
  UPDATE public.support_messages m SET state = 'done' WHERE m.id = v_msg.id;
  -- an unknown cost keeps the whole reservation
  UPDATE public.support_spend s SET state = 'settled', actual_usd = COALESCE(p_cost, s.reserved_usd)
   WHERE s.id = v_msg.spend_id AND s.state = 'reserved';
  RETURN true;
END $$;

-- p_cost 0: the model was never called or took nothing (released). NULL: unknown, the reservation is kept.
CREATE FUNCTION public._support_fail(p_message uuid, p_attempt integer, p_code text, p_cost numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_msg public.support_messages;
BEGIN
  SELECT * INTO v_msg FROM public.support_messages m WHERE m.id = p_message FOR UPDATE;
  IF NOT FOUND OR v_msg.state <> 'running' OR v_msg.attempt <> p_attempt THEN RETURN; END IF;
  UPDATE public.support_messages m SET state = 'failed', error_code = left(p_code, 40) WHERE m.id = v_msg.id;
  UPDATE public.support_spend s
     SET state = CASE WHEN p_cost = 0 THEN 'released' ELSE 'settled' END,
         actual_usd = CASE WHEN p_cost = 0 THEN NULL ELSE COALESCE(p_cost, s.reserved_usd) END
   WHERE s.id = v_msg.spend_id AND s.state = 'reserved';
END $$;

-- ============================================================================
-- 5. Ask the team. Reads neither the AI switch nor the accepted terms.
-- ============================================================================
-- status: send | already | sending | capped | hidden
CREATE FUNCTION public._support_send_begin(p_owner uuid, p_client_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_lim jsonb := public._support_limits(); v_send public.support_sends; v_mine integer; v_all integer;
BEGIN
  IF NOT public._support_visible(p_owner) THEN RETURN 'hidden'; END IF;
  IF p_client_id IS NULL THEN RAISE EXCEPTION 'support: bad request' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('p1555_support_send'));
  SELECT * INTO v_send FROM public.support_sends s WHERE s.owner_id = p_owner AND s.client_id = p_client_id;
  IF FOUND AND v_send.state = 'sent' THEN RETURN 'already'; END IF;
  IF FOUND AND v_send.state = 'sending' AND v_send.attempted_at > now() - interval '2 minutes' THEN RETURN 'sending'; END IF;
  -- a failed send does not use up the day
  SELECT count(*) FILTER (WHERE s.owner_id = p_owner), count(*) INTO v_mine, v_all
    FROM public.support_sends s WHERE s.created_at >= public._support_day() AND s.state <> 'failed'
     AND s.id IS DISTINCT FROM v_send.id;
  IF v_mine >= (v_lim ->> 'person_daily_sends')::integer OR v_all >= (v_lim ->> 'total_daily_sends')::integer THEN
    RETURN 'capped';
  END IF;
  INSERT INTO public.support_sends (owner_id, client_id) VALUES (p_owner, p_client_id)
  ON CONFLICT (owner_id, client_id) DO UPDATE SET state = 'sending', attempted_at = now();
  RETURN 'send';
END $$;

CREATE FUNCTION public._support_send_finish(p_owner uuid, p_client_id uuid, p_ok boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.support_sends s SET state = CASE WHEN p_ok THEN 'sent' ELSE 'failed' END
   WHERE s.owner_id = p_owner AND s.client_id = p_client_id AND s.state = 'sending';
  IF FOUND AND p_ok THEN
    INSERT INTO public.support_messages (chat_id, role, body, client_id)
    VALUES (public._support_chat_of(p_owner), 'sent', '', p_client_id)
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- ============================================================================
-- 6. The team (admins only)
-- ============================================================================
-- No message text here: reading words always goes through admin_support_chat, which logs.
CREATE FUNCTION public.admin_support_chats()
RETURNS TABLE (owner_id uuid, name text, questions bigint, unanswered bigint, asked_team bigint, last_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  RETURN QUERY
    SELECT c.owner_id, p.name,
           count(*) FILTER (WHERE m.role = 'member'),
           count(*) FILTER (WHERE m.role = 'member' AND m.state <> 'done') + count(*) FILTER (WHERE m.offer_team),
           count(*) FILTER (WHERE m.role = 'sent'),
           max(m.created_at)
      FROM public.support_chats c
      JOIN public.profiles p ON p.id = c.owner_id
      JOIN public.support_messages m ON m.chat_id = c.id
     GROUP BY c.owner_id, p.name
     ORDER BY max(m.created_at) DESC
     LIMIT 500;
END $$;

CREATE FUNCTION public.admin_support_chat(p_owner uuid)
RETURNS TABLE (id uuid, role text, body text, links text[], offer_team boolean, state text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  IF NOT EXISTS (SELECT 1 FROM public.support_chats c WHERE c.owner_id = p_owner) THEN RETURN; END IF;
  INSERT INTO public.support_reads (reader_id, owner_id) VALUES (auth.uid(), p_owner);
  RETURN QUERY
    SELECT m.id, m.role, m.body, m.links, m.offer_team, m.state, m.created_at
      FROM public.support_messages m JOIN public.support_chats c ON c.id = m.chat_id
     WHERE c.owner_id = p_owner
     ORDER BY m.created_at, m.id;
END $$;

-- ============================================================================
-- 7. Grants
-- ============================================================================
REVOKE ALL ON FUNCTION
  public._support_visible(uuid), public._support_limits(), public._support_day(), public._support_reserve(uuid),
  public._support_chat_of(uuid), public._support_begin(uuid, uuid, text),
  public._support_finish(uuid, integer, text, text[], boolean, numeric), public._support_fail(uuid, integer, text, numeric),
  public._support_send_begin(uuid, uuid), public._support_send_finish(uuid, uuid, boolean),
  public.support_my_access(), public.admin_support_chats(), public.admin_support_chat(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public._support_visible(uuid), public._support_begin(uuid, uuid, text),
  public._support_finish(uuid, integer, text, text[], boolean, numeric), public._support_fail(uuid, integer, text, numeric),
  public._support_send_begin(uuid, uuid), public._support_send_finish(uuid, uuid, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.support_my_access(), public.admin_support_chats(), public.admin_support_chat(uuid) TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_settings, public.support_testers TO service_role;

-- ============================================================================
-- 8. Daily clean-up: the record of who opened a chat is kept 12 months (Privacy Policy)
-- ============================================================================
CREATE FUNCTION public.support_daily() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.support_reads r WHERE r.read_at < now() - interval '12 months';
$$;
REVOKE ALL ON FUNCTION public.support_daily() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('support_daily', '41 3 * * *', 'SELECT public.support_daily()');
  ELSE
    RAISE WARNING 'support_daily: pg_cron is missing, the job is not scheduled';
  END IF;
END $$;
