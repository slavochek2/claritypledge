-- P1738 Part B: ring the store app through Firebase when P1711 rings, and stop it when the ring ends.
--
-- diffed against: 20261128073637_p1738_push_registrations_fix_3.sql (push_registrations, register_push_token),
--   the live P1711 definitions of chat_call_ring, chat_call_respond and _chat_call_end (read from TEST 2026-12-08),
--   20261124031404_p1711_room_calls.sql (the vault + pg_net pattern of _chat_call_call_sweep).
-- client-safe: no table a client reads changes shape; P1711's functions are NOT changed. One new RPC is granted to
--   anon and authenticated (chat_call_ring_token_act), whose only authority is the call's own ring token.
--
-- What it does:
--   1. chat_call_ring_tokens: one ring token per ringing call, stored as a SHA-256 hash, NEVER on chat_calls (that table
--      is in the realtime feed the caller's page reads). No client can read or write it (RLS on, no policy, no grant).
--   2. A trigger on chat_calls queues one post to the call-push function (pg_net, sent only if the transaction commits):
--      'ring' for a row inserted ringing (P1711's chat_call_ring returned 'ringing' for a row it created: busy rows are
--      inserted already ended, a repeated Call and both-pressed insert nothing, group and event calls have no ring_until),
--      'stop' when a ringing row gets ended_at or answered_at (every path: respond, the both-pressed answer, the sweep,
--      a stale ring ended by the next ring). A missing setting or a failed queue never fails the ring (WARNING only).
--   3. chat_call_push_ring / chat_call_push_stop / chat_call_push_drop: what the call-push function reads and writes,
--      service role only. They return only registrations whose sign-in session is still live, and delete the rest.
--   4. chat_call_ring_token_act: the lock-screen path into P1711's respond logic for two actions, each usable once:
--      'ringing' (sets rang_at, as a ringing tab does) and 'decline' (ends the call as declined). Same lock order as
--      chat_call_respond (the pass lock, then the row), so it cannot race an Accept or a cancel. Dead once the ring ends.
--   5. A daily sweep: registrations not refreshed for 90 days, and ring tokens of rings that ended or never stopped.
--
-- Vault entries this needs (names start chat_call_, so test lanes drop them, lanectl VAULT_DENY_PREFIXES):
--   chat_call_push_url (the call-push function URL), chat_call_push_secret (equals the function's CALL_PUSH_SECRET),
--   and the existing chat_call_anon_key (the gateway's JWT).

-- 1. Ring tokens.
CREATE TABLE IF NOT EXISTS public.chat_call_ring_tokens (
  call_id      uuid PRIMARY KEY REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL CHECK (length(token_hash) = 32),
  ringing_used boolean NOT NULL DEFAULT false,
  decline_used boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.chat_call_ring_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_call_ring_tokens FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS chat_call_ring_tokens_user_idx ON public.chat_call_ring_tokens (user_id);

-- 2. The trigger.
CREATE OR REPLACE FUNCTION public._chat_call_push_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind   text;
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.ring_until IS NOT NULL AND NEW.ended_at IS NULL AND NEW.answered_at IS NULL THEN
      v_kind := 'ring';
    END IF;
  ELSIF OLD.ring_until IS NOT NULL AND OLD.ended_at IS NULL AND OLD.answered_at IS NULL
        AND (NEW.ended_at IS NOT NULL OR NEW.answered_at IS NOT NULL) THEN
    v_kind := 'stop';
  END IF;
  IF v_kind IS NULL THEN
    RETURN NULL;
  END IF;
  -- A failed send never fails the ring (Solution 4): the browser tabs still ring as P1711 designs.
  BEGIN
    SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'chat_call_push_url';
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'chat_call_push_secret';
    SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_call_anon_key';
    IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
      RAISE WARNING '_chat_call_push_notify: vault config missing (url: %, secret: %, jwt: %), no push',
        (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
      RETURN NULL;
    END IF;
    PERFORM net.http_post(
      url     := v_url,
      headers := jsonb_build_object(
                   'Content-Type',  'application/json',
                   'Authorization', 'Bearer ' || v_jwt,
                   'x-push-secret', v_secret),
      body    := jsonb_build_object('kind', v_kind, 'call', NEW.id),
      timeout_milliseconds := 15000);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_chat_call_push_notify: % (%), no push', SQLSTATE, v_kind;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_push_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS chat_calls_push_ring ON public.chat_calls;
CREATE TRIGGER chat_calls_push_ring
  AFTER INSERT ON public.chat_calls
  FOR EACH ROW EXECUTE FUNCTION public._chat_call_push_notify();
DROP TRIGGER IF EXISTS chat_calls_push_stop ON public.chat_calls;
CREATE TRIGGER chat_calls_push_stop
  AFTER UPDATE OF ended_at, answered_at ON public.chat_calls
  FOR EACH ROW EXECUTE FUNCTION public._chat_call_push_notify();

-- The person called's live registrations; deletes the ones whose session ended (Solution 3).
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
    FROM public.push_registrations r WHERE r.user_id = p_user;
  RETURN v_tokens;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_push_tokens(uuid) FROM PUBLIC, anon, authenticated;

-- 3a. What a ring push sends. NULL when the call no longer rings (it ended or was answered before the post ran).
-- Stores the ring token's hash (the function mints the token and never stores it).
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
    'tokens', to_jsonb(public._chat_call_push_tokens(v_callee)));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_ring(uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_ring(uuid, bytea) TO service_role;

-- 3b. What a stop push sends: why the ring stopped, and to which phones. Deletes the ring token (it dies with the ring).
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
    'tokens', to_jsonb(public._chat_call_push_tokens(v_callee)));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_stop(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_stop(uuid) TO service_role;

-- 3c. A token Firebase reports unregistered is deleted (Solution 3).
CREATE OR REPLACE FUNCTION public.chat_call_push_drop(p_token text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.push_registrations r WHERE r.token = p_token;
$$;
REVOKE ALL ON FUNCTION public.chat_call_push_drop(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_push_drop(text) TO service_role;

-- 4. The lock-screen path. The token is the only authority; every refusal is the same error, so nothing is learned.
CREATE OR REPLACE FUNCTION public.chat_call_ring_token_act(p_call uuid, p_token text, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c record;
  t record;
BEGIN
  IF p_call IS NULL OR p_action IS NULL OR p_action NOT IN ('ringing', 'decline')
     OR p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  -- The same order as chat_call_respond: the pass lock, then the call row, so an Accept and a Decline are serialised.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  SELECT k.* INTO t FROM public.chat_call_ring_tokens k WHERE k.call_id = p_call FOR UPDATE;
  IF c.id IS NULL OR t.call_id IS NULL OR t.token_hash <> sha256(convert_to(p_token, 'UTF8')) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  -- The token dies when the ring ends: answered, ended, or past its deadline changes nothing.
  IF c.ended_at IS NOT NULL OR c.answered_at IS NOT NULL OR now() >= c.ring_until THEN
    RETURN jsonb_build_object('status', 'over');
  END IF;
  IF p_action = 'ringing' THEN
    IF NOT t.ringing_used AND public._chat_call_may(t.user_id, c.conversation_id) THEN
      UPDATE public.chat_calls x SET rang_at = now() WHERE x.id = c.id AND x.rang_at IS NULL;
    END IF;
    UPDATE public.chat_call_ring_tokens k SET ringing_used = true WHERE k.call_id = c.id;
    RETURN jsonb_build_object('status', 'ringing');
  END IF;
  IF t.decline_used THEN
    RETURN jsonb_build_object('status', 'used');
  END IF;
  UPDATE public.chat_call_ring_tokens k SET decline_used = true WHERE k.call_id = c.id;
  PERFORM public._chat_call_end(c.id, 'declined');
  RETURN jsonb_build_object('status', 'declined');
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_ring_token_act(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.chat_call_ring_token_act(uuid, text, text) TO anon, authenticated;

-- 5. The daily sweep (retention, Solution 3).
CREATE OR REPLACE FUNCTION public.push_registrations_sweep()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.push_registrations r WHERE r.updated_at < now() - interval '90 days';
  DELETE FROM public.chat_call_ring_tokens t WHERE t.created_at < now() - interval '1 day';
$$;
REVOKE ALL ON FUNCTION public.push_registrations_sweep() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'push_registrations_sweep';
    PERFORM cron.schedule('push_registrations_sweep', '41 3 * * *', 'SELECT public.push_registrations_sweep()');
  ELSE
    RAISE WARNING 'push_registrations_sweep: pg_cron is missing, the job is not scheduled';
  END IF;
END $$;
