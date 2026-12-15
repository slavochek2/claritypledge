-- Migration: P1809 — guests join a meeting from a link with a name, as a held account they can claim later
-- Spec: features/p1809_meeting_placeholder_guests.md
-- diffed against: 20261211100048_p1800_new_groups.sql (_circle_host), 20261208135956_p1748_meeting_chats.sql
--   (circle_info), 20261209114918_p1748_barred_waiters.sql (circle_waiting), 20261201091603_p1751_chat_search_and_handle_dm.sql
--   (can_message_profile, can_message_by_handle, find_profile_by_handle), 20261212030114_p1822_running_meeting_owner_not_joiner.sql
--   (chat_call_issue_pass) and TEST's live get_profile_by_id. Every changed line carries "P1809".
--
-- A held account is an anonymous auth user: signed in, role `authenticated`, no email. To every policy and function written
-- before today it is an ordinary signed-in person, so it is DENIED BY DEFAULT in three places:
--   1. _held_gate(), run by the API before every request: a held caller may read the tables and call the functions
--      listed there, and nothing else. A table or function added later is refused until someone lists it.
--   2. A restrictive "no held accounts" policy on every table outside the meeting. The gate sees only the first table
--      of a request; an embedded one (?select=*,other(*)), realtime and storage are stopped here.
--   3. The functions on the list check meeting membership themselves (P1748), and a held account is a member only of
--      meetings a host let it into.
-- When the account gains a login, its next token is no longer anonymous and all of this stops applying.
--
-- client-safe: everything new asks for an anonymous token, which no shipped client has. circle_waiting gains one column at
-- the end (the shipped client reads columns by name). profiles.email may be empty for a held account only.
--
-- Rollback of the gate alone: ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';

SET LOCAL lock_timeout = '3s';

-- ============================================================================
-- 1. Who is held
-- ============================================================================
-- The caller, from the signed token (no table read: policies and the gate ask this on every request).
CREATE OR REPLACE FUNCTION public._is_held_caller()
RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) $$;
REVOKE ALL ON FUNCTION public._is_held_caller() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._is_held_caller() TO anon, authenticated, service_role;

-- Anyone, from the auth record.
CREATE OR REPLACE FUNCTION public._is_held_account(p_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_uid AND u.is_anonymous) $$;
REVOKE ALL ON FUNCTION public._is_held_account(uuid) FROM PUBLIC, anon, authenticated;

-- Seated in a running meeting now.
CREATE OR REPLACE FUNCTION public._held_in_meeting(p_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_circle_members m JOIN public.chat_conversations c ON c.id = m.conversation_id
                  WHERE m.profile_id = p_uid AND m.left_at IS NULL AND c.kind = 'circle' AND c.closed_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public._held_in_meeting(uuid) FROM PUBLIC, anon, authenticated;

-- Whose profile a held caller may read: their own, and people of meetings they are in now (also people who have left,
-- whose messages stay).
CREATE OR REPLACE FUNCTION public._held_sees_profile(p_profile uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_profile = auth.uid() OR EXISTS (
    SELECT 1 FROM public.chat_circle_members me
      JOIN public.chat_conversations c ON c.id = me.conversation_id AND c.kind = 'circle' AND c.closed_at IS NULL
      JOIN public.chat_circle_members other ON other.conversation_id = me.conversation_id AND other.profile_id = p_profile
     WHERE me.profile_id = auth.uid() AND me.left_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public._held_sees_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._held_sees_profile(uuid) TO authenticated;

-- ============================================================================
-- 2. A profile without an email: held accounts only
-- ============================================================================
ALTER TABLE public.profiles ALTER COLUMN email DROP NOT NULL;

CREATE OR REPLACE FUNCTION public._profile_email_required()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS NULL AND NOT public._is_held_account(NEW.id) THEN
    RAISE EXCEPTION 'a profile needs an email' USING ERRCODE = '23502', COLUMN = 'email', TABLE = 'profiles';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._profile_email_required() FROM PUBLIC, anon, authenticated;
-- zz_: after guard_profile_trust_columns, which sets the email of a client's own insert.
DROP TRIGGER IF EXISTS zz_p1809_email_required ON public.profiles;
CREATE TRIGGER zz_p1809_email_required BEFORE INSERT OR UPDATE OF email ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._profile_email_required();

-- When the account gains its login, its profile gains the email and counts as verified, as any confirmed sign-up does. In the
-- database, because the confirming link is often opened in another browser, where our return page has no session to finish with.
CREATE OR REPLACE FUNCTION public._held_account_claimed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles p SET email = NEW.email, is_verified = true
   WHERE p.id = NEW.id AND p.email IS NULL;
  RETURN NEW;
EXCEPTION WHEN unique_violation THEN
  -- Another profile still carries this address: the login is kept, and the return page reports the clash.
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_account_claimed() FROM PUBLIC, anon, authenticated;
-- Also runs when an ordinary sign-up confirms its email, and changes nothing there: that profile has its email.
DROP TRIGGER IF EXISTS zz_p1809_held_account_claimed ON auth.users;
CREATE TRIGGER zz_p1809_held_account_claimed AFTER UPDATE ON auth.users
  FOR EACH ROW WHEN (NOT NEW.is_anonymous AND NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL
                     AND (OLD.is_anonymous OR OLD.email IS NULL OR OLD.email_confirmed_at IS NULL))
  EXECUTE FUNCTION public._held_account_claimed();

-- Whoever proves the login now owns the account, so browsers signed in to it as a guest are signed out: a stranger could have typed
-- someone else's address into their own guest account and kept reading it. Keyed on the moment the account stops being a guest, which
-- the auth server writes before it opens the new session; ordinary accounts never pass through it. An access token already handed out
-- still says "guest" until it runs out, so the guest rules bind it.
CREATE OR REPLACE FUNCTION public._held_claim_ends_sessions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM auth.sessions s WHERE s.user_id = NEW.id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_claim_ends_sessions() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_claim_ends_sessions ON auth.users;
CREATE TRIGGER zz_p1809_held_claim_ends_sessions AFTER UPDATE ON auth.users
  FOR EACH ROW WHEN (OLD.is_anonymous AND NOT NEW.is_anonymous) EXECUTE FUNCTION public._held_claim_ends_sessions();

-- ============================================================================
-- 3. The door: a name and the accepted terms make the held account's profile
-- ============================================================================
CREATE OR REPLACE FUNCTION public.guest_enter(p_name text, p_terms_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  -- Invisible and direction-changing characters go: a name made of them shows as nothing, or as another name, in the host's list.
  v_name text := btrim(regexp_replace(regexp_replace(COALESCE(p_name, ''), '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
                                      '[[:cntrl:][:space:]]+', ' ', 'g'));
BEGIN
  IF v_uid IS NULL OR NOT public._is_held_caller() OR NOT public._is_held_account(v_uid) THEN
    RAISE EXCEPTION 'guest: not a guest account' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 60 OR public.is_reserved_agent_name(v_name) THEN
    RAISE EXCEPTION 'guest: bad name' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_terms_version, '') !~ '^v[0-9]{1,3}\.[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'guest: bad terms version' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.profiles (id, email, name, slug, has_pledged, is_verified, accepted_terms_version)
  VALUES (v_uid, NULL, v_name, 'guest-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), false, false, p_terms_version)
  -- The host let in the name they saw: once seated in a meeting it stays.
  ON CONFLICT (id) DO UPDATE SET name = CASE WHEN public._held_in_meeting(v_uid) THEN public.profiles.name ELSE EXCLUDED.name END,
                                 accepted_terms_version = EXCLUDED.accepted_terms_version;
  INSERT INTO public.terms_acceptances (user_id, terms_version, acceptance_mode)
  VALUES (v_uid, p_terms_version, 'explicit')
  ON CONFLICT (user_id, terms_version) DO NOTHING;
  RETURN jsonb_build_object('id', v_uid);
END;
$$;
REVOKE ALL ON FUNCTION public.guest_enter(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guest_enter(text, text) TO authenticated;

-- The record a guest's recording in the meeting hangs on (enter/join_transcribe_room ask for one of the caller's own). A
-- registered person's browser inserts it; the table is closed to a guest, so this makes exactly that row.
CREATE OR REPLACE FUNCTION public.guest_recording_session(p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
BEGIN
  IF v_uid IS NULL OR NOT public._is_held_caller() OR NOT public._held_in_meeting(v_uid) THEN
    RAISE EXCEPTION 'guest: not in a meeting' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.clarity_sessions s WHERE s.creator_profile_id = v_uid AND s.created_at > now() - interval '1 day') >= 100 THEN
    RAISE EXCEPTION 'guest: too many recordings today' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.clarity_sessions (creator_name, creator_profile_id, state, demo_status, partnership_status, is_private)
  VALUES (left(COALESCE(NULLIF(btrim(p_name), ''), 'Guest'), 100), v_uid, '{}'::jsonb, 'waiting', 'pending', false)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.guest_recording_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guest_recording_session(text) TO authenticated;

-- Which members are guests, for the people panel. Members only.
CREATE OR REPLACE FUNCTION public.circle_guests(p_conversation uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.profile_id FROM public.chat_circle_members m
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL
     AND public._circle_is_member(p_conversation, auth.uid())
     AND public._is_held_account(m.profile_id);
$$;
REVOKE ALL ON FUNCTION public.circle_guests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.circle_guests(uuid) TO authenticated;

-- ============================================================================
-- 4. Existing functions that must know about guests
-- ============================================================================
CREATE OR REPLACE FUNCTION public._circle_host(p_conversation uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT m.profile_id
    FROM public.chat_circle_members m
    JOIN public.chat_conversations c ON c.id = m.conversation_id
   WHERE m.conversation_id = p_conversation AND m.left_at IS NULL AND c.closed_at IS NULL
     AND NOT public._is_held_account(m.profile_id) -- P1809: a guest never becomes the host
   ORDER BY (m.way IS DISTINCT FROM 'host'), m.joined_at, m.profile_id
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.circle_info(p_conversation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._circle_is_member(p_conversation, v_uid) THEN
    RAISE EXCEPTION 'chat: conversation not available' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'code', (SELECT l.code FROM public.chat_circle_links l WHERE l.conversation_id = p_conversation),
    'is_host', COALESCE(public._circle_host(p_conversation) = v_uid, false),
    'members', public._circle_count(p_conversation),
    'cap', public._circle_cap());
END;
$function$;

-- One more column: the return type changes, so it is dropped and made again with the same grants.
DROP FUNCTION IF EXISTS public.circle_waiting(uuid);
CREATE OR REPLACE FUNCTION public.circle_waiting(p_conversation uuid)
 RETURNS TABLE(profile_id uuid, name text, avatar_url text, avatar_color text, has_pledged boolean, requested_at timestamp with time zone, is_guest boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p.id, p.name, p.avatar_url, p.avatar_color, COALESCE(p.has_pledged, false), r.requested_at,
         public._is_held_account(p.id) -- P1809
    FROM public.chat_circle_requests r
    JOIN public.profiles p ON p.id = r.profile_id
   WHERE r.conversation_id = p_conversation AND r.status = 'waiting'
     AND (SELECT auth.uid()) IS NOT NULL
     AND public._circle_host(p_conversation) = (SELECT auth.uid())
     AND NOT public._chat_blocked_either((SELECT auth.uid()), r.profile_id)
     AND NOT public._circle_barred(r.profile_id) -- P1748 review round 8
   ORDER BY r.requested_at, p.id
   LIMIT 20;
$function$;
REVOKE ALL ON FUNCTION public.circle_waiting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.circle_waiting(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_message_profile(p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND p_other IS NOT NULL
     AND p_other <> auth.uid()
     AND NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (auth.uid(), p_other))
     AND NOT public._chat_blocked_either(auth.uid(), p_other)
     AND NOT public._is_held_account(p_other) -- P1809
     AND EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = p_other
          AND (
            EXISTS (SELECT 1 FROM public.chat_conversations c
                     WHERE c.kind = 'dm'
                       AND c.dm_user_a = LEAST(auth.uid(), p_other)
                       AND c.dm_user_b = GREATEST(auth.uid(), p_other))
            OR public._chat_shared_reason(auth.uid(), p_other) IS NOT NULL
            OR p.is_admin = true
          )
     );
$function$;

CREATE OR REPLACE FUNCTION public.can_message_by_handle(p_handle text, p_expected uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_handle text := public._normalize_chat_handle(p_handle);
  v_count  integer;
  v_other  uuid;
BEGIN
  IF v_uid IS NULL OR v_handle IS NULL OR p_expected IS NULL OR p_expected = v_uid THEN
    RETURN false;
  END IF;
  -- Resolve unambiguously before eligibility filters so case-variant collisions fail closed.
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);
  IF v_count <> 1 OR v_other IS DISTINCT FROM p_expected THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other))
     OR public._is_held_account(v_other) THEN -- P1809: a guest is reachable only inside the meeting
    RETURN false;
  END IF;
  IF public._chat_blocked_either(v_uid, v_other) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_profile_by_handle(p_handle text)
 RETURNS TABLE(id uuid, name text, slug text, avatar_url text, avatar_color text, can_message boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_handle text := public._normalize_chat_handle(p_handle);
  v_count  integer;
  v_other  uuid;
BEGIN
  IF v_uid IS NULL OR v_handle IS NULL THEN
    RETURN;
  END IF;
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);
  IF v_count <> 1 OR v_other IS NULL OR v_other = v_uid THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other))
     OR public._is_held_account(v_other) THEN -- P1809: a guest is reachable only inside the meeting
    RETURN;
  END IF;
  IF public._chat_blocked_either(v_uid, v_other) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.slug, p.avatar_url, p.avatar_color, public.can_message_profile(p.id)
    FROM public.profiles p
   WHERE p.id = v_other;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_by_id(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_result jsonb;
  v_is_self boolean;
  v_public_optin boolean;
BEGIN
  SELECT
    auth.uid() = p.id,
    (COALESCE(p.is_verified, false) AND COALESCE(p.has_pledged, false)) OR (auth.uid() = p.id),
    jsonb_build_object(
      'id',                           p.id,
      'slug',                         p.slug,
      'name',                         p.name,
      'role',                         p.role,
      'created_at',                   p.created_at,
      'is_verified',                  p.is_verified,
      'avatar_color',                 p.avatar_color,
      'avatar_url',                   p.avatar_url,
      'avatar_provider',              p.avatar_provider,
      'pledge_version',               p.pledge_version,
      'has_pledged',                  p.has_pledged,
      'bio',                          p.bio,
      'links',                        p.links,
      'banner_url',                   p.banner_url,
      'banner_mobile_url',            p.banner_mobile_url,
      'banner_credit',                p.banner_credit,
      'banner_generation_attempted',  p.banner_generation_attempted,
      'is_test_account',              p.is_test_account
    )
  INTO v_is_self, v_public_optin, v_result
  FROM public.profiles p
  WHERE p.id = p_id
    AND (NOT public._is_held_caller() OR public._held_sees_profile(p.id)); -- P1809

  IF v_result IS NULL THEN
    RETURN NULL;
  END IF;

  -- email: own row only
  v_result := v_result || jsonb_build_object(
    'email',
    CASE WHEN v_is_self THEN (SELECT email FROM public.profiles WHERE id = p_id) ELSE NULL END
  );

  -- linkedin_url / reason: public-by-design for verified+pledged, else own row only
  v_result := v_result || jsonb_build_object(
    'linkedin_url',
    CASE WHEN v_public_optin THEN (SELECT linkedin_url FROM public.profiles WHERE id = p_id) ELSE NULL END,
    'reason',
    CASE WHEN v_public_optin THEN (SELECT reason FROM public.profiles WHERE id = p_id) ELSE NULL END
  );

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.chat_call_issue_pass(p_uid uuid, p_conversation uuid, p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l                  record;
  v_call             uuid;
  v_start            timestamptz;
  v_ends             timestamptz;
  v_meter            record;
  v_n                integer;
  v_pass             bigint;
  v_kind             text;
  v_event_id         uuid;
  v_event            record;
  v_host             uuid;
  v_latest_end       timestamptz;
  v_is_event_meeting boolean := false;
  v_open_at          timestamptz;
  v_close_at         timestamptz;
  v_cap              integer;
  v_new_ends         timestamptz;
  v_dm               record;
  v_retry            integer;
  v_grace_until      timestamptz;  -- P1822
  v_others           integer;      -- P1822
  v_starter          uuid;         -- P1809: whose call a new one is
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();

  -- Access, blocks and the chat's switch: the one rule, called (raises 42501 or 55000).
  PERFORM public.chat_call_check_join(p_uid, p_conversation);

  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = p_uid) THEN
    RAISE EXCEPTION 'calls: not open' USING ERRCODE = 'CC001';
  END IF;

  -- r3: one pass decision at a time across the account (it was per chat), so the per-person, rate and account-line
  -- checks cannot be overshot by simultaneous passes in different chats. The sweep takes the same lock per call.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));

  -- Fail closed when the sweep (the only enforcement of removal, the hour and the counters) has stopped. Only a call
  -- running for longer than the stale window counts, so the first minutes of a new call after an idle stretch pass.
  IF EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  -- Idle too: the sweep proves itself at least every 15 minutes (_chat_call_has_work), so a success older than 20 means
  -- the scheduler or the function path is down, and a first call would run with nothing to end it.
  IF COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.idle_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;

  SELECT m.minutes, m.mb INTO v_meter FROM public.chat_call_meter m WHERE m.month = public._chat_call_month();
  IF COALESCE(v_meter.minutes, 0) >= l.month_minutes OR COALESCE(v_meter.mb, 0) >= l.month_mb THEN
    RAISE EXCEPTION 'calls: month used' USING ERRCODE = 'CC002';
  END IF;

  -- P1787: an account in chat_call_share_exempt skips both halves of the per-person share; the month's pools still apply.
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = p_uid)
     AND (SELECT COALESCE(sum(s.minutes_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_minutes THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;
  -- The data share too (10% of the month's data), counted as the data this person received.
  IF NOT EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = p_uid)
     AND (SELECT COALESCE(sum(s.mb_credited), 0) FROM public.chat_call_seen s
       WHERE s.user_id = p_uid AND s.joined_at >= (public._chat_call_month()::timestamp AT TIME ZONE 'UTC')) >= l.person_mb THEN
    RAISE EXCEPTION 'calls: share used' USING ERRCODE = 'CC006';
  END IF;

  SELECT cv.kind, cv.event_id INTO v_kind, v_event_id
    FROM public.chat_conversations cv WHERE cv.id = p_conversation;
  SELECT c.id, c.started_at, c.ends_at INTO v_call, v_start, v_ends
    FROM public.chat_calls c WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL;

  -- P1805 S2: the per-person rate counts different calls, so a pass for the running call this person already started
  -- or joined in the last 5 minutes is free against it; the 12-pass backstop still counts it. Before any write below.
  v_retry := public._chat_call_rate_retry(p_uid, p_conversation, v_call, false);
  IF v_retry IS NOT NULL THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007', DETAIL = v_retry::text;
  END IF;

  -- P1746: Event meeting rooms (meeting_mode = 'online_cp')
  IF v_kind = 'event' AND v_event_id IS NOT NULL THEN
    SELECT e.id, e.host_id, e.status, e.datetime, e.duration_minutes, e.meeting_mode
      INTO v_event
      FROM public.events e
     WHERE e.id = v_event_id;

    IF v_event.id IS NOT NULL AND v_event.meeting_mode = 'online_cp' THEN
      v_is_event_meeting := true;
      v_host := v_event.host_id;

      IF v_event.status = 'cancelled' THEN
        RAISE EXCEPTION 'calls: meeting cancelled' USING ERRCODE = 'CC014';
      END IF;

      -- event_rsvps has no status column; cancelling an RSVP deletes the row.
      IF p_uid IS DISTINCT FROM v_event.host_id
         AND NOT EXISTS (
           SELECT 1 FROM public.event_rsvps r
            WHERE r.event_id = v_event.id AND r.profile_id = p_uid
         ) THEN
        RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = '42501';
      END IF;

      v_open_at := v_event.datetime - l.event_open_before;
      v_latest_end := v_event.datetime + l.event_max_duration;
      v_close_at := CASE
        WHEN v_event.duration_minutes IS NOT NULL AND v_event.duration_minutes > 0 THEN
          LEAST(
            v_event.datetime + make_interval(mins => v_event.duration_minutes) + l.event_grace_after,
            v_event.datetime + l.event_max_duration
          )
        ELSE
          v_event.datetime + l.event_max_duration
      END;
      -- P1822: a limited host's meeting runs at most the Free call length from its start.
      -- A meeting whose host account was erased (host_id NULL) follows whoever started the call, as the sweep does.
      v_close_at := LEAST(v_close_at, public._plan_call_end_cap(
        CASE WHEN v_call IS NULL THEN COALESCE(v_host, p_uid)  -- this person starts the call
             ELSE COALESCE(v_host, (SELECT x.started_by FROM public.chat_calls x WHERE x.id = v_call)) END,  -- never the joiner's plan
        COALESCE(v_start, now())));

      IF now() < v_open_at THEN
        RAISE EXCEPTION 'calls: meeting not open' USING ERRCODE = 'CC015';
      END IF;

      IF now() >= v_close_at THEN
        RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
      END IF;

      -- Sync active call ends_at when the event schedule was edited live.
      IF v_call IS NOT NULL AND v_ends IS DISTINCT FROM v_close_at THEN
        UPDATE public.chat_calls SET ends_at = v_close_at WHERE id = v_call;
        v_ends := v_close_at;
      END IF;
    END IF;
  END IF;

  IF v_kind = 'dm' THEN
    -- P1711 D18: a direct call is made only by chat_call_ring, and connects only once answered. So a late Accept can
    -- never start a new call here with the roles swapped, and an Accept on one device cannot be raced by another.
    SELECT c.started_by, c.answered_at, w.answered_session INTO v_dm
      FROM public.chat_calls c LEFT JOIN public.chat_call_watch w ON w.call_id = c.id WHERE c.id = v_call;
    IF v_call IS NULL OR v_dm.answered_at IS NULL THEN
      RAISE EXCEPTION 'calls: not answered' USING ERRCODE = 'CC012';
    END IF;
    -- The person called connects first from the session that accepted; after that the takeover rule (D8) applies.
    IF v_dm.started_by IS DISTINCT FROM p_uid
       AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = v_call AND pa.user_id = p_uid)
       AND v_dm.answered_session IS DISTINCT FROM p_session THEN
      RAISE EXCEPTION 'calls: answered elsewhere' USING ERRCODE = 'CC013';
    END IF;
  END IF;

  IF v_call IS NOT NULL AND v_ends <= now() THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  END IF;

  v_cap := CASE WHEN v_is_event_meeting THEN l.event_people_per_call ELSE l.people_per_call END;

  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    -- Fix: the host is read only as the scalar v_host, and only for an event meeting. The P1746 form read the record
    -- field in one AND chain; preparing that condition resolves the field's type, so wherever the record was never
    -- assigned (a dm, a non-event group, an event chat with no event) joining an existing call raised 55000 'record
    -- "v_event" is not assigned yet', which call-pass answers as `refused`.
    IF v_is_event_meeting THEN
      IF p_uid IS DISTINCT FROM v_host
         AND NOT EXISTS (SELECT 1 FROM public._chat_call_people(v_call) pp WHERE pp.user_id = v_host) THEN
        -- Reserve 1 seat for the host when the host is not yet in the room.
        IF v_n >= v_cap - 1 THEN
          RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
        END IF;
      ELSIF v_n >= v_cap THEN
        RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
      END IF;
    ELSIF v_n >= v_cap THEN
      RAISE EXCEPTION 'calls: call full' USING ERRCODE = 'CC004';
    END IF;
  END IF;

  -- P1822: a limited host's call holds 2; each further person gets 5 minutes (once per call), then CC020.
  IF v_call IS NOT NULL THEN
    SELECT count(*) INTO v_others FROM public._chat_call_people(v_call) pp WHERE pp.user_id <> p_uid;
    v_grace_until := public._plan_pass_grace(v_call, COALESCE(v_host, public._plan_call_host(v_call)), p_uid, v_others);
  END IF;

  -- r4 (Opus M-A): (call, person) pairs, not people. The engine's account cap counts connections, and one person in
  -- many calls at once holds one per call; counting each person once let one account fill many rooms. The caller's
  -- own place in THIS call (a rejoin) is not counted again.
  SELECT count(*) INTO v_n
    FROM public.chat_calls c, LATERAL public._chat_call_people(c.id) pp
   WHERE c.ended_at IS NULL
     AND (c.id IS DISTINCT FROM v_call OR pp.user_id <> p_uid);
  IF v_n >= l.people_account THEN
    RAISE EXCEPTION 'calls: busy' USING ERRCODE = 'CC005';
  END IF;

  IF v_call IS NULL THEN
    -- P1809 D5: a call a guest opens in the meeting is the meeting host's call, with the host's limits; with no host
    -- left there is no one to carry it. (A circle only: a guest is a member of nothing else.)
    v_starter := p_uid;
    IF public._is_held_account(p_uid) THEN
      v_starter := public._circle_host(p_conversation);
      IF v_starter IS NULL THEN
        RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
      END IF;
    END IF;
    v_new_ends := CASE
      WHEN v_is_event_meeting THEN v_close_at
      -- P1822: a limited host's new call ends at the Free call length.
      ELSE LEAST(now() + make_interval(mins => l.call_minutes), public._plan_call_end_cap(v_starter, now()))
    END;
    INSERT INTO public.chat_calls (conversation_id, ends_at, started_by)
    VALUES (p_conversation, v_new_ends, v_starter)
    RETURNING id, started_at, ends_at INTO v_call, v_start, v_ends;
    INSERT INTO public.chat_call_watch (call_id) VALUES (v_call);
    -- P1711 D26: a group or event call's start line, unread for the others. _chat_call_end removes it again if nobody
    -- ever connects (a failed engine step, a press and leave).
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
    VALUES (p_conversation, p_uid, jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', v_call)::text,
            'message', 'call_unread');
    UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = p_conversation;
  END IF;

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id) VALUES (v_call, p_uid, p_session)
  RETURNING id INTO v_pass;

  RETURN jsonb_build_object(
    'call_id', v_call,
    'started_at', v_start,
    'ends_at', v_ends,
    'pass_id', v_pass,
    'room_cap', v_cap,
    -- P1787: an event meeting's latest possible end (start + event_max_duration; null for any other call). The browser's
    -- own time limit never fires before it, and its presence turns on the alone check (20 minutes, Stay). A scalar set
    -- inside the event branch, never v_event read here: an unassigned record cannot be read (P1746 fix).
    'meeting_latest_end', v_latest_end,
    -- P1822: the end of this person's grace in a limited host's call (null when none); call-pass caps the token.
    'grace_until', v_grace_until
  );
END;
$function$;

-- ============================================================================
-- 5. Nothing a guest makes is public
-- ============================================================================
CREATE OR REPLACE FUNCTION public._held_nothing_public()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.visibility = 'public'::public.content_visibility AND public._is_held_caller() THEN
    RAISE EXCEPTION 'guest: sign up to publish' USING ERRCODE = '42501', HINT = 'p1809_guest';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_nothing_public() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_nothing_public ON public.points;
CREATE TRIGGER zz_p1809_held_nothing_public BEFORE INSERT OR UPDATE OF visibility ON public.points
  FOR EACH ROW EXECUTE FUNCTION public._held_nothing_public();
DROP TRIGGER IF EXISTS zz_p1809_held_nothing_public ON public.stories;
CREATE TRIGGER zz_p1809_held_nothing_public BEFORE INSERT OR UPDATE OF visibility ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public._held_nothing_public();

-- Nobody has a direct chat with a guest, whichever function would start it; a guest sits in a meeting only through a host's
-- admission from the waiting list ('link'), never by being added.
CREATE OR REPLACE FUNCTION public._held_no_direct_chat()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF public._is_held_account(NEW.dm_user_a) OR public._is_held_account(NEW.dm_user_b) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_no_direct_chat() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_no_direct_chat ON public.chat_conversations;
CREATE TRIGGER zz_p1809_held_no_direct_chat BEFORE INSERT ON public.chat_conversations
  FOR EACH ROW WHEN (NEW.kind = 'dm') EXECUTE FUNCTION public._held_no_direct_chat();

CREATE OR REPLACE FUNCTION public._held_seated_by_host()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF public._is_held_account(NEW.profile_id) THEN
    RAISE EXCEPTION 'guest: only let in from the waiting list' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_seated_by_host() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_seated_by_host ON public.chat_circle_members;
CREATE TRIGGER zz_p1809_held_seated_by_host BEFORE INSERT OR UPDATE OF way, left_at ON public.chat_circle_members
  FOR EACH ROW WHEN (NEW.left_at IS NULL AND NEW.way IS DISTINCT FROM 'link') EXECUTE FUNCTION public._held_seated_by_host();

-- A guest records inside a meeting chat only: never a recording of their own, nor one of an event or with no chat.
CREATE OR REPLACE FUNCTION public._held_records_in_chat()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_conv uuid;
BEGIN
  IF NOT public._is_held_caller() THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'transcribe_rooms' THEN v_conv := NEW.conversation_id;
  ELSE SELECT r.conversation_id INTO v_conv FROM public.transcribe_rooms r WHERE r.id = NEW.room_id; END IF;
  IF v_conv IS NULL OR NOT public._circle_is_member(v_conv, auth.uid()) THEN
    RAISE EXCEPTION 'guest: sign up to continue' USING ERRCODE = '42501', HINT = 'p1809_guest';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_records_in_chat() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_records_in_chat ON public.transcribe_rooms;
CREATE TRIGGER zz_p1809_held_records_in_chat BEFORE INSERT ON public.transcribe_rooms
  FOR EACH ROW EXECUTE FUNCTION public._held_records_in_chat();
DROP TRIGGER IF EXISTS zz_p1809_held_records_in_chat ON public.transcribe_room_members;
CREATE TRIGGER zz_p1809_held_records_in_chat BEFORE INSERT ON public.transcribe_room_members
  FOR EACH ROW EXECUTE FUNCTION public._held_records_in_chat();

-- A guest uses the Mirror, Clarify and voice notes only while in a meeting. Without this a stranger with no meeting link could
-- spend the AI budget every member shares. Both tables are written by server code too, so the rule sits on the tables.
CREATE OR REPLACE FUNCTION public._held_only_in_meeting()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_who uuid := CASE WHEN TG_TABLE_NAME = 'chat_messages' THEN (to_jsonb(NEW) ->> 'author_id')::uuid
                           ELSE (to_jsonb(NEW) ->> 'owner_id')::uuid END;
BEGIN
  IF public._is_held_account(v_who) AND NOT public._held_in_meeting(v_who) THEN
    RAISE EXCEPTION 'guest: sign up to continue' USING ERRCODE = '42501', HINT = 'p1809_guest';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_only_in_meeting() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_only_in_meeting ON public.mirror_ai_spend;
CREATE TRIGGER zz_p1809_held_only_in_meeting BEFORE INSERT ON public.mirror_ai_spend
  FOR EACH ROW EXECUTE FUNCTION public._held_only_in_meeting();
DROP TRIGGER IF EXISTS zz_p1809_held_only_in_meeting ON public.chat_messages;
CREATE TRIGGER zz_p1809_held_only_in_meeting BEFORE INSERT ON public.chat_messages
  FOR EACH ROW WHEN (NEW.author_id IS NOT NULL AND NEW.system_kind IS DISTINCT FROM 'circle_event') -- "left the meeting" is written after they left
  EXECUTE FUNCTION public._held_only_in_meeting();

-- A guest who leaves or is removed stops recording at once (transcribe-slice and the upload refuse an ended capture).
CREATE OR REPLACE FUNCTION public._held_left_stops_recording()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF public._is_held_account(NEW.profile_id) THEN
    UPDATE public.transcribe_room_members m SET capture_ended_at = now()
      FROM public.transcribe_rooms r
     WHERE r.id = m.room_id AND r.conversation_id = NEW.conversation_id AND m.profile_id = NEW.profile_id AND m.capture_ended_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_left_stops_recording() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_p1809_held_left_stops_recording ON public.chat_circle_members;
CREATE TRIGGER zz_p1809_held_left_stops_recording AFTER UPDATE OF left_at ON public.chat_circle_members
  FOR EACH ROW WHEN (OLD.left_at IS NULL AND NEW.left_at IS NOT NULL) EXECUTE FUNCTION public._held_left_stops_recording();

-- ============================================================================
-- 6. Tables: closed to held accounts unless listed
-- ============================================================================
-- The tables a meeting reads. Their own policies already require chat membership (or are public content anyone signed out
-- can read). _held_gate reads the same list.
CREATE OR REPLACE FUNCTION public._held_tables()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT ARRAY[
  'profiles', 'agent_accounts', -- agent_accounts: which names are agents, readable signed out
  'chat_conversations', 'chat_messages', 'chat_message_reactions', 'chat_member_state', 'chat_calls', 'chat_blocks',
  'chat_listening_optins', 'call_listening_rounds', 'call_listening_checks', 'call_listening_declines',
  'points', 'point_positions', 'stories', 'story_points',
  'clarify_drafts', 'clarify_sources', 'clarify_source_lines', 'clarify_thread_starts',
  'transcribe_rooms', 'transcribe_room_members', 'transcribe_messages', 'transcribe_room_transcripts',
  'transcribe_room_transcription_jobs', 'mirror_jobs'
]::text[] $$;
REVOKE ALL ON FUNCTION public._held_tables() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._held_tables() TO anon, authenticated, service_role;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_catalog.pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND NOT c.relname = ANY (public._held_tables())
     ORDER BY c.relname
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS p1809_no_held_accounts ON public.%I', r.relname);
    EXECUTE format('CREATE POLICY p1809_no_held_accounts ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
                   'USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()))', r.relname);
  END LOOP;
  FOR r IN SELECT unnest(public._held_tables()) AS relname LOOP
    PERFORM 1 FROM pg_catalog.pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname = r.relname AND c.relrowsecurity;
    IF NOT FOUND THEN RAISE EXCEPTION 'p1809: no row-secured table %', r.relname; END IF;
    EXECUTE format('DROP POLICY IF EXISTS p1809_no_held_accounts ON public.%I', r.relname);
  END LOOP;
END $$;

DROP POLICY IF EXISTS p1809_held_sees_meeting_people ON public.profiles;
CREATE POLICY p1809_held_sees_meeting_people ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_profile(id));

-- The transcript tables' own policies ask for a seat in the recording, which outlives the meeting seat. For a guest both count.
CREATE OR REPLACE FUNCTION public._held_sees_room(p_room uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.transcribe_rooms r WHERE r.id = p_room AND public._circle_is_member(r.conversation_id, auth.uid())) $$;
REVOKE ALL ON FUNCTION public._held_sees_room(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._held_sees_room(uuid) TO authenticated;

DROP POLICY IF EXISTS p1809_held_sees_meeting_rooms ON public.transcribe_rooms;
CREATE POLICY p1809_held_sees_meeting_rooms ON public.transcribe_rooms AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_room(id));
DROP POLICY IF EXISTS p1809_held_sees_meeting_rooms ON public.transcribe_room_members;
CREATE POLICY p1809_held_sees_meeting_rooms ON public.transcribe_room_members AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_room(room_id));
DROP POLICY IF EXISTS p1809_held_sees_meeting_rooms ON public.transcribe_messages;
CREATE POLICY p1809_held_sees_meeting_rooms ON public.transcribe_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_room(room_id));
DROP POLICY IF EXISTS p1809_held_sees_meeting_rooms ON public.transcribe_room_transcripts;
CREATE POLICY p1809_held_sees_meeting_rooms ON public.transcribe_room_transcripts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_room(room_id));
DROP POLICY IF EXISTS p1809_held_sees_meeting_rooms ON public.transcribe_room_transcription_jobs;
CREATE POLICY p1809_held_sees_meeting_rooms ON public.transcribe_room_transcription_jobs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public._is_held_caller()) OR public._held_sees_room(room_id));

-- The cleaned transcript goes through functions that ask for the recording seat only; a guest must also still be in the meeting.
CREATE OR REPLACE FUNCTION public.get_my_clean_transcript(p_room_id uuid)
 RETURNS TABLE(job_id uuid, member_id uuid, display_name text, chunk_ms bigint, text text, incomplete boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT t.job_id, t.member_id, tm.display_name, t.chunk_ms, t.text, t.member_id = ANY (j.incomplete_member_ids)
    FROM public.transcribe_room_members me
    JOIN public.transcribe_round_clean_jobs j
      ON EXISTS (SELECT 1 FROM jsonb_array_elements(j.seats) s WHERE s ->> 'member_id' = me.id::text)
    JOIN public.transcribe_clean_texts t ON t.job_id = j.id
    JOIN public.transcribe_room_members tm ON tm.id = t.member_id
   WHERE me.room_id = p_room_id AND me.profile_id = auth.uid() AND auth.uid() IS NOT NULL
     AND (NOT public._is_held_caller() OR public._held_sees_room(p_room_id)) -- P1809
     -- only the caller's OWN span in the room (first Continue to end of capture): a chunk is 60 s long, so it counts from the
     -- moment its end passes the join. A late joiner never gets the text from before they were there.
     AND t.chunk_ms + 60000 > (extract(epoch FROM me.joined_at) * 1000)::bigint
     AND t.chunk_ms < (extract(epoch FROM COALESCE(me.capture_ended_at, now())) * 1000)::bigint
   ORDER BY t.chunk_ms, t.member_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_clean_transcript_sections(p_room_id uuid)
 RETURNS TABLE(job_id uuid, kind text, place text, round_no integer, table_no integer, window_start timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT j.id, j.kind, j.place, er.round_no, j.table_no, j.window_start
    FROM public.transcribe_room_members me
    JOIN public.transcribe_round_clean_jobs j
      ON EXISTS (SELECT 1 FROM jsonb_array_elements(j.seats) s WHERE s ->> 'member_id' = me.id::text)
    LEFT JOIN public.event_rounds er ON er.id = j.round_id
   WHERE me.room_id = p_room_id AND me.profile_id = auth.uid() AND auth.uid() IS NOT NULL
     AND (NOT public._is_held_caller() OR public._held_sees_room(p_room_id)) -- P1809
   ORDER BY j.window_start, j.id;
$function$;

-- The call is the meeting for a guest (founder, 2026-12-15): when the chat's call ends, its guests leave the meeting chat,
-- so nothing of it stays open to them (chat, Mirror, Clarify, recording). A guest who presses Leave leaves it from the
-- screen (circle_leave); this covers the call ending, and a guest who closed the tab instead.
CREATE OR REPLACE FUNCTION public._held_call_ended()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_circle_members m SET left_at = now()
   WHERE m.conversation_id = NEW.conversation_id AND m.left_at IS NULL AND public._is_held_account(m.profile_id);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._held_call_ended() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS p1809_held_call_ended ON public.chat_calls;
CREATE TRIGGER p1809_held_call_ended AFTER UPDATE OF ended_at ON public.chat_calls
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION public._held_call_ended();

DROP POLICY IF EXISTS p1809_no_held_accounts ON storage.objects;
CREATE POLICY p1809_no_held_accounts ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public._is_held_caller())) WITH CHECK (NOT (SELECT public._is_held_caller()));

-- ============================================================================
-- 7. The gate: what a held caller may ask the API for
-- ============================================================================
CREATE OR REPLACE FUNCTION public._held_functions()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT ARRAY[
  -- the door and the meeting
  'guest_enter', 'circle_peek', 'circle_ask', 'circle_cancel_ask', 'circle_info', 'circle_members', 'circle_guests', 'circle_leave',
  -- their own account
  'get_profile_by_id', 'get_my_blocks', 'erase_my_account',
  -- the chat
  'get_my_chats', 'send_chat_message', 'edit_chat_message', 'delete_chat_message', 'add_chat_reaction', 'remove_chat_reaction',
  'mark_chat_read', 'get_thread_stats', 'list_chat_points', 'my_chat_bound_story_ids', 'point_chat_shared',
  -- the call
  'chat_calls_mine', 'chat_call_offered', 'chat_call_plan_state', 'chat_call_still_here'
  ,'chat_my_access', 'circle_event_text', 'set_chat_state',
  -- transcription of the meeting (joining or opening a recording outside a chat is refused by a trigger, section 5)
  'get_chat_live_transcription', 'get_chat_transcription_processing', 'get_transcribe_room_by_code', 'guest_recording_session', 'enter_transcribe_room',
  'join_transcribe_room', 'touch_transcribe_room_capture', 'end_transcribe_room_capture', 'reserve_room_chunk_number',
  'reserve_room_chunk_number_after_gap', 'report_audio_flushed', 'get_my_room_transcription_states', 'get_my_transcript_thread',
  'get_my_clean_transcript', 'get_my_clean_transcript_sections',
  -- the Mirror agent and Clarify (the person's own Mirror; both read a chat only through _chat_access_since)
  'mirror_ask', 'mirror_request_reply', 'set_mirror_gender', 'get_clarify_thread', 'get_clarify_topics', 'clarify_topic_pick',
  'clarify_start', 'clarify_start_chat', 'clarify_start_recording', 'clarify_chat_message', 'clarify_message', 'clarify_another',
  'clarify_retry', 'clarify_mark_failed', 'clarify_guess_pick', 'clarify_tick_lines', 'clarify_draft_counts', 'clarify_draft_edit',
  'clarify_draft_delete', 'clarify_set_visibility', 'clarify_publish', 'clarify_story_edit', 'clarify_story_publish',
  -- listening rounds in the meeting's call
  'lg_get_chat_optins', 'lg_set_chat_optin', 'lg_start_round', 'lg_accept_round', 'lg_decline_round', 'lg_cancel_round',
  'lg_end_round', 'lg_submit_rating', 'lg_update_slider', 'lg_ring_bell', 'lg_get_round_badge', 'lg_get_round_topic_preview',
  'lg_list_canvas_round_points', 'get_my_open_round_seat', 'get_my_round_threads'
]::text[] $$;
REVOKE ALL ON FUNCTION public._held_functions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._held_functions() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._held_gate()
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  v_path   text;
  v_method text;
BEGIN
  IF NOT public._is_held_caller() THEN
    RETURN;
  END IF;
  v_path := COALESCE(current_setting('request.path', true), '');
  v_method := COALESCE(current_setting('request.method', true), '');
  IF v_path LIKE '/rpc/%' THEN
    IF substr(v_path, 6) = ANY (public._held_functions()) THEN RETURN; END IF;
  ELSIF v_method IN ('GET', 'HEAD') AND substr(v_path, 2) = ANY (public._held_tables()) THEN
    RETURN;
  END IF;
  RAISE EXCEPTION 'guest: sign up to continue' USING ERRCODE = '42501', HINT = 'p1809_guest';
END;
$$;
REVOKE ALL ON FUNCTION public._held_gate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._held_gate() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public._held_gate';
NOTIFY pgrst, 'reload config';
