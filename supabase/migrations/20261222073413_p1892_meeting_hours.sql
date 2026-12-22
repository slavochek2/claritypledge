-- P1892: one meeting-hours limit per host. No running call is cut for a month's limit, a call holds 14, groups hold
-- anyone, and the enforced plan numbers equal the pricing page.
--
-- 1. Columns: plan_usage.meeting_seconds (the host's month), chat_call_watch.counted_at / heard_at / resumed_until,
--    plan_settings.free_length_from, and plan_room_minutes (a transcription room's last counted minute).
-- 2. Limits: _plan_limits() (450 and 1,800 minutes of meetings, Free calls 45 minutes, Mirror 50 and 500; the two
--    transcription limits go), _chat_call_limits() (14 people; the two per-person share numbers go).
-- 3. The hours: who is out, what is left, and whether something may start (CC006 for the host, CC031 for anyone else).
-- 4. One function for a call's end (_chat_call_end_target), read by the pass, the ring, the answer, the sweep and a
--    plan change. It was written out five times.
-- 5. chat_call_issue_pass, chat_call_ring, chat_call_respond: the monthly limits are asked only where a call starts.
-- 6. chat_call_sweep_call: counts the host's time; no removal and no end for a monthly limit; at most 8 cameras counted.
-- 7. Transcription: counted by the sweep while a call runs in the chat, else once per clock minute of the room.
-- 8. my_plan(): the hours, the renewal, and per row whether the limit applies to this account.
-- 9. Groups: no size limit; one Create or Add names at most 20 people.
--
-- diffed against: 20261103090100_p1604_transcription_belongs_to_a_chat_rooms.sql (create_transcribe_room)
-- diffed against: 20261104100000_p1604_review_fixes.sql (enter_transcribe_room, _transcribe_roll_room)
-- diffed against: 20261125234241_p1711_call_round5n.sql (chat_call_respond)
-- diffed against: 20261209071914_p1805_call_rate_limits.sql (chat_call_ring)
-- diffed against: 20261210125134_p1827_call_size_30.sql (_chat_call_limits)
-- diffed against: 20261211100048_p1800_new_groups.sql (_circle_cap, _circle_people_check)
-- diffed against: 20261211100651_p1822_plans_and_limits.sql (_plan_limits, _plan_call_end_cap, _plan_transcribe_payer, my_plan)
-- diffed against: 20261211105113_p1822_review_fixes.sql (plan_transcribe_charge)
-- diffed against: 20261212023529_p1822_sweep_upgrade_after_deadline.sql (chat_call_sweep_call)
-- diffed against: 20261212025611_p1822_hostless_meeting_plan_owner.sql (_plan_refresh_call_ends)
-- diffed against: 20261214163515_p1809_guests_held_accounts.sql (chat_call_issue_pass)
-- client-safe: a deployed client reads CC006 as before ("You have used your calls for this month"); CC031 needs the
--   call-pass function deployed first (it answers 500 for a code it does not know). my_plan() keeps every key an open
--   tab reads. The function bodies are the live ones of 2026-12-22 with the lines marked P1892 changed.

-- ── 1. Columns ──────────────────────────────────────────────────────────────
ALTER TABLE public.plan_usage ADD COLUMN IF NOT EXISTS meeting_seconds integer NOT NULL DEFAULT 0 CHECK (meeting_seconds >= 0);
COMMENT ON COLUMN public.plan_usage.meeting_seconds IS
  'P1892: seconds of meetings this person hosted in the month (UTC), however many people were in them. transcription_seconds is still stored and refuses nothing.';

ALTER TABLE public.chat_call_watch
  ADD COLUMN IF NOT EXISTS counted_at    timestamptz,
  ADD COLUMN IF NOT EXISTS heard_at      timestamptz,
  ADD COLUMN IF NOT EXISTS resumed_until timestamptz;
COMMENT ON COLUMN public.chat_call_watch.counted_at IS 'P1892: up to when the sweep has looked at this call for the host''s hours.';
COMMENT ON COLUMN public.chat_call_watch.heard_at IS 'P1892: the last time the transcription attached to this call received sound.';
COMMENT ON COLUMN public.chat_call_watch.resumed_until IS
  'P1892: set when the call was started with no hours left, after a call that ended early in the same chat: that call''s deadline, which this one keeps.';

ALTER TABLE public.plan_settings ADD COLUMN IF NOT EXISTS free_length_from timestamptz NOT NULL DEFAULT now();
COMMENT ON COLUMN public.plan_settings.free_length_from IS
  'P1892: when Free calls became 45 minutes. A call started before it keeps the 90 minutes it began with.';

CREATE TABLE IF NOT EXISTS public.plan_room_minutes (
  room_id     uuid PRIMARY KEY REFERENCES public.transcribe_rooms(id) ON DELETE CASCADE,
  last_minute timestamptz NOT NULL
);
ALTER TABLE public.plan_room_minutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_room_minutes FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.plan_room_minutes IS
  'P1892: the last clock minute a transcription room without a running call added to its payer''s hours. Slices arrive per microphone; a minute counts once.';

-- ── 2. Limits ───────────────────────────────────────────────────────────────
-- Both return types change, so both are dropped first. Every reader names the columns it uses and is replaced below or
-- reads only columns that stay (_chat_call_rate_retry, _plan_grace_over, _plan_pass_grace, _plan_mirror_allowed,
-- chat_call_plan_state).
DROP FUNCTION public._plan_limits();
CREATE FUNCTION public._plan_limits()
RETURNS TABLE (
  free_call_minutes       integer,
  free_people_per_call    integer,
  grace_minutes           integer,
  free_meeting_minutes    integer,
  premium_meeting_minutes integer,
  free_mirror_replies     integer,
  premium_mirror_replies  integer
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  -- The pricing page's numbers (P1794, P1892): 45 minutes, 2 people, 7.5 and 30 hours, 50 and 500 messages.
  SELECT 45, 2, 5, 450, 1800, 50, 500;
$$;
REVOKE ALL ON FUNCTION public._plan_limits() FROM PUBLIC, anon, authenticated;

DROP FUNCTION public._chat_call_limits();
CREATE FUNCTION public._chat_call_limits()
RETURNS TABLE (people_per_call integer, people_account integer, month_minutes integer, month_mb numeric,
               passes_per_5min integer, call_minutes integer, sweep_stale interval, idle_stale interval,
               event_people_per_call integer, event_open_before interval, event_grace_after interval, event_max_duration interval)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  -- P1892: 14 people wherever the call is (was 30). month_minutes and month_mb protect the shared provider allowance:
  -- they refuse new calls and never end a running one.
  SELECT 14, 90, 4500, 45000::numeric, 6, 180, interval '3 minutes', interval '20 minutes',
         14, interval '45 minutes', interval '15 minutes', interval '180 minutes';
$$;
REVOKE ALL ON FUNCTION public._chat_call_limits() FROM PUBLIC, anon, authenticated;

-- ── 3. The host's hours ─────────────────────────────────────────────────────
-- True for an account the hours limit does not apply to: the emergency switch, or either exemption table.
CREATE FUNCTION public._plan_meeting_unlimited(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT public._plan_enforced()
      OR EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = p_uid)
      OR EXISTS (SELECT 1 FROM public.chat_call_share_exempt x WHERE x.user_id = p_uid);
$$;
REVOKE ALL ON FUNCTION public._plan_meeting_unlimited(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._plan_meeting_seconds_used(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT u.meeting_seconds FROM public.plan_usage u
                    WHERE u.user_id = p_uid AND u.month = (public._plan_month_start() AT TIME ZONE 'UTC')::date), 0);
$$;
REVOKE ALL ON FUNCTION public._plan_meeting_seconds_used(uuid) FROM PUBLIC, anon, authenticated;

-- NULL: no limit applies. Never below 0.
CREATE FUNCTION public._plan_meeting_seconds_left(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN p_uid IS NULL OR public._plan_meeting_unlimited(p_uid) THEN NULL
              ELSE GREATEST(0, 60 * CASE WHEN public._plan_is_premium(p_uid) THEN l.premium_meeting_minutes
                                         ELSE l.free_meeting_minutes END - public._plan_meeting_seconds_used(p_uid)) END
    FROM public._plan_limits() l;
$$;
REVOKE ALL ON FUNCTION public._plan_meeting_seconds_left(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._plan_out_of_hours(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT COALESCE(public._plan_meeting_seconds_left(p_uid) = 0, false); $$;
REVOKE ALL ON FUNCTION public._plan_out_of_hours(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._plan_add_meeting_seconds(p_uid uuid, p_seconds integer)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.plan_usage AS u (user_id, month, meeting_seconds)
  SELECT p_uid, (public._plan_month_start() AT TIME ZONE 'UTC')::date, p_seconds
   WHERE p_seconds > 0 AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_uid)
  ON CONFLICT (user_id, month) DO UPDATE SET meeting_seconds = u.meeting_seconds + EXCLUDED.meeting_seconds;
$$;
REVOKE ALL ON FUNCTION public._plan_add_meeting_seconds(uuid, integer) FROM PUBLIC, anon, authenticated;

-- May p_uid start something in this chat that uses p_payer's hours? With hours left: NULL. With none left, but after a
-- call in the same chat that ended before its deadline: that deadline, which the new call keeps (hanging up and a lost
-- connection look the same here). Otherwise refused: CC006 tells the host about their own hours, CC031 tells anyone
-- else only that the host has none left.
CREATE FUNCTION public._plan_assert_can_start(p_uid uuid, p_payer uuid, p_conversation uuid)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF NOT public._plan_out_of_hours(p_payer) THEN
    RETURN NULL;
  END IF;
  -- The chat's last call that connected. A ring nobody answered never connected and has no deadline to keep.
  SELECT c.ends_at INTO v_until FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NOT NULL
     AND (c.ring_until IS NULL OR c.answered_at IS NOT NULL)
     AND EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = c.id)
   ORDER BY c.started_at DESC LIMIT 1;
  IF v_until > now() THEN
    RETURN v_until;
  END IF;
  IF p_uid = p_payer THEN
    RAISE EXCEPTION 'calls: hours used' USING ERRCODE = 'CC006';
  END IF;
  RAISE EXCEPTION 'calls: host hours used' USING ERRCODE = 'CC031';
END;
$$;
REVOKE ALL ON FUNCTION public._plan_assert_can_start(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The app-wide allowance: refuses a new call, never a running one.
CREATE FUNCTION public._chat_call_assert_month()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.chat_call_meter m, public._chat_call_limits() l
              WHERE m.month = public._chat_call_month() AND (m.minutes >= l.month_minutes OR m.mb >= l.month_mb)) THEN
    RAISE EXCEPTION 'calls: month used' USING ERRCODE = 'CC002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_assert_month() FROM PUBLIC, anon, authenticated;

-- ── 4. When a call ends ─────────────────────────────────────────────────────
-- A limited host's call: 45 minutes from its start, or from an event's scheduled start when that is later, so opening
-- the room early does not eat the meeting. A call that began before free_length_from keeps its 90 from its own start.
DROP FUNCTION public._plan_call_end_cap(uuid, timestamptz);
CREATE FUNCTION public._plan_call_end_cap(p_host uuid, p_started timestamptz, p_scheduled timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN NOT public._plan_limited(p_host) THEN 'infinity'::timestamptz
    WHEN p_started < (SELECT s.free_length_from FROM public.plan_settings s WHERE s.id) THEN p_started + interval '90 minutes'
    ELSE GREATEST(p_started, p_scheduled) + make_interval(mins => (SELECT l.free_call_minutes FROM public._plan_limits() l))
  END;
$$;
REVOKE ALL ON FUNCTION public._plan_call_end_cap(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- The kept deadline of a call started with no hours left; 'infinity' for any other call, and once the host has hours
-- again (an upgrade, a new month).
CREATE FUNCTION public._plan_resumed_until(p_call uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT w.resumed_until FROM public.chat_call_watch w
                    WHERE w.call_id = p_call AND w.resumed_until IS NOT NULL
                      AND public._plan_out_of_hours(public._plan_call_host(p_call))), 'infinity'::timestamptz);
$$;
REVOKE ALL ON FUNCTION public._plan_resumed_until(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_call_end_target(p_call uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT LEAST(
           CASE WHEN e.id IS NULL THEN COALESCE(c.answered_at, c.started_at) + make_interval(mins => l.call_minutes)
                WHEN e.duration_minutes > 0 THEN
                  LEAST(e.datetime + make_interval(mins => e.duration_minutes) + l.event_grace_after,
                        e.datetime + l.event_max_duration)
                ELSE e.datetime + l.event_max_duration END,
           public._plan_call_end_cap(public._plan_call_host(c.id), COALESCE(c.answered_at, c.started_at), e.datetime),
           public._plan_resumed_until(c.id))
    FROM public.chat_calls c
   CROSS JOIN public._chat_call_limits() l
    LEFT JOIN public.chat_conversations cv ON cv.id = c.conversation_id
    LEFT JOIN public.events e ON cv.kind = 'event' AND e.id = cv.event_id AND e.meeting_mode = 'online_cp'
   WHERE c.id = p_call;
$$;
REVOKE ALL ON FUNCTION public._chat_call_end_target(uuid) FROM PUBLIC, anon, authenticated;

-- The sweep's count for one running call. p_people: different people connected now (0 when the engine has no room).
-- Counts the time since the last look, at most 3 minutes, while two people are connected or the attached transcription
-- heard something since then. An event adds nothing before its scheduled start unless its host has been in the call.
CREATE FUNCTION public._plan_count_call(p_call uuid, p_people integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_host  uuid := public._plan_call_host(p_call);
  v_from  timestamptz;
  v_heard timestamptz;
  v_floor timestamptz;
BEGIN
  SELECT COALESCE(w.counted_at, c.answered_at, c.started_at), w.heard_at INTO v_from, v_heard
    FROM public.chat_calls c JOIN public.chat_call_watch w ON w.call_id = c.id WHERE c.id = p_call;
  IF v_from IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.chat_call_watch w SET counted_at = now() WHERE w.call_id = p_call;
  IF v_host IS NULL OR NOT (p_people >= 2 OR COALESCE(v_heard > v_from, false)) THEN
    RETURN;
  END IF;
  SELECT LEAST(e.datetime, (SELECT min(s.joined_at) FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.user_id = v_host))
    INTO v_floor
    FROM public.chat_calls c
    JOIN public.chat_conversations cv ON cv.id = c.conversation_id AND cv.kind = 'event'
    JOIN public.events e ON e.id = cv.event_id AND e.meeting_mode = 'online_cp'
   WHERE c.id = p_call;
  -- Minutes the chat's transcription already added on its own before this call began are not added again.
  v_from := GREATEST(v_from, v_floor, now() - interval '3 minutes',
                     (SELECT max(m.last_minute) + interval '1 minute' FROM public.plan_room_minutes m
                        JOIN public.transcribe_rooms r ON r.id = m.room_id
                        JOIN public.chat_calls c ON c.conversation_id = r.conversation_id
                       WHERE c.id = p_call AND r.ended_at IS NULL));
  PERFORM public._plan_add_meeting_seconds(v_host, round(extract(epoch FROM now() - v_from))::integer);
END;
$$;
REVOKE ALL ON FUNCTION public._plan_count_call(uuid, integer) FROM PUBLIC, anon, authenticated;

-- ── 5. Starting and joining a call ──────────────────────────────────────────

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
  v_payer            uuid;         -- P1892: whose hours the call uses
  v_resume           timestamptz;  -- P1892
  v_left             integer;      -- P1892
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
        COALESCE(v_start, now()), v_event.datetime));
      -- P1892: a call restarted after the month's hours ran out keeps the ended call's deadline.
      v_close_at := LEAST(v_close_at, public._plan_resumed_until(v_call));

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
    -- P1892: the two monthly limits are asked only here, where a new call starts; a running call is always joined.
    PERFORM public._chat_call_assert_month();
    v_payer := COALESCE(v_host, v_starter);
    v_resume := public._plan_assert_can_start(p_uid, v_payer, p_conversation);
    v_new_ends := CASE
      WHEN v_is_event_meeting THEN v_close_at
      -- P1822: a limited host's new call ends at the Free call length.
      ELSE LEAST(now() + make_interval(mins => l.call_minutes), public._plan_call_end_cap(v_starter, now(), NULL))
    END;
    v_new_ends := LEAST(v_new_ends, COALESCE(v_resume, 'infinity'));
    INSERT INTO public.chat_calls (conversation_id, ends_at, started_by)
    VALUES (p_conversation, v_new_ends, v_starter)
    RETURNING id, started_at, ends_at INTO v_call, v_start, v_ends;
    INSERT INTO public.chat_call_watch (call_id, resumed_until) VALUES (v_call, v_resume);
    -- P1711 D26: a group or event call's start line, unread for the others. _chat_call_end removes it again if nobody
    -- ever connects (a failed engine step, a press and leave).
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
    VALUES (p_conversation, p_uid, jsonb_build_object('o', 'started', 's', 0, 'v', false, 'c', v_call)::text,
            'message', 'call_unread');
    UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = p_conversation;
  END IF;

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id) VALUES (v_call, p_uid, p_session)
  RETURNING id INTO v_pass;

  -- P1892: the host's own hours, when less is left than this call can last (an event's from its scheduled start). Only
  -- the host is ever told; null for everyone else.
  v_payer := public._plan_call_host(v_call);
  IF v_payer = p_uid THEN
    v_left := public._plan_meeting_seconds_left(p_uid);
    IF v_left >= extract(epoch FROM v_ends - GREATEST(now(), v_start, CASE WHEN v_is_event_meeting THEN v_open_at + l.event_open_before END)) THEN
      v_left := NULL;
    END IF;
  END IF;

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
    'grace_until', v_grace_until,
    -- P1892: whole minutes of the host's month left, only when the call can outlast them.
    'host_minutes_left', ceil(v_left / 60.0)::integer
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_call_ring(p_conversation uuid, p_video boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := (SELECT auth.uid());
  v_sess  uuid;
  l       record;
  cv      record;
  v_other uuid;
  c       record;
  v_call  uuid;
  v_busy  boolean;
  v_retry integer;
  v_resume timestamptz;  -- P1892
BEGIN
  v_sess := public._chat_call_my_session();
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT x.id, x.kind, x.dm_user_a, x.dm_user_b INTO cv FROM public.chat_conversations x WHERE x.id = p_conversation;
  -- Review round 3 (Opus 9): NOT IN is NULL, not true, when one side of the chat was erased; the check is written
  -- NULL-safe, so only the two people of the chat pass it.
  IF cv.id IS NULL OR cv.kind <> 'dm'
     OR NOT (COALESCE(v_uid = cv.dm_user_a, false) OR COALESCE(v_uid = cv.dm_user_b, false)) THEN
    RAISE EXCEPTION 'calls: not a direct chat' USING ERRCODE = 'CC010';
  END IF;
  v_other := CASE WHEN cv.dm_user_a = v_uid THEN cv.dm_user_b ELSE cv.dm_user_a END;

  -- The caller's own refusals keep their existing codes (raises 42501 or 55000, then CC001).
  PERFORM public.chat_call_check_join(v_uid, p_conversation);
  IF (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
    RAISE EXCEPTION 'calls: not open' USING ERRCODE = 'CC001';
  END IF;
  -- A person not offered calls is never rung: no row, so no event reaches them.
  IF NOT public._chat_call_may(v_other, p_conversation) THEN
    RAISE EXCEPTION 'calls: callee unavailable' USING ERRCODE = 'CC011';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));

  -- The pass function's refusals that apply before any media.
  -- The pass function's two sweep checks, unchanged: the sweep is what ends a ringing call at its deadline.
  IF EXISTS (SELECT 1 FROM public.chat_calls x WHERE x.ended_at IS NULL AND x.started_at < now() - l.sweep_stale)
     AND COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.sweep_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  IF COALESCE((SELECT st.last_ok_at FROM public.chat_call_sweep_state st WHERE st.id), '-infinity') < now() - l.idle_stale THEN
    RAISE EXCEPTION 'calls: sweep down' USING ERRCODE = 'CC003';
  END IF;
  -- This chat's unended call, if any.
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.conversation_id = p_conversation AND x.ended_at IS NULL FOR UPDATE;
  IF c.id IS NOT NULL THEN
    IF c.answered_at IS NOT NULL THEN
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'answered');
    ELSIF now() < c.ring_until AND c.started_by = v_other THEN
      -- Both pressed Call: the second press answers the first call.
      UPDATE public.chat_calls x SET answered_at = now() WHERE x.id = c.id;
      UPDATE public.chat_calls x SET ends_at = public._chat_call_end_target(x.id) WHERE x.id = c.id;
      UPDATE public.chat_call_watch w SET answered_session = v_sess WHERE w.call_id = c.id;
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'answered');
    ELSIF now() < c.ring_until THEN
      -- The caller pressed again while it rings: the same call.
      RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'ringing');
    ELSE
      PERFORM public._chat_call_end(c.id, 'missed');
    END IF;
  END IF;

  -- P1805: the per-person rate (different calls, and every pass) and the unanswered rule in this chat, with the wait
  -- until all of them clear as DETAIL in whole seconds (S3). Review round 2 (Codex 9) of P1711 still holds: the pass
  -- function's own rate is applied before ringing, so a caller out of passes is refused here, not after the answer.
  v_retry := public._chat_call_rate_retry(v_uid, p_conversation, NULL, true);
  IF v_retry IS NOT NULL THEN
    RAISE EXCEPTION 'calls: too many' USING ERRCODE = 'CC007', DETAIL = v_retry::text;
  END IF;

  -- P1892: the monthly limits, only here, where a new call would start: answering, or both ringing each other, never asks.
  PERFORM public._chat_call_assert_month();
  v_resume := public._plan_assert_can_start(v_uid, v_uid, p_conversation);

  -- The person called is being rung in another direct chat, or is ringing someone: busy. L1: decided before the row is
  -- written, and the row is written already ended, so no ringing call is ever published for it.
  v_busy := EXISTS (SELECT 1 FROM public.chat_calls x
                      JOIN public.chat_conversations y ON y.id = x.conversation_id AND y.kind = 'dm'
                     WHERE x.ended_at IS NULL AND x.answered_at IS NULL AND x.ring_until > now()
                       AND v_other IN (y.dm_user_a, y.dm_user_b));

  INSERT INTO public.chat_calls (conversation_id, ends_at, started_by, video, ring_until, ended_at, end_reason)
  VALUES (p_conversation,
          LEAST(now() + make_interval(mins => l.call_minutes), public._plan_call_end_cap(v_uid, now(), NULL),
                COALESCE(v_resume, 'infinity')),
          v_uid, COALESCE(p_video, false),
          now() + interval '45 seconds',
          CASE WHEN v_busy THEN now() END, CASE WHEN v_busy THEN 'busy' END)
  RETURNING id INTO v_call;

  IF v_busy THEN
    PERFORM public._chat_call_write_line(v_call);
    RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'busy');
  END IF;

  INSERT INTO public.chat_call_watch (call_id, resumed_until) VALUES (v_call, v_resume);
  RETURN public._chat_call_state(v_call) || jsonb_build_object('status', 'ringing');
END;
$function$
;

CREATE OR REPLACE FUNCTION public.chat_call_respond(p_call uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := (SELECT auth.uid());
  v_sess   uuid;
  c        record;
  cv       record;
  v_callee boolean;
  v_answer uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('ringing', 'accept', 'decline', 'cancel', 'expire', 'hang_up') THEN
    RAISE EXCEPTION 'calls: unknown action' USING ERRCODE = '22023';
  END IF;
  v_sess := public._chat_call_my_session();

  -- M3: who may act is decided without the account-wide lock, so a person in no call never waits on it or holds it up.
  -- A call's chat and its two people never change, so the check stays true once the lock is taken.
  SELECT x.id, x.conversation_id INTO c FROM public.chat_calls x WHERE x.id = p_call;
  SELECT y.id, y.kind, y.dm_user_a, y.dm_user_b INTO cv FROM public.chat_conversations y WHERE y.id = c.conversation_id;
  -- Not found, a group or event call, or not one of its two people: one refusal, so nothing is learned.
  -- Review round 3 (Opus 9): NULL-safe membership (see chat_call_ring).
  IF c.id IS NULL OR cv.id IS NULL OR cv.kind <> 'dm'
     OR NOT (COALESCE(v_uid = cv.dm_user_a, false) OR COALESCE(v_uid = cv.dm_user_b, false)) THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT x.* INTO c FROM public.chat_calls x WHERE x.id = p_call FOR UPDATE;
  IF c.id IS NULL OR c.conversation_id IS DISTINCT FROM cv.id THEN
    RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
  END IF;
  IF c.ended_at IS NOT NULL THEN
    RETURN public._chat_call_state(c.id) || jsonb_build_object('status', 'ended');
  END IF;
  v_callee := c.started_by IS DISTINCT FROM v_uid;

  IF c.answered_at IS NULL THEN
    IF p_action = 'ringing' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      UPDATE public.chat_calls x SET rang_at = now() WHERE x.id = c.id AND x.rang_at IS NULL;
    ELSIF p_action = 'accept' AND v_callee AND public._chat_call_may(v_uid, c.conversation_id) THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      ELSE
        UPDATE public.chat_calls x SET answered_at = now() WHERE x.id = c.id;
        UPDATE public.chat_calls x SET ends_at = public._chat_call_end_target(x.id) WHERE x.id = c.id; -- P1892: the plan's length at once
        UPDATE public.chat_call_watch w SET answered_session = v_sess WHERE w.call_id = c.id;
      END IF;
    ELSIF p_action = 'decline' AND v_callee THEN
      PERFORM public._chat_call_end(c.id, 'declined');
    ELSIF p_action = 'hang_up' AND v_callee THEN
      -- Review round 5m (coverage review, Codex 1, Gemini 5): a dropped Accept's hang-up that came before the Accept
      -- itself ends the ringing, so the Accept cannot answer the call after its person has gone.
      -- Review round 5n (Opus 1, 4): as missed, never declined: the person pressed Accept, not Decline.
      PERFORM public._chat_call_end(c.id, 'missed');
    ELSIF p_action = 'cancel' AND NOT v_callee THEN
      PERFORM public._chat_call_end(c.id, 'cancelled');
    ELSIF p_action = 'expire' THEN
      IF now() >= c.ring_until THEN
        PERFORM public._chat_call_end(c.id, 'missed');
      END IF;
      -- Before the deadline (a fast client clock), nothing changes and the state says so.
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  ELSE
    -- Review round 5g (Codex 1): the person called ends an answered call only from the session that holds it, so a
    -- device whose Accept lost (the other device answered first) cannot end the call on the device that won.
    -- Review round 5h (Opus F1): the session that holds it is the one of their newest pass for this call (a takeover, D8,
    -- or a new sign-in moves it); before their first pass, the session that answered.
    -- Review round 5j (Gemini F5, Opus F1): the caller too, once they have a pass (their hang-up, and their cancel, which
    -- here means hang up): a device they left for a takeover cannot end the call on the device now in it. With no pass,
    -- the caller is not limited, so a page closed before its join still ends the call for both.
    -- Review round 5k (Opus 4): newest means written last (the id, assigned under the pass lock), not the earliest
    -- transaction start.
    IF p_action = 'hang_up' OR (p_action = 'cancel' AND NOT v_callee) THEN
      SELECT pa.session_id INTO v_answer FROM public.chat_call_passes pa
       WHERE pa.call_id = c.id AND pa.user_id = v_uid AND pa.session_id IS NOT NULL
       ORDER BY pa.id DESC LIMIT 1;
      IF v_answer IS NULL AND v_callee THEN
        SELECT w.answered_session INTO v_answer FROM public.chat_call_watch w WHERE w.call_id = c.id;
      END IF;
      IF v_answer IS NOT NULL AND v_answer IS DISTINCT FROM v_sess THEN
        RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
      END IF;
    END IF;
    -- L2: the caller's cancel that crossed the answer (a closed page sends it and reads no reply) means hang up.
    IF p_action = 'hang_up' OR (p_action = 'cancel' AND NOT v_callee) THEN
      PERFORM public._chat_call_end(c.id, 'hung_up');
    ELSIF p_action IN ('ringing', 'expire') THEN
      NULL; -- a late report on an answered call changes nothing
    ELSE
      RAISE EXCEPTION 'calls: not allowed' USING ERRCODE = 'CC020';
    END IF;
  END IF;

  RETURN public._chat_call_state(c.id) || jsonb_build_object(
    'status', CASE WHEN (SELECT x.ended_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'ended'
                   WHEN (SELECT x.answered_at FROM public.chat_calls x WHERE x.id = c.id) IS NOT NULL THEN 'answered'
                   ELSE 'ringing' END);
END;
$function$
;

-- ── 6. The sweep ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.chat_call_sweep_call(p_lease uuid, p_call uuid, p_room_exists boolean, p_participants jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l          record;
  c          record;
  p          jsonb;
  v_uid      uuid;
  v_session  uuid;
  v_ok       boolean;
  v_remove   text[] := '{}';
  v_kept     jsonb := '[]'::jsonb;
  v_people   integer;
  v_cams     integer;
  v_end      text;
  v_alone    timestamptz;
  v_ack      timestamptz;
  v_empty    timestamptz;
  v_min_add  integer := 0;
  v_mb_add   numeric := 0;
  r          record;
  v_total    integer;
  v_dm               boolean;
  v_event            record;
  v_event_cancelled  boolean := false;
  v_is_event_meeting boolean := false;
  v_long_alone       boolean := false;
  v_ends             timestamptz;
  v_target           timestamptz;  -- P1822
BEGIN
  -- r3: the pass lock, so a pass cannot commit for a call this run is ending. r4 (Opus L-e): taken BEFORE the lease
  -- check, so a lease that ran out while this run waited for the lock is refused rather than acted on.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  PERFORM public._chat_call_assert_lease(p_lease);
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT cc.* INTO c FROM public.chat_calls cc WHERE cc.id = p_call;
  IF c.id IS NULL OR c.ended_at IS NOT NULL THEN
    -- r3: nothing was ended by THIS run, so `end` is null (the run's count stays true); a leftover room is deleted by
    -- the orphan step, which treats every room without a running call as an orphan.
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', NULL, 'already_ended', COALESCE(c.end_reason, 'gone'));
  END IF;

  -- P1711 D19: a direct call is known by its deadline (only chat_call_ring sets one), which still holds when its chat
  -- was deleted. While it rings it has no room: past the deadline it ends as missed, before it nothing is done.
  v_dm := c.ring_until IS NOT NULL
          OR COALESCE((SELECT cv.kind = 'dm' FROM public.chat_conversations cv WHERE cv.id = c.conversation_id), false);
  IF v_dm AND c.answered_at IS NULL THEN
    IF c.ring_until IS NULL OR now() >= c.ring_until THEN
      PERFORM public._chat_call_end(p_call, 'missed');
      RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', 'missed');
    END IF;
    RETURN jsonb_build_object('remove', '[]'::jsonb, 'end', NULL);
  END IF;

  -- 1. Who may stay. A malformed identity, a refused join check, the founder-only list, or a login session that no
  --    longer exists all mean removal.
  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) LOOP
    v_ok := true;
    BEGIN
      v_uid := (p ->> 'identity')::uuid;
      v_session := NULLIF(p ->> 'session', '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_ok := false;
    END;
    IF v_ok THEN
      BEGIN
        PERFORM public.chat_call_check_join(v_uid, c.conversation_id);
      EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '55000' THEN
        v_ok := false;
      END;
    END IF;
    IF v_ok AND (SELECT s.founder_only FROM public.chat_call_settings s WHERE s.id)
       AND NOT EXISTS (SELECT 1 FROM public.chat_call_allow a WHERE a.user_id = v_uid) THEN
      v_ok := false;
    END IF;
    -- P1822: a person whose 5 minutes in a limited host's call ran out is removed (an upgrade lifts it at once).
    IF v_ok AND public._plan_grace_over(p_call, v_uid) THEN
      v_ok := false;
    END IF;
    IF v_ok AND (v_session IS NULL OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid
                                                          AND (s.not_after IS NULL OR s.not_after > now()))) THEN
      v_ok := false;
    END IF;
    IF v_ok THEN
      v_kept := v_kept || jsonb_build_array(p || jsonb_build_object('uid', v_uid));
    ELSE
      v_remove := v_remove || (p ->> 'sid');
    END IF;
  END LOOP;

  -- 2. Record the connections that stay; mark the ones no longer listed as gone.
  INSERT INTO public.chat_call_seen AS s (call_id, sid, user_id, joined_at, last_seen, camera)
  SELECT p_call, k ->> 'sid', (k ->> 'uid')::uuid,
         to_timestamp(LEAST(COALESCE((k ->> 'joined_at')::double precision, extract(epoch FROM now())), extract(epoch FROM now()))),
         now(), COALESCE((k ->> 'camera')::boolean, false)
    FROM jsonb_array_elements(v_kept) k
  ON CONFLICT (call_id, sid) DO UPDATE SET last_seen = now(), camera = EXCLUDED.camera, gone_at = NULL;
  UPDATE public.chat_call_seen s SET gone_at = now()
   WHERE s.call_id = p_call AND s.gone_at IS NULL
     AND s.sid <> ALL (SELECT k ->> 'sid' FROM jsonb_array_elements(v_kept) k);

  -- 3. Credit minutes per connection (whole minutes from joined_at, at least one) and the data estimate per receiving
  --    connection: each receives every other voice (0.6 MB/min) and the cameras on its
  --    screen, at most 8 others (5 MB/min). P1892: a camera that is not on screen is not received.
  SELECT count(*), count(*) FILTER (WHERE s.camera) INTO v_people, v_cams
    FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  FOR r IN SELECT * FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL LOOP
    v_total := GREATEST(1, ceil(extract(epoch FROM now() - r.joined_at) / 60.0)::integer);
    IF v_total > r.minutes_credited THEN
      v_min_add := v_min_add + (v_total - r.minutes_credited);
      v_mb_add := v_mb_add + (v_total - r.minutes_credited)
                  * ((v_people - 1) * 0.6 + LEAST(8, v_cams - CASE WHEN r.camera THEN 1 ELSE 0 END) * 5.0);
      UPDATE public.chat_call_seen s
         SET minutes_credited = v_total,
             mb_credited = s.mb_credited + (v_total - r.minutes_credited)
                           * ((v_people - 1) * 0.6 + LEAST(8, v_cams - CASE WHEN r.camera THEN 1 ELSE 0 END) * 5.0)
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
  END LOOP;
  IF v_min_add > 0 OR v_mb_add > 0 THEN
    INSERT INTO public.chat_call_meter AS m (month, minutes, mb) VALUES (public._chat_call_month(), v_min_add, v_mb_add)
    ON CONFLICT (month) DO UPDATE SET minutes = m.minutes + EXCLUDED.minutes, mb = m.mb + EXCLUDED.mb;
  END IF;

  -- 4. Does the call end? Cancelled event; the hour/schedule end; nobody there (or no room)
  --    for 2 minutes running, never within 2 minutes of the start or of the last pass; one person alone for 5 minutes.
  SELECT count(DISTINCT s.user_id) INTO v_people FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  IF NOT p_room_exists THEN
    v_people := 0;
  END IF;
  -- P1711 D25: the people count for the Join bar, written only when it changed.
  UPDATE public.chat_calls x SET people = v_people WHERE x.id = p_call AND x.people IS DISTINCT FROM v_people;
  UPDATE public.chat_call_watch w
     SET empty_since = CASE WHEN v_people = 0 THEN COALESCE(w.empty_since, now()) END,
         alone_since = CASE WHEN v_people = 1 THEN COALESCE(w.alone_since, now()) END,
         alone_ack_at = CASE WHEN v_people = 1 THEN w.alone_ack_at END  -- a Stay counts for one alone stretch only
   WHERE w.call_id = p_call
  RETURNING w.alone_since, w.empty_since, w.alone_ack_at INTO v_alone, v_empty, v_ack;

  -- P1892: the host's hours. No monthly limit, personal or app-wide, ends the call or removes anyone below.
  PERFORM public._plan_count_call(p_call, v_people);

  v_ends := c.ends_at;
  SELECT e.status, e.datetime, e.duration_minutes, e.meeting_mode
    INTO v_event
    FROM public.chat_conversations cv
    JOIN public.events e ON e.id = cv.event_id
   WHERE cv.id = c.conversation_id
     AND cv.kind = 'event';
  IF FOUND THEN
    v_event_cancelled := (v_event.status = 'cancelled');
    IF v_event.meeting_mode = 'online_cp' THEN
      v_is_event_meeting := true;
    END IF;
  END IF;

  -- The call's end follows its host's plan and, for an event meeting, its schedule (_chat_call_end_target).
  v_target := public._chat_call_end_target(p_call);
  -- An upgrade recorded just before the Free deadline and swept just after it still extends the call: move the
  -- deadline whenever the old one or the new one is still ahead (2026-12-12 review). An event's always follows.
  IF v_ends IS DISTINCT FROM v_target AND (v_is_event_meeting OR v_ends > now() OR v_target > now()) THEN
    UPDATE public.chat_calls x SET ends_at = v_target WHERE x.id = p_call;
    v_ends := v_target;
  END IF;

  -- P1825 §1 (founder, 2026-12-10: "every meeting gets 20 minutes plus Stay"): an online event meeting, or a meeting
  -- made by people (chat kind 'circle', P1748), is asked after 20 minutes alone instead of ending after 5. A deleted
  -- chat (no row) is not a meeting. Read only by the alone branch below; the event-hours block above is unchanged.
  v_long_alone := v_is_event_meeting
                  OR COALESCE((SELECT cv.kind = 'circle' FROM public.chat_conversations cv WHERE cv.id = c.conversation_id), false);

  IF v_event_cancelled THEN
    v_end := 'cancelled';
  ELSIF now() >= v_ends THEN
    v_end := 'hour';
  ELSIF v_empty IS NOT NULL AND v_empty <= now() - interval '2 minutes'
        AND COALESCE(c.answered_at, c.started_at) < now() - interval '2 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes') THEN
    v_end := CASE WHEN v_dm THEN 'hung_up' ELSE 'empty' END;
  -- P1793 (replaces P1711 D23's 60 seconds): a person alone in an answered direct call waits 5 minutes, as in a group,
  -- for the other to rejoin or reconnect (a Wi-Fi switch outlasted a minute). The end reason stays 'hung_up', so the
  -- browser shows a direct call's end as before.
  -- P1787 (replaces P1746's exemption), widened by P1825 to circle meetings: a person alone in a meeting is asked after
  -- 20 minutes whether they are still there and has 60 seconds to press Stay (chat_call_still_here sets alone_ack_at).
  -- The meeting ends once both the time alone and the last Stay are 21 minutes old, so a closed laptop is ended too.
  ELSIF v_alone IS NOT NULL
        AND v_alone <= now() - (CASE WHEN v_long_alone THEN interval '21 minutes' ELSE interval '5 minutes' END)
        AND (NOT v_long_alone OR v_ack IS NULL OR v_ack <= now() - interval '21 minutes')
        -- other person answered connects only when the tab is shown.
        AND COALESCE(c.answered_at, c.started_at) < now() - interval '2 minutes'
        -- r3: only a pass for someone OTHER than the person present holds the alone end off.
        AND NOT EXISTS (SELECT 1 FROM public.chat_call_passes pa
                         WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '2 minutes'
                           AND pa.user_id NOT IN (SELECT s.user_id FROM public.chat_call_seen s
                                                   WHERE s.call_id = p_call AND s.gone_at IS NULL)) THEN
    v_end := CASE WHEN v_dm THEN 'hung_up' ELSE 'alone' END;
  END IF;

  IF v_end IS NOT NULL THEN
    PERFORM public._chat_call_end(p_call, v_end);
  END IF;

  RETURN jsonb_build_object('remove', to_jsonb(v_remove), 'end', v_end);
END;
$function$
;

CREATE OR REPLACE FUNCTION public._plan_refresh_call_ends(p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  UPDATE public.chat_calls x
     SET ends_at = t.target
    FROM (
      SELECT c.id,
             public._chat_call_end_target(c.id) AS target
        FROM public.chat_calls c
        LEFT JOIN public.chat_conversations cv ON cv.id = c.conversation_id
        LEFT JOIN public.events e ON cv.kind = 'event' AND e.id = cv.event_id AND e.meeting_mode = 'online_cp'
       WHERE c.ended_at IS NULL
         AND (p_uid IS NULL OR (e.id IS NOT NULL AND COALESCE(e.host_id, c.started_by) = p_uid) OR (e.id IS NULL AND c.started_by = p_uid))
         -- A ringing direct call is left to the sweep, as there.
         AND NOT (e.id IS NULL AND c.answered_at IS NULL AND (c.ring_until IS NOT NULL OR COALESCE(cv.kind = 'dm', false)))
    ) t
   WHERE x.id = t.id
     AND x.ends_at IS DISTINCT FROM t.target
     AND (x.ends_at > now() OR t.target > now());
END;
$function$
;

-- ── 7. Transcription ────────────────────────────────────────────────────────
-- The call running in a chat. A direct call that still rings is not running.
CREATE FUNCTION public._plan_running_call(p_conversation uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.chat_calls c
   WHERE c.conversation_id = p_conversation AND c.ended_at IS NULL AND NOT (c.ring_until IS NOT NULL AND c.answered_at IS NULL)
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._plan_running_call(uuid) FROM PUBLIC, anon, authenticated;

-- Whose hours transcription uses in this place: the running call's host, the event's host, else the person who starts
-- it. A guest account in a group chat charges that chat's host, as a call does.
CREATE FUNCTION public._plan_transcribe_payer_in(p_event uuid, p_conversation uuid, p_starter uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    public._plan_call_host(public._plan_running_call(p_conversation)),
    (SELECT e.host_id FROM public.events e WHERE e.id = p_event),
    CASE WHEN p_conversation IS NOT NULL AND public._is_held_account(p_starter) THEN public._circle_host(p_conversation) END,
    p_starter);
$$;
REVOKE ALL ON FUNCTION public._plan_transcribe_payer_in(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._plan_transcribe_payer(p_room uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public._plan_transcribe_payer_in(r.event_id, r.conversation_id,
           (SELECT m.profile_id FROM public.transcribe_room_members m WHERE m.room_id = r.id ORDER BY m.joined_at, m.id LIMIT 1))
    FROM public.transcribe_rooms r WHERE r.id = p_room;
$$;

CREATE FUNCTION public._plan_assert_can_transcribe(p_uid uuid, p_event uuid, p_conversation uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payer uuid;
BEGIN
  IF public._plan_running_call(p_conversation) IS NOT NULL THEN
    RETURN;
  END IF;
  v_payer := public._plan_transcribe_payer_in(p_event, p_conversation, p_uid);
  IF public._plan_out_of_hours(v_payer) THEN
    IF v_payer = p_uid THEN
      RAISE EXCEPTION 'transcribe: hours used' USING ERRCODE = 'CC006';
    END IF;
    RAISE EXCEPTION 'transcribe: host hours used' USING ERRCODE = 'CC031';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._plan_assert_can_transcribe(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- One slice of sound. Seconds per microphone are still stored and refuse nothing. The hours: while a call runs in the
-- chat only the sweep counts, and is told here that sound arrived; otherwise the room adds each clock minute once.
CREATE OR REPLACE FUNCTION public.plan_transcribe_charge(p_room uuid, p_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payer  uuid := public._plan_transcribe_payer(p_room);
  v_month  date := (public._plan_month_start() AT TIME ZONE 'UTC')::date;
  v_conv   uuid := (SELECT r.conversation_id FROM public.transcribe_rooms r WHERE r.id = p_room);
  v_call   uuid := public._plan_running_call(v_conv);
  v_minute timestamptz := date_trunc('minute', now());
BEGIN
  IF v_payer IS NULL OR p_seconds IS NULL OR p_seconds < 0 OR p_seconds > 60 THEN
    RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1822:transcribe:' || v_payer::text, 0));
  INSERT INTO public.plan_usage AS u (user_id, month, transcription_seconds) VALUES (v_payer, v_month, p_seconds)
  ON CONFLICT (user_id, month) DO UPDATE SET transcription_seconds = u.transcription_seconds + EXCLUDED.transcription_seconds;

  IF v_call IS NOT NULL THEN
    -- Never waits for the sweep, which holds this row and then wants plan_usage: waiting here could deadlock. A mark
    -- missed this way is made by the next slice, seconds later.
    PERFORM 1 FROM public.chat_call_watch w WHERE w.call_id = v_call FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
      UPDATE public.chat_call_watch w SET heard_at = now() WHERE w.call_id = v_call;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.chat_calls c JOIN public.chat_call_watch w ON w.call_id = c.id
                     WHERE c.conversation_id = v_conv AND w.counted_at > v_minute) THEN
    -- (the minute in which a call in this chat ended was the sweep's)
    INSERT INTO public.plan_room_minutes AS m (room_id, last_minute) VALUES (p_room, v_minute)
    ON CONFLICT (room_id) DO UPDATE SET last_minute = EXCLUDED.last_minute WHERE m.last_minute < EXCLUDED.last_minute;
    IF FOUND THEN
      PERFORM public._plan_add_meeting_seconds(v_payer, 60);
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed', true, 'payer', v_payer);
END;
$$;

CREATE OR REPLACE FUNCTION public.enter_transcribe_room(p_display_name text, p_session_id uuid, p_consent boolean, p_new_code text, p_event_id uuid DEFAULT NULL::uuid, p_conversation_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(room_id uuid, room_code text, room_event_id uuid, room_created_at timestamp with time zone, room_ended_at timestamp with time zone, member_id uuid, member_profile_id uuid, member_display_name text, member_session_id uuid, member_joined_at timestamp with time zone, member_consent_given_at timestamp with time zone, room_conversation_id uuid, room_part_no integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- use_column: ON CONFLICT's target list cannot take a qualified name and room_id is both an OUT variable and a
-- column (see 20260911151200). Safe: no OUT variable is ever read; values live in v_/p_/c_ names.
#variable_conflict use_column
DECLARE
  c_lock_key CONSTANT bigint := hashtext('p1236:enter_transcribe_room');
  v_uid     uuid := auth.uid();
  v_name    text := btrim(coalesce(p_display_name, ''));
  v_conv    public.chat_conversations%ROWTYPE;
  v_event   uuid := p_event_id;
  v_conv_id uuid := p_conversation_id;
  v_room    public.transcribe_rooms%ROWTYPE;
  v_peek    uuid;
  v_again   uuid;
  i         integer;
  v_others  uuid[];
  v_member  public.transcribe_room_members%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_consent IS NOT TRUE THEN
    RAISE EXCEPTION 'consent is required to join a transcription room' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) = 0 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'display name must be between 1 and 100 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clarity_sessions s
                  WHERE s.id = p_session_id AND s.creator_profile_id = v_uid) THEN
    RAISE EXCEPTION 'session does not belong to the caller' USING ERRCODE = '42501';
  END IF;

  -- Which room is this? A chat -> its event room (while the event may still be transcribed and is not a hike), else a
  -- room of the chat with no event. An event with no chat given -> its event room. Neither -> a plain room, new each start.
  IF v_conv_id IS NOT NULL THEN
    PERFORM public.assert_transcribe_chat_access(v_conv_id, v_uid);
    SELECT c.* INTO v_conv FROM public.chat_conversations c WHERE c.id = v_conv_id;
    IF v_event IS NOT NULL AND v_conv.event_id IS DISTINCT FROM v_event THEN
      RAISE EXCEPTION 'cannot join this room' USING ERRCODE = '42501';
    END IF;
    IF v_conv.kind = 'event' AND public._transcribe_event_room_eligible(v_conv.event_id) THEN
      v_event := v_conv.event_id;
    ELSE
      v_event := NULL;
    END IF;
  ELSIF v_event IS NOT NULL THEN
    SELECT c.id INTO v_conv_id FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = v_event;
  END IF;

  PERFORM public.assert_transcribe_event_access(v_event, v_uid);

  PERFORM pg_advisory_xact_lock(c_lock_key);

  -- Peek, then lock {the room I would join} + {every other room I am recording in} in ONE ordered statement, and peek AGAIN:
  -- a roll or a last Stop may have replaced that room while this call waited for the lock. Repeat until the room found is
  -- the room locked, so an event never has two open rooms and a chat never trips the one-open-room index (23505).
  v_peek := public._transcribe_peek_open_room(v_event, p_conversation_id);
  FOR i IN 1 .. 5 LOOP
    v_others := public._transcribe_other_open_rooms(v_uid, v_peek);
    PERFORM public._transcribe_lock_rooms(v_others || CASE WHEN v_peek IS NULL THEN '{}'::uuid[] ELSE ARRAY[v_peek] END);
    v_again := public._transcribe_peek_open_room(v_event, p_conversation_id);
    EXIT WHEN v_again IS NOT DISTINCT FROM v_peek;
    v_peek := v_again;
  END LOOP;

  -- Re-read under the lock: it may have been closed by a last Stop while this call waited.
  v_room := NULL;
  IF v_peek IS NOT NULL THEN
    SELECT r.* INTO v_room FROM public.transcribe_rooms r WHERE r.id = v_peek AND r.ended_at IS NULL;
  END IF;

  -- Rule 7: stop my recording in any other room (the target, if it exists, is kept).
  PERFORM public._transcribe_end_captures_in(v_uid, public._transcribe_other_open_rooms(v_uid, v_room.id));

  IF v_room.id IS NULL THEN
    IF p_new_code IS NULL OR p_new_code !~ '^[A-HJ-NP-Z2-9]{6}$' THEN
      RAISE EXCEPTION 'room code must be 6 characters from the room-code alphabet' USING ERRCODE = '22023';
    END IF;
    -- P1892: a new room needs hours left, unless a call is running in the chat (that call's time is already counted).
    PERFORM public._plan_assert_can_transcribe(v_uid, v_event, v_conv_id);
    INSERT INTO public.transcribe_rooms (code, event_id, conversation_id)
    VALUES (p_new_code,
            v_event,
            -- a plain room has no chat; an event room records its chat when it has one
            CASE WHEN p_conversation_id IS NOT NULL OR v_event IS NOT NULL THEN v_conv_id END)
    RETURNING * INTO v_room;
  END IF;

  INSERT INTO public.transcribe_room_members AS m
    (room_id, profile_id, display_name, session_id, consent_given_at, last_seen_at)
  VALUES (v_room.id, v_uid, v_name, p_session_id, now(), now())
  ON CONFLICT (room_id, profile_id) DO UPDATE
    SET consent_given_at = COALESCE(m.consent_given_at, now()),
        display_name     = EXCLUDED.display_name,
        capture_ended_at = NULL,
        paused_since     = NULL,
        last_seen_at     = now()
  RETURNING * INTO v_member;

  RETURN QUERY SELECT
    v_room.id, v_room.code, v_room.event_id, v_room.created_at, v_room.ended_at,
    v_member.id, v_member.profile_id, v_member.display_name, v_member.session_id,
    v_member.joined_at, v_member.consent_given_at,
    v_room.conversation_id, v_room.part_no;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_transcribe_room(p_code text, p_display_name text, p_session_id uuid, p_consent boolean, p_event_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(room_id uuid, room_code text, room_event_id uuid, room_created_at timestamp with time zone, room_ended_at timestamp with time zone, member_id uuid, member_profile_id uuid, member_display_name text, member_session_id uuid, member_joined_at timestamp with time zone, member_consent_given_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c_lock_key CONSTANT bigint := hashtext('p1236:enter_transcribe_room');
  v_uid     uuid := auth.uid();
  v_name    text := btrim(coalesce(p_display_name, ''));
  v_room    public.transcribe_rooms%ROWTYPE;
  v_member  public.transcribe_room_members%ROWTYPE;
  v_others  uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_consent IS NOT TRUE THEN
    RAISE EXCEPTION 'consent is required to join a transcription room' USING ERRCODE = '42501';
  END IF;
  -- an event's room, and a chat's room, are entered through enter_transcribe_room (it serialises first arrivals and
  -- checks chat access); this function only makes plain rooms
  IF p_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'an event room is entered through enter_transcribe_room' USING ERRCODE = '42501';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[A-HJ-NP-Z2-9]{6}$' THEN
    RAISE EXCEPTION 'room code must be 6 characters from the room-code alphabet' USING ERRCODE = '22023';
  END IF;
  IF length(v_name) = 0 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'display name must be between 1 and 100 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clarity_sessions s
                  WHERE s.id = p_session_id AND s.creator_profile_id = v_uid) THEN
    RAISE EXCEPTION 'session does not belong to the caller' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(c_lock_key);
  v_others := public._transcribe_other_open_rooms(v_uid, NULL);
  PERFORM public._transcribe_lock_rooms(v_others);
  PERFORM public._transcribe_end_captures_in(v_uid, v_others);

  PERFORM public._plan_assert_can_transcribe(v_uid, NULL, NULL); -- P1892
  INSERT INTO public.transcribe_rooms (code) VALUES (p_code) RETURNING * INTO v_room;

  INSERT INTO public.transcribe_room_members
    (room_id, profile_id, display_name, session_id, consent_given_at, last_seen_at)
  VALUES (v_room.id, v_uid, v_name, p_session_id, now(), now())
  RETURNING * INTO v_member;

  RETURN QUERY SELECT
    v_room.id, v_room.code, v_room.event_id, v_room.created_at, v_room.ended_at,
    v_member.id, v_member.profile_id, v_member.display_name, v_member.session_id,
    v_member.joined_at, v_member.consent_given_at;
END;
$function$
;

CREATE OR REPLACE FUNCTION public._transcribe_roll_room(p_room uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old   public.transcribe_rooms%ROWTYPE;
  v_new   public.transcribe_rooms%ROWTYPE;
  v_open  uuid[];
  v_m     public.transcribe_room_members%ROWTYPE;
  v_sess  uuid;
  v_stop  boolean;  -- P1892
BEGIN
  SELECT r.* INTO v_old FROM public.transcribe_rooms r WHERE r.id = p_room AND r.ended_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(array_agg(m.id), '{}') INTO v_open
    FROM public.transcribe_room_members m
   WHERE m.room_id = p_room AND m.capture_ended_at IS NULL AND m.consent_given_at IS NOT NULL;
  IF cardinality(v_open) = 0 THEN
    RETURN NULL;
  END IF;

  -- P1892: Part 2 is a new start. With no hours left and no call running in the chat, the session ends here.
  v_stop := public._plan_running_call(v_old.conversation_id) IS NULL
            AND public._plan_out_of_hours(public._plan_transcribe_payer(p_room));

  -- End the old room first: the one-open-room-per-chat index would refuse the next while it is open. Everyone who was
  -- recording stops here; their seat in the next room is created below from the saved ids.
  UPDATE public.transcribe_room_members m SET capture_ended_at = now()
   WHERE m.room_id = p_room AND m.capture_ended_at IS NULL;
  UPDATE public.transcribe_rooms r SET ended_at = now() WHERE r.id = p_room;
  IF v_stop THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.transcribe_rooms (code, event_id, conversation_id, part_no, continues_room_id)
  VALUES (public._transcribe_new_room_code(), v_old.event_id, v_old.conversation_id, v_old.part_no + 1, v_old.id)
  RETURNING * INTO v_new;

  FOR v_m IN SELECT m.* FROM public.transcribe_room_members m WHERE m.id = ANY (v_open) ORDER BY m.id LOOP
    -- a seat that lost access to the chat since it began is not carried into Part 2 (its seat in Part 1 ended above)
    IF v_old.conversation_id IS NOT NULL AND public._chat_access_since(v_old.conversation_id, v_m.profile_id) IS NULL THEN
      CONTINUE;
    END IF;
    -- a session of their own, so Part 2 has its own history entry (same columns createClaritySession writes)
    INSERT INTO public.clarity_sessions
      (creator_name, creator_profile_id, state, demo_status, partnership_status, is_private)
    VALUES (v_m.display_name, v_m.profile_id, '{}'::jsonb, 'waiting', 'pending', false)
    RETURNING id INTO v_sess;

    INSERT INTO public.transcribe_room_members
      (room_id, profile_id, display_name, session_id, consent_given_at, consent_carried_from_room_id,
       last_seen_at, paused_since)
    VALUES (v_new.id, v_m.profile_id, v_m.display_name, v_sess, v_m.consent_given_at, v_old.id,
            now(), v_m.paused_since);
  END LOOP;
  -- nobody could be carried over: Part 2 would be an empty room that nothing ever ends
  UPDATE public.transcribe_rooms r SET ended_at = now()
   WHERE r.id = v_new.id AND NOT EXISTS (SELECT 1 FROM public.transcribe_room_members m WHERE m.room_id = r.id);
  RETURN v_new.id;
END;
$function$
;

-- ── 8. The person's own plan and usage ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.my_plan()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := (SELECT auth.uid());
  l      record;
  v_prem boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'plan: not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM public._plan_limits();
  v_prem := public._plan_is_premium(v_uid);
  RETURN jsonb_build_object(
    'plan', CASE WHEN v_prem THEN 'premium' ELSE 'free' END,
    'enforced', public._plan_enforced(),
    'meeting_minutes_used', public._plan_meeting_seconds_used(v_uid) / 60,
    'meeting_minutes_limit', CASE WHEN v_prem THEN l.premium_meeting_minutes ELSE l.free_meeting_minutes END,
    -- Whether each row's limit applies to this account at all (the two exemption tables differ).
    'meeting_unlimited', public._plan_meeting_unlimited(v_uid),
    'mirror_unlimited', NOT public._plan_enforced() OR EXISTS (SELECT 1 FROM public.plan_exempt x WHERE x.user_id = v_uid),
    'renews_at', public._plan_month_start() + interval '1 month',
    'mirror_used', public._plan_mirror_used(v_uid),
    'mirror_limit', CASE WHEN v_prem THEN l.premium_mirror_replies ELSE l.free_mirror_replies END,
    -- P1845's keys, for tabs still open on the old page: a limit never reached, so no warning (they read null as used up).
    'transcription_minutes_used', 0,
    'transcription_minutes_limit', 1000000,
    'call_minutes_limit', CASE WHEN v_prem THEN NULL ELSE l.free_call_minutes END,
    'people_per_call_limit', CASE WHEN v_prem THEN NULL ELSE l.free_people_per_call END
  );
END;
$$;

-- ── 9. Groups hold anyone ───────────────────────────────────────────────────
-- A number no group reaches. Every path in still compares with it, and circle_info().cap and circle_group_free_places()
-- still answer with it, for tabs open on the old page. Only calls have a size (people_per_call).
CREATE OR REPLACE FUNCTION public._circle_cap()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT 100000; $$;


CREATE OR REPLACE FUNCTION public._circle_people_check(p_people jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  e    jsonb;
  v_id uuid;
  v_seen uuid[] := '{}';
  c_max CONSTANT integer := 20; -- P1892: what the daily number of new people allows (_circle_add_checked)
BEGIN
  IF p_people IS NULL OR jsonb_typeof(p_people) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_people) < 1 OR jsonb_array_length(p_people) > c_max THEN
    RAISE EXCEPTION 'chat: choose between 1 and % people', c_max USING ERRCODE = '22023';
  END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p_people) x LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'chat: each person needs an id' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_id := (e ->> 'id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_id := NULL;
    END;
    IF v_id IS NULL OR v_id = ANY (v_seen) THEN
      RAISE EXCEPTION 'chat: each person needs an id, once' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_id;
  END LOOP;
END;
$function$
;
