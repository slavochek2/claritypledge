-- Migration: P1908 — breakout rooms in calls (2/2): passes, moves, the sweep, the host's actions, transcripts
-- Spec: features/p1908_breakout_rooms_in_calls.md
-- diffed against: (each function below is that file's body plus the lines marked P1908):
--   _chat_call_rate_retry     20261209090118   chat_call_issue_pass      20261224020810 (gains p_room)
--   chat_call_sweep_call      20261222073413   _chat_call_sweep_share    20261206124553
--   chat_call_sweep_begin     20261125162601   chat_call_sweep_running   20261124031404
--   _chat_call_state          20261125112703   chat_call_host_act        20261223174410
--   chat_call_host_view       20261223172845   call_recording_start      20261214090000
--   _post_clean_round_item    20261103100000
--
-- HOW STATE REACHES BROWSERS: chat_calls.breakout is a copy of the running session for reading, rewritten by
--   _chat_breakout_publish after every change, so it rides the chat_calls realtime event browsers already get. The tables of
--   part 1 are the truth; nothing on the server reads the copy.
-- THE DEADLINE: nothing runs on the server when the rooms' time is up. Every reader compares _chat_breakout_deadline with
--   now(), and the next pass, action or sweep writes the close down with the deadline's own time (_chat_breakout_settle).
-- LOCKS: every writer here takes the pass lock ('p1711:chat_call_pass') first, as chat_call_issue_pass and the sweep do.
-- client-safe: new columns and functions; chat_call_issue_pass keeps answering a three-argument call.
-- Order: the transcript worker that reads a round job's segments goes out before this file.
-- Rollback: DROP the triggers trg_p1908_* and transcribe_job_breakouts, restore the eleven functions from the files above
--   (drop the four-argument chat_call_issue_pass first), then drop the functions named *breakout* and chat_call_leave.

ALTER TABLE public.chat_calls ADD COLUMN breakout jsonb;
COMMENT ON COLUMN public.chat_calls.breakout IS
  'P1908: the breakout rooms as browsers see them, a copy written by _chat_breakout_publish. NULL when the call never had rooms or has ended.';
ALTER TABLE public.chat_call_passes ADD COLUMN room_move boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.chat_call_passes.room_move IS
  'P1908: a pass for moving between rooms of a call the person was already in; counted by its own limit, not the 12-pass backstop.';
ALTER TABLE public.chat_call_seen ADD COLUMN room_id uuid;
COMMENT ON COLUMN public.chat_call_seen.room_id IS 'P1908: the breakout room this connection is in; NULL for the main call.';

-- ── 1. The session ──────────────────────────────────────────────────────────
-- The call's session whose rooms are open right now, or no row.
CREATE FUNCTION public._chat_breakout_open_session(p_call uuid)
RETURNS SETOF public.chat_breakout_sessions
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.* FROM public.chat_breakout_sessions s
   WHERE s.call_id = p_call AND s.closed_at IS NULL AND public._chat_breakout_deadline(s) > now();
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_open_session(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_breakout_live_rooms(p_call uuid)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(r.id ORDER BY r.position), '[]'::jsonb)
    FROM public._chat_breakout_open_session(p_call) s
    JOIN public.chat_breakout_rooms r ON r.session_id = s.id AND r.deleted_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_live_rooms(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_breakout_publish(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.chat_breakout_sessions;
BEGIN
  UPDATE public.chat_breakout_sessions x SET rev = x.rev + 1
   WHERE x.id = (SELECT y.id FROM public.chat_breakout_sessions y WHERE y.call_id = p_call ORDER BY y.opened_at DESC, y.id LIMIT 1)
  RETURNING x.* INTO s;
  IF s.id IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.chat_calls c SET breakout = jsonb_build_object(
      'session', s.id, 'rev', s.rev, 'open', s.closed_at IS NULL, 'at', clock_timestamp(), 'opened_at', s.opened_at,
      'timer_ends_at', s.timer_ends_at, 'close_at', s.close_at, 'host_gone_at', s.host_gone_at, 'closed_at', s.closed_at,
      'host', public._chat_call_host_of(p_call),
      'rooms', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'root', r.root_message_id,
                                   'help_by', r.help_by, 'help_at', r.help_at) ORDER BY r.position)
                           FROM public.chat_breakout_rooms r WHERE r.session_id = s.id AND r.deleted_at IS NULL), '[]'::jsonb),
      'people', COALESCE((SELECT jsonb_object_agg(p.user_id, jsonb_build_object('assigned', p.assigned_room,
                                    'current', p.current_room, 'prompt', p.prompt, 'present', p.present))
                            FROM public.chat_breakout_people p WHERE p.session_id = s.id), '{}'::jsonb))
   WHERE c.id = p_call AND c.ended_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_publish(uuid) FROM PUBLIC, anon, authenticated;

-- A stay that ends also ends a request for help in a room that is now empty.
CREATE FUNCTION public._chat_breakout_end_stay(p_call uuid, p_user uuid, p_at timestamptz)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room uuid;
BEGIN
  UPDATE public.chat_breakout_stays s SET ended_at = GREATEST(s.started_at, p_at)
   WHERE s.call_id = p_call AND s.user_id = p_user AND s.ended_at IS NULL
  RETURNING s.room_id INTO v_room;
  UPDATE public.chat_breakout_rooms r SET help_by = NULL, help_at = NULL
   WHERE r.id = v_room AND r.help_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.chat_breakout_stays o WHERE o.room_id = r.id AND o.ended_at IS NULL);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_end_stay(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- Closes the call's session as of p_at. Where each person was becomes their place in the next setup (decision 10).
CREATE FUNCTION public._chat_breakout_shut(p_call uuid, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.chat_breakout_sessions s SET closed_at = GREATEST(s.opened_at, p_at)
   WHERE s.call_id = p_call AND s.closed_at IS NULL
  RETURNING s.id INTO v_id;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.chat_breakout_people p SET assigned_room = p.current_room, current_room = NULL, prompt = false
   WHERE p.session_id = v_id;
  UPDATE public.chat_breakout_stays t SET ended_at = GREATEST(t.started_at, p_at)
   WHERE t.call_id = p_call AND t.ended_at IS NULL;
  UPDATE public.chat_breakout_rooms r SET help_by = NULL, help_at = NULL WHERE r.session_id = v_id AND r.help_at IS NOT NULL;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_shut(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- Writes down a close whose time has come. The caller holds the pass lock.
CREATE FUNCTION public._chat_breakout_settle(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_at timestamptz;
BEGIN
  SELECT public._chat_breakout_deadline(s) INTO v_at
    FROM public.chat_breakout_sessions s WHERE s.call_id = p_call AND s.closed_at IS NULL;
  IF v_at <= now() AND public._chat_breakout_shut(p_call, v_at) THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_settle(uuid) FROM PUBLIC, anon, authenticated;

-- ── 2. Passes ───────────────────────────────────────────────────────────────
-- The host, the people assigned to the room, and whoever is already in it (a refresh while a new prompt waits).
CREATE FUNCTION public._chat_breakout_may_enter(p_call uuid, p_uid uuid, p_room uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public._chat_breakout_open_session(p_call) s
      JOIN public.chat_breakout_rooms r ON r.session_id = s.id AND r.id = p_room AND r.deleted_at IS NULL
      LEFT JOIN public.chat_breakout_people p ON p.session_id = s.id AND p.user_id = p_uid
     WHERE public._chat_call_host_of(p_call) = p_uid OR p.assigned_room = p_room OR p.current_room = p_room);
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_may_enter(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A pass is a move when rooms are open, or closed within the last two minutes, and the person already had one for this call.
CREATE FUNCTION public._chat_breakout_is_move(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chat_breakout_sessions s
                  WHERE s.call_id = p_call AND COALESCE(s.closed_at, 'infinity') > now() - interval '2 minutes')
     AND EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = p_call AND p.user_id = p_uid);
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_is_move(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Seconds to wait when the person has made 60 moves in 5 minutes (15 rooms visited twice, back each time); else NULL.
CREATE FUNCTION public._chat_breakout_move_retry(p_call uuid, p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) >= 60
              THEN GREATEST(1, ceil(extract(epoch FROM min(m.issued_at) + interval '5 minutes' - now())))::integer END
    FROM (SELECT p.issued_at FROM public.chat_call_passes p
           WHERE p.call_id = p_call AND p.user_id = p_uid AND p.room_move AND p.issued_at > now() - interval '5 minutes'
           ORDER BY p.issued_at DESC LIMIT 60) m;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_move_retry(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A pass was granted: the person is in p_room (NULL: the main call). A change of place is their own choice, so it is also
-- their assignment; the same place again (a refresh) leaves the host's plan and a waiting prompt alone.
CREATE FUNCTION public._chat_breakout_arrive(p_call uuid, p_uid uuid, p_room uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s         public.chat_breakout_sessions;
  o         public.chat_breakout_people;
  v_changed boolean := false;
  v_until   timestamptz;
BEGIN
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO o FROM public.chat_breakout_people p WHERE p.session_id = s.id AND p.user_id = p_uid;
  IF o.user_id IS NULL THEN
    INSERT INTO public.chat_breakout_people (session_id, user_id, assigned_room, current_room, moved_at)
    VALUES (s.id, p_uid, p_room, p_room, now());
    v_changed := true;
  ELSIF o.current_room IS DISTINCT FROM p_room THEN
    UPDATE public.chat_breakout_people p
       SET assigned_room = p_room, current_room = p_room, prompt = false, present = true, moved_at = now()
     WHERE p.session_id = s.id AND p.user_id = p_uid;
    v_changed := true;
  ELSE
    UPDATE public.chat_breakout_people p SET present = true, moved_at = now() WHERE p.session_id = s.id AND p.user_id = p_uid;
    v_changed := NOT o.present;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.chat_breakout_stays t
                  WHERE t.call_id = p_call AND t.user_id = p_uid AND t.ended_at IS NULL AND t.room_id = p_room) THEN
    PERFORM public._chat_breakout_end_stay(p_call, p_uid, now());
    IF p_room IS NOT NULL THEN
      INSERT INTO public.chat_breakout_stays (call_id, room_id, user_id) VALUES (p_call, p_room, p_uid);
    END IF;
  END IF;

  IF public._chat_call_host_of(p_call) = p_uid THEN
    -- The host is back: only the deadline their absence set is lifted; a timer or a pressed close stands.
    v_changed := v_changed OR s.host_gone_at IS NOT NULL;
    UPDATE public.chat_breakout_sessions x SET host_gone_at = NULL, host_missed_at = NULL WHERE x.id = s.id;
    UPDATE public.chat_breakout_rooms r SET help_by = NULL, help_at = NULL WHERE r.id = p_room AND r.help_at IS NOT NULL;
  END IF;
  IF v_changed THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
  SELECT NULLIF(public._chat_breakout_deadline(x), 'infinity') INTO v_until FROM public.chat_breakout_sessions x WHERE x.id = s.id;
  RETURN jsonb_build_object(
    'room', p_room,
    -- A mute pressed while they were between rooms found no microphone to mute; the browser arrives muted instead.
    'muted', COALESCE(o.muted_at > now() - interval '20 seconds', false),
    'until', v_until);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_arrive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. P1865's controls, and the sweep ──────────────────────────────────────
CREATE FUNCTION public._chat_breakout_mute(p_call uuid, p_by uuid, p_target uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.chat_breakout_people p SET muted_at = now()
    FROM public._chat_breakout_open_session(p_call) s
   WHERE p.session_id = s.id AND p.user_id <> p_by AND (p_target IS NULL OR p.user_id = p_target);
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_mute(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Removed from the call: no place left in it.
CREATE FUNCTION public._chat_breakout_drop(p_call uuid, p_target uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.chat_breakout_people p USING public._chat_breakout_open_session(p_call) s
   WHERE p.session_id = s.id AND p.user_id = p_target;
  IF FOUND THEN
    PERFORM public._chat_breakout_end_stay(p_call, p_target, now());
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_drop(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Corrects the record against the engine's own list (p_kept: everyone connected, each with `uid`, `sid` and `room`), and
-- returns the connections to remove. The caller listed every room of the call, or did not call.
CREATE FUNCTION public._chat_breakout_sweep(p_call uuid, p_kept jsonb)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s         public.chat_breakout_sessions;
  r         record;
  o         public.chat_breakout_people;
  v_room    uuid;
  v_host    uuid := public._chat_call_host_of(p_call);
  v_remove  text[] := '{}';
  v_changed boolean := false;
BEGIN
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RETURN v_remove;
  END IF;

  FOR r IN SELECT (k ->> 'uid')::uuid AS uid, array_agg((k ->> 'room')::uuid ORDER BY (k ->> 'joined_at')::double precision DESC NULLS LAST) AS rooms
             FROM jsonb_array_elements(p_kept) k GROUP BY 1 LOOP
    SELECT p.* INTO o FROM public.chat_breakout_people p WHERE p.session_id = s.id AND p.user_id = r.uid;
    -- A pass granted in the last minute is newer than this list.
    IF o.moved_at > now() - interval '1 minute' THEN
      CONTINUE;
    END IF;
    IF o.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(r.rooms) q(x) WHERE q.x IS NOT DISTINCT FROM o.current_room) THEN
      v_room := o.current_room;
    ELSE
      -- Not where the record says. The newest connection to a place they may be in counts; if there is none, all go.
      SELECT q.x INTO v_room FROM unnest(r.rooms) WITH ORDINALITY q(x, n)
       WHERE q.x IS NULL OR public._chat_breakout_may_enter(p_call, r.uid, q.x) ORDER BY q.n LIMIT 1;
      IF NOT FOUND THEN
        v_remove := v_remove || ARRAY(SELECT k ->> 'sid' FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = r.uid);
        CONTINUE;
      END IF;
    END IF;
    -- Any other connection of theirs is one left behind by a move or a second device.
    v_remove := v_remove || ARRAY(SELECT k ->> 'sid' FROM jsonb_array_elements(p_kept) k
                                   WHERE (k ->> 'uid')::uuid = r.uid AND (k ->> 'room')::uuid IS DISTINCT FROM v_room);
    IF o.user_id IS NULL OR NOT o.present OR o.current_room IS DISTINCT FROM v_room THEN
      INSERT INTO public.chat_breakout_people AS p (session_id, user_id, assigned_room, current_room)
      VALUES (s.id, r.uid, v_room, v_room)
      ON CONFLICT (session_id, user_id) DO UPDATE SET present = true, current_room = EXCLUDED.current_room;
      v_changed := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.chat_breakout_stays t
                    WHERE t.call_id = p_call AND t.user_id = r.uid AND t.ended_at IS NULL AND t.room_id = v_room) THEN
      PERFORM public._chat_breakout_end_stay(p_call, r.uid, now());
      IF v_room IS NOT NULL THEN
        INSERT INTO public.chat_breakout_stays (call_id, room_id, user_id) VALUES (p_call, v_room, r.uid);
      END IF;
    END IF;
  END LOOP;

  -- Connected nowhere, and no pass in the last minute: gone. Their room is kept for a rejoin.
  FOR r IN SELECT p.user_id FROM public.chat_breakout_people p
            WHERE p.session_id = s.id AND p.present AND COALESCE(p.moved_at, s.opened_at) <= now() - interval '1 minute'
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = p.user_id) LOOP
    UPDATE public.chat_breakout_people p SET present = false WHERE p.session_id = s.id AND p.user_id = r.user_id;
    PERFORM public._chat_breakout_end_stay(p_call, r.user_id, now());
    v_changed := true;
  END LOOP;

  -- Decision 7: a host in no room on two runs in a row. No host at all (they lost the chat) counts the same.
  IF v_host IS NOT NULL AND (
       EXISTS (SELECT 1 FROM jsonb_array_elements(p_kept) k WHERE (k ->> 'uid')::uuid = v_host)
       OR EXISTS (SELECT 1 FROM public.chat_call_passes pa WHERE pa.call_id = p_call AND pa.user_id = v_host
                                                             AND pa.issued_at > now() - interval '1 minute')) THEN
    UPDATE public.chat_breakout_sessions x SET host_missed_at = NULL WHERE x.id = s.id AND x.host_missed_at IS NOT NULL;
  ELSIF s.host_missed_at IS NULL THEN
    UPDATE public.chat_breakout_sessions x SET host_missed_at = now() WHERE x.id = s.id;
  ELSIF s.host_gone_at IS NULL AND s.host_missed_at < now() - interval '20 seconds' THEN
    UPDATE public.chat_breakout_sessions x SET host_gone_at = now() + interval '30 seconds' WHERE x.id = s.id;
    v_changed := true;
  END IF;
  IF v_changed THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
  RETURN v_remove;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_sweep(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ── 4. The host's actions ───────────────────────────────────────────────────
-- Locks, settles, and refuses anyone who is not the call's host right now. Returns the host.
CREATE FUNCTION public._chat_breakout_host_begin(p_call uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  IF NOT public._chat_call_host_check(p_call, v_uid) THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  -- The call's row before a recording's, as call_recording_start takes them.
  PERFORM 1 FROM public.chat_calls c WHERE c.id = p_call FOR UPDATE;
  PERFORM public._chat_breakout_settle(p_call);
  RETURN v_uid;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_host_begin(uuid) FROM PUBLIC, anon, authenticated;

-- The body is a plain line, so a browser that does not know the kind still shows words.
CREATE FUNCTION public._chat_breakout_title(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT '''' || p_name || ''' · breakout room' $$;
REVOKE ALL ON FUNCTION public._chat_breakout_title(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_breakout_name(p_room jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v text := btrim(regexp_replace(COALESCE(p_room ->> 'name', ''), '\s+', ' ', 'g'));
BEGIN
  IF char_length(v) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'breakout: a room name is 1 to 60 characters' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_name(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_breakout_add_room(p_session uuid, p_conversation uuid, p_position integer, p_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_root uuid;
  v_id   uuid;
BEGIN
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
  VALUES (p_conversation, NULL, public._chat_breakout_title(p_name), 'message', 'breakout_room', clock_timestamp())
  RETURNING id INTO v_root;
  INSERT INTO public.chat_breakout_rooms (session_id, position, name, root_message_id)
  VALUES (p_session, p_position, p_name, v_root) RETURNING id INTO v_id;
  UPDATE public.chat_conversations cv SET last_message_at = clock_timestamp() WHERE cv.id = p_conversation;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_add_room(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._chat_breakout_check(p_rooms jsonb, p_people jsonb, p_seconds integer)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF jsonb_typeof(p_rooms) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rooms) NOT BETWEEN 2 AND 15 THEN
    RAISE EXCEPTION 'breakout: 2 to 15 rooms' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(p_people, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'breakout: people must be an object' USING ERRCODE = '22023';
  END IF;
  IF p_seconds IS NOT NULL AND p_seconds NOT BETWEEN 60 AND 10800 THEN
    RAISE EXCEPTION 'breakout: a timer is 1 to 180 minutes' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_check(jsonb, jsonb, integer) FROM PUBLIC, anon, authenticated;

-- p_rooms: [{"name"}], 2 to 15. p_people: {"<user id>": <index into p_rooms> | null}; people not in the call are ignored.
CREATE FUNCTION public.chat_call_breakout_open(p_call uuid, p_rooms jsonb, p_people jsonb, p_seconds integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid;
  v_conv uuid;
  v_s    uuid;
  v_ids  uuid[] := '{}';
  r      record;
BEGIN
  v_uid := public._chat_breakout_host_begin(p_call);
  IF public._plan_limited(public._plan_call_host(p_call)) THEN
    RAISE EXCEPTION 'calls: breakout rooms need Premium' USING ERRCODE = 'CC030';
  END IF;
  PERFORM public._chat_breakout_check(p_rooms, p_people, p_seconds);
  IF EXISTS (SELECT 1 FROM public._chat_breakout_open_session(p_call)) THEN
    RAISE EXCEPTION 'breakout: rooms are already open' USING ERRCODE = 'CC041';
  END IF;
  SELECT c.conversation_id INTO v_conv FROM public.chat_calls c WHERE c.id = p_call;
  PERFORM public.call_recording_stop_for_call(p_call);

  INSERT INTO public.chat_breakout_sessions (call_id, opened_by, timer_ends_at)
  VALUES (p_call, v_uid, now() + make_interval(secs => p_seconds)) RETURNING id INTO v_s;
  FOR r IN SELECT x, n FROM jsonb_array_elements(p_rooms) WITH ORDINALITY q(x, n) ORDER BY n LOOP
    v_ids := v_ids || public._chat_breakout_add_room(v_s, v_conv, r.n::integer, public._chat_breakout_name(r.x));
  END LOOP;
  -- An index outside the list reads as NULL: the main call.
  INSERT INTO public.chat_breakout_people (session_id, user_id, assigned_room, prompt)
  SELECT v_s, q.user_id, q.room, q.room IS NOT NULL
    FROM (SELECT pp.user_id, v_ids[(p_people ->> pp.user_id::text)::integer + 1] AS room
            FROM public._chat_call_people(p_call) pp JOIN auth.users u ON u.id = pp.user_id) q;
  PERFORM public._chat_breakout_publish(p_call);
  RETURN (SELECT c.breakout FROM public.chat_calls c WHERE c.id = p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_open(uuid, jsonb, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_open(uuid, jsonb, jsonb, integer) TO authenticated;

-- p_rooms: every room to keep, [{"id": uuid | null, "name"}]; an open room not listed is deleted. p_people: only the people
-- the host moved. p_timer: true sets the timer to p_seconds from now, or removes it (NULL); false leaves it.
CREATE FUNCTION public.chat_call_breakout_edit(p_call uuid, p_rooms jsonb, p_people jsonb, p_timer boolean DEFAULT false,
                                               p_seconds integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s      public.chat_breakout_sessions;
  v_conv uuid;
  v_ids  uuid[] := '{}';
  v_id   uuid;
  v_name text;
  v_to   uuid;
  r      record;
BEGIN
  PERFORM public._chat_breakout_host_begin(p_call);
  PERFORM public._chat_breakout_check(p_rooms, p_people, p_seconds);
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'breakout: rooms are closed' USING ERRCODE = 'CC040';
  END IF;
  SELECT c.conversation_id INTO v_conv FROM public.chat_calls c WHERE c.id = p_call;

  FOR r IN SELECT x, n FROM jsonb_array_elements(p_rooms) WITH ORDINALITY q(x, n) ORDER BY n LOOP
    v_name := public._chat_breakout_name(r.x);
    IF r.x ->> 'id' IS NULL THEN
      v_id := public._chat_breakout_add_room(s.id, v_conv, r.n::integer, v_name);
    ELSE
      UPDATE public.chat_breakout_rooms b SET name = v_name, position = r.n
       WHERE b.id = (r.x ->> 'id')::uuid AND b.session_id = s.id AND b.deleted_at IS NULL
      RETURNING b.id INTO v_id;
      IF v_id IS NULL THEN
        RAISE EXCEPTION 'breakout: no such room' USING ERRCODE = '22023';
      END IF;
      UPDATE public.chat_messages m SET body = public._chat_breakout_title(v_name)
        FROM public.chat_breakout_rooms b
       WHERE b.id = v_id AND m.id = b.root_message_id AND m.body IS DISTINCT FROM public._chat_breakout_title(v_name);
    END IF;
    IF v_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'breakout: a room is listed twice' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_id;
  END LOOP;
  UPDATE public.chat_breakout_rooms b SET deleted_at = now(), help_by = NULL, help_at = NULL
   WHERE b.session_id = s.id AND b.deleted_at IS NULL AND b.id <> ALL (v_ids);
  IF p_timer THEN
    UPDATE public.chat_breakout_sessions x SET timer_ends_at = now() + make_interval(secs => p_seconds) WHERE x.id = s.id;
  END IF;

  FOR r IN SELECT p.*, COALESCE(p_people, '{}'::jsonb) ? p.user_id::text AS moved
             FROM public.chat_breakout_people p WHERE p.session_id = s.id LOOP
    v_to := CASE WHEN r.moved THEN v_ids[(p_people ->> r.user_id::text)::integer + 1]
                 WHEN r.assigned_room = ANY (v_ids) THEN r.assigned_room END;
    -- To the main call, by the host or because the room is gone: at once, with nothing to answer.
    IF r.current_room IS NOT NULL AND ((r.moved AND v_to IS NULL) OR r.current_room <> ALL (v_ids)) THEN
      UPDATE public.chat_breakout_people p SET current_room = NULL, moved_at = now()
       WHERE p.session_id = s.id AND p.user_id = r.user_id;
      PERFORM public._chat_breakout_end_stay(p_call, r.user_id, now());
      r.current_room := NULL;
    END IF;
    UPDATE public.chat_breakout_people p
       SET assigned_room = v_to,
           prompt = CASE WHEN v_to IS NULL OR v_to = r.current_room THEN false
                         WHEN v_to IS DISTINCT FROM r.assigned_room THEN true ELSE p.prompt END
     WHERE p.session_id = s.id AND p.user_id = r.user_id;
  END LOOP;
  PERFORM public._chat_breakout_publish(p_call);
  RETURN (SELECT c.breakout FROM public.chat_calls c WHERE c.id = p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_edit(uuid, jsonb, jsonb, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_edit(uuid, jsonb, jsonb, boolean, integer) TO authenticated;

-- In 30 seconds, or now. The deadline only ever moves earlier, so pressing again changes nothing.
CREATE FUNCTION public.chat_call_breakout_close(p_call uuid, p_now boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_breakout_host_begin(p_call);
  UPDATE public.chat_breakout_sessions s
     SET close_at = LEAST(s.close_at, now() + CASE WHEN p_now THEN interval '0' ELSE interval '30 seconds' END)
   WHERE s.call_id = p_call AND s.closed_at IS NULL;
  IF FOUND THEN
    IF p_now THEN
      PERFORM public._chat_breakout_settle(p_call);
    ELSE
      PERFORM public._chat_breakout_publish(p_call);
    END IF;
  END IF;
  RETURN (SELECT c.breakout FROM public.chat_calls c WHERE c.id = p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_close(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_close(uuid, boolean) TO authenticated;

-- ── 5. Everyone's actions ───────────────────────────────────────────────────
-- Not now: the dialog stays away until the host gives another room.
CREATE FUNCTION public.chat_call_breakout_prompt(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  UPDATE public.chat_breakout_people p SET prompt = false FROM public._chat_breakout_open_session(p_call) s
   WHERE p.session_id = s.id AND p.user_id = auth.uid() AND p.prompt;
  IF FOUND THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_prompt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_prompt(uuid) TO authenticated;

-- Ask for help, or take it back: only from inside the room, and never while the host is in it.
CREATE FUNCTION public.chat_call_breakout_help(p_call uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_host uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  v_host := public._chat_call_host_of(p_call);
  UPDATE public.chat_breakout_rooms r
     SET help_by = CASE WHEN p_on THEN v_uid END, help_at = CASE WHEN p_on THEN now() END
    FROM public._chat_breakout_open_session(p_call) s, public.chat_breakout_people p
   WHERE p.session_id = s.id AND p.user_id = v_uid AND p.present AND r.id = p.current_room AND r.deleted_at IS NULL
     AND v_uid IS DISTINCT FROM v_host
     AND (r.help_at IS NOT NULL) IS DISTINCT FROM p_on
     AND NOT (p_on AND EXISTS (SELECT 1 FROM public.chat_breakout_people h WHERE h.session_id = s.id AND h.user_id = v_host
                                                                             AND h.present AND h.current_room = r.id));
  IF FOUND THEN
    PERFORM public._chat_breakout_publish(p_call);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_breakout_help(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_breakout_help(uuid, boolean) TO authenticated;

-- The person pressed Leave. The host's leaving starts the 30 seconds; coming back lifts them (_chat_breakout_arrive).
CREATE FUNCTION public.chat_call_leave(p_call uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  s     public.chat_breakout_sessions;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public._chat_breakout_open_session(p_call)) THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  UPDATE public.chat_breakout_people p SET present = false, current_room = NULL, prompt = false, moved_at = NULL
   WHERE p.session_id = s.id AND p.user_id = v_uid;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM public._chat_breakout_end_stay(p_call, v_uid, now());
  IF public._chat_call_host_of(p_call) = v_uid THEN
    UPDATE public.chat_breakout_sessions x SET host_gone_at = COALESCE(x.host_gone_at, now() + interval '30 seconds') WHERE x.id = s.id;
  END IF;
  PERFORM public._chat_breakout_publish(p_call);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_leave(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_call_leave(uuid) TO authenticated;

-- ── 6. The call ends, or loses its host ─────────────────────────────────────
CREATE FUNCTION public._trg_p1908_call_ended()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_breakout_shut(NEW.id, LEAST(NEW.ended_at, (SELECT public._chat_breakout_deadline(s)
    FROM public.chat_breakout_sessions s WHERE s.call_id = NEW.id AND s.closed_at IS NULL)));
  NEW.breakout := NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1908_call_ended() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_p1908_call_ended
  BEFORE UPDATE OF ended_at ON public.chat_calls
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION public._trg_p1908_call_ended();

CREATE FUNCTION public._trg_p1908_host_gone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_breakout_sessions s SET host_gone_at = COALESCE(s.host_gone_at, now() + interval '30 seconds')
   WHERE s.call_id = NEW.id AND s.closed_at IS NULL;
  IF FOUND THEN
    PERFORM public._chat_breakout_publish(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1908_host_gone() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_p1908_host_gone
  AFTER UPDATE OF host_revoked_at ON public.chat_calls
  FOR EACH ROW WHEN (OLD.host_revoked_at IS NULL AND NEW.host_revoked_at IS NOT NULL)
  EXECUTE FUNCTION public._trg_p1908_host_gone();

-- ── 7. Transcripts: cut the audio by room ───────────────────────────────────
-- The cleanup keeps only the loudest microphone of those it compares, second by second. People in different rooms do not
-- hear each other, so each stretch is cut into places (each room, and the main call), and a place is cut again only when
-- the people in it change. With no stay in the stretch the input comes back as it was.
CREATE FUNCTION public._chat_breakout_split(p_conversation uuid, p_segments jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH seg AS (
    SELECT q.n, (q.x ->> 'start')::timestamptz AS a, (q.x ->> 'end')::timestamptz AS b,
           ARRAY(SELECT v::uuid FROM jsonb_array_elements_text(q.x -> 'member_ids') v) AS members,
           ARRAY(SELECT v::uuid FROM jsonb_array_elements_text(COALESCE(q.x -> 'compare_ids', q.x -> 'member_ids')) v) AS compare
      FROM jsonb_array_elements(p_segments) WITH ORDINALITY q(x, n)),
  mic AS (SELECT DISTINCT s.n, c.id, m.profile_id FROM seg s, unnest(s.compare || s.members) c(id)
            JOIN public.transcribe_room_members m ON m.id = c.id),
  stay AS (   -- a microphone in a room, clipped to its stretch
    SELECT s.n, mic.id, p.room_id, GREATEST(p.a, s.a) AS a, LEAST(p.b, s.b) AS b
      FROM seg s JOIN mic ON mic.n = s.n
      JOIN public._chat_breakout_spans(p_conversation) p ON p.user_id = mic.profile_id AND p.a < s.b AND p.b > s.a),
  edge AS (
    SELECT n, a AS t FROM seg UNION SELECT n, b FROM seg UNION SELECT n, a FROM stay UNION SELECT n, b FROM stay),
  slot AS (SELECT * FROM (SELECT n, t AS a, lead(t) OVER (PARTITION BY n ORDER BY t) AS b FROM edge) e WHERE b IS NOT NULL),
  place AS (
    SELECT l.n, l.a, l.b, t.room_id, array_agg(DISTINCT mic.id ORDER BY mic.id) AS ids
      FROM slot l JOIN mic ON mic.n = l.n
      LEFT JOIN LATERAL (SELECT y.room_id FROM stay y WHERE y.n = l.n AND y.id = mic.id AND y.a <= l.a AND y.b >= l.b
                          ORDER BY y.a DESC LIMIT 1) t ON true
     GROUP BY 1, 2, 3, 4),
  run AS (    -- neighbours with the same people in the same place are one piece
    SELECT *, sum(fresh) OVER (PARTITION BY n, room_id ORDER BY a) AS g
      FROM (SELECT *, CASE WHEN lag(b) OVER w = a AND lag(ids) OVER w = ids THEN 0 ELSE 1 END AS fresh
              FROM place WINDOW w AS (PARTITION BY n, room_id ORDER BY a)) f),
  piece AS (SELECT n, room_id, g, ids, min(a) AS a, max(b) AS b FROM run GROUP BY 1, 2, 3, 4)
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM stay) THEN p_segments ELSE COALESCE((
    SELECT jsonb_agg(jsonb_build_object('start', o.a, 'end', o.b, 'member_ids', to_jsonb(o.mine), 'compare_ids', to_jsonb(o.near))
                     ORDER BY o.n, o.a, o.room_id NULLS FIRST)
      FROM (SELECT p.n, p.room_id, p.a, p.b,
                   ARRAY(SELECT i FROM unnest(p.ids) i WHERE i = ANY (s.members)) AS mine,
                   ARRAY(SELECT i FROM unnest(p.ids) i WHERE i = ANY (s.compare)) AS near
              FROM piece p JOIN seg s ON s.n = p.n) o
     WHERE cardinality(o.mine) > 0), '[]'::jsonb) END;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_split(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- One place for all three makers of jobs (a room's end, before round 1, a round's cut).
CREATE FUNCTION public._transcribe_job_breakouts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv uuid := NEW.conversation_id;
  v_in   jsonb;
  v_out  jsonb;
BEGIN
  IF NEW.event_id IS NOT NULL THEN
    SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = NEW.event_id;
  END IF;
  v_in := CASE WHEN NEW.kind = 'room' THEN NEW.segments
               ELSE jsonb_build_array(jsonb_build_object('start', NEW.window_start, 'end', NEW.window_end,
                      'member_ids', (SELECT COALESCE(jsonb_agg(s -> 'member_id'), '[]'::jsonb) FROM jsonb_array_elements(NEW.seats) s))) END;
  IF v_conv IS NULL OR v_in IS NULL THEN
    RETURN NEW;
  END IF;
  v_out := public._chat_breakout_split(v_conv, v_in);
  IF v_out IS DISTINCT FROM v_in THEN
    NEW.segments := v_out;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Words compared across rooms are worse than words cut by room, and no words at all are worse than both.
  RAISE WARNING 'P1908: cutting a cleanup job by breakout room failed: %', SQLSTATE;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._transcribe_job_breakouts() FROM PUBLIC, anon, authenticated;
-- After transcribe_job_after_switch_on (triggers fire in name order), which may refuse the job.
CREATE TRIGGER transcribe_job_breakouts
  BEFORE INSERT ON public.transcribe_round_clean_jobs
  FOR EACH ROW EXECUTE FUNCTION public._transcribe_job_breakouts();

-- ── 8. Existing functions, each with its P1908 lines ────────────────────────
-- from 20261209090118_p1805_pass_counts_started_calls_when_starting.sql
CREATE OR REPLACE FUNCTION public._chat_call_rate_retry(p_uid uuid, p_conversation uuid, p_call uuid, p_ring boolean)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  l       record;
  r       record;
  v_n     integer;
  v_at    timestamptz;
  v_clear timestamptz;
  v_since timestamptz;
BEGIN
  SELECT * INTO l FROM public._chat_call_limits();
  SELECT * INTO r FROM public._chat_call_rate_limits();

  -- S2: different calls in the last 5 minutes, each dated by its latest pass (or start, unless this pass joins a running
  -- call), the call being joined left out.
  SELECT count(*) INTO v_n
    FROM (SELECT t.id FROM (
            SELECT p.call_id AS id FROM public.chat_call_passes p
             WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
            UNION
            SELECT c.id FROM public.chat_calls c
             WHERE (p_ring OR p_call IS NULL) AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
           WHERE t.id IS DISTINCT FROM p_call) d;
  IF v_n >= l.passes_per_5min THEN
    SELECT d.item_at INTO v_at
      FROM (SELECT t.id, max(t.item_at) AS item_at FROM (
              SELECT p.call_id AS id, p.issued_at AS item_at FROM public.chat_call_passes p
               WHERE p.user_id = p_uid AND p.issued_at > now() - interval '5 minutes'
              UNION ALL
              SELECT c.id, c.started_at FROM public.chat_calls c
               WHERE (p_ring OR p_call IS NULL) AND c.started_by = p_uid AND c.started_at > now() - interval '5 minutes') t
             WHERE t.id IS DISTINCT FROM p_call
             GROUP BY t.id) d
     ORDER BY d.item_at
     OFFSET v_n - l.passes_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S2 backstop: every pass in the last 5 minutes, rejoins included.
  -- P1908: a move between the rooms of a running call has its own allowance (_chat_breakout_move_retry).
  SELECT count(*) INTO v_n FROM public.chat_call_passes p
   WHERE p.user_id = p_uid AND NOT p.room_move AND p.issued_at > now() - interval '5 minutes';
  IF v_n >= r.passes_all_per_5min THEN
    SELECT p.issued_at INTO v_at FROM public.chat_call_passes p
     WHERE p.user_id = p_uid AND NOT p.room_move AND p.issued_at > now() - interval '5 minutes'
     ORDER BY p.issued_at
     OFFSET v_n - r.passes_all_per_5min LIMIT 1;
    v_clear := GREATEST(v_clear, v_at + interval '5 minutes');
  END IF;

  -- S1 (ring only): this caller's unanswered rings in this chat since the later of the window's start and the chat's
  -- latest answered call. Only an answer resets it; a call-back that is missed, declined or busy does not.
  IF p_ring THEN
    v_since := GREATEST(now() - r.ring_window,
                        COALESCE((SELECT max(c.answered_at) FROM public.chat_calls c
                                   WHERE c.conversation_id = p_conversation AND c.answered_at IS NOT NULL),
                                 '-infinity'::timestamptz));
    SELECT count(*) INTO v_n FROM public.chat_calls c
     WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
       AND c.started_at > v_since;
    IF v_n >= r.unanswered_rings THEN
      SELECT c.started_at INTO v_at FROM public.chat_calls c
       WHERE c.started_by = p_uid AND c.conversation_id = p_conversation AND c.answered_at IS NULL
         AND c.started_at > v_since
       ORDER BY c.started_at
       OFFSET v_n - r.unanswered_rings LIMIT 1;
      v_clear := GREATEST(v_clear, v_at + r.ring_window);
    END IF;
  END IF;

  IF v_clear IS NULL THEN
    RETURN NULL;
  END IF;
  -- Rounded up, plus one second, never below 1: a press at the end of the wait is let through.
  RETURN GREATEST(1, ceil(extract(epoch FROM (v_clear - now())))::integer + 1);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_rate_retry(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

-- A new argument makes a new function, and two would make a three-argument call ambiguous. The default keeps the deployed
-- call-pass, which sends three, working.
DROP FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid);

-- from 20261224020810_p1892_early_host_notice.sql
CREATE OR REPLACE FUNCTION public.chat_call_issue_pass(p_uid uuid, p_conversation uuid, p_session uuid, p_room uuid DEFAULT NULL)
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
  v_move             boolean;      -- P1908
  v_breakout         jsonb;        -- P1908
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
  -- P1908: a room is only ever a room of the running call, so a request for one never starts a call.
  IF p_room IS NOT NULL AND v_call IS NULL THEN
    RAISE EXCEPTION 'calls: call over' USING ERRCODE = 'CC008';
  END IF;
  PERFORM public._chat_breakout_settle(v_call);
  IF p_room IS NOT NULL AND NOT public._chat_breakout_may_enter(v_call, p_uid, p_room) THEN
    RAISE EXCEPTION 'calls: room not open' USING ERRCODE = 'CC040';
  END IF;
  v_move := public._chat_breakout_is_move(v_call, p_uid);
  IF v_move THEN
    v_retry := public._chat_breakout_move_retry(v_call, p_uid);
  ELSE
    v_retry := public._chat_call_rate_retry(p_uid, p_conversation, v_call, false);
  END IF;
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

  INSERT INTO public.chat_call_passes (call_id, user_id, session_id, room_move) VALUES (v_call, p_uid, p_session, v_move)
  RETURNING id INTO v_pass;
  v_breakout := public._chat_breakout_arrive(v_call, p_uid, p_room);  -- P1908: where they are now

  -- P1892: the host's own hours, when less is left than this call can still last. From now on, also in an event opened
  -- early: the hours count from the host's own join, and this is it. Only the host is ever told; null for everyone else.
  v_payer := public._plan_call_host(v_call);
  IF v_payer = p_uid THEN
    v_left := public._plan_meeting_seconds_left(p_uid);
    IF v_left >= extract(epoch FROM v_ends - now()) THEN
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
    'host_minutes_left', ceil(v_left / 60.0)::integer,
    -- P1908: {room, muted, until}, null when no rooms are open.
    'breakout', v_breakout
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_issue_pass(uuid, uuid, uuid, uuid) TO service_role;

-- from 20261222073413_p1892_meeting_hours.sql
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

  PERFORM public._chat_breakout_settle(p_call);  -- P1908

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
  INSERT INTO public.chat_call_seen AS s (call_id, sid, user_id, joined_at, last_seen, camera, room_id)
  SELECT p_call, k ->> 'sid', (k ->> 'uid')::uuid,
         to_timestamp(LEAST(COALESCE((k ->> 'joined_at')::double precision, extract(epoch FROM now())), extract(epoch FROM now()))),
         now(), COALESCE((k ->> 'camera')::boolean, false), (k ->> 'room')::uuid
    FROM jsonb_array_elements(v_kept) k
  ON CONFLICT (call_id, sid) DO UPDATE SET last_seen = now(), camera = EXCLUDED.camera, gone_at = NULL;
  UPDATE public.chat_call_seen s SET gone_at = now()
   WHERE s.call_id = p_call AND s.gone_at IS NULL
     AND s.sid <> ALL (SELECT k ->> 'sid' FROM jsonb_array_elements(v_kept) k);
  -- P1908: presence, the host's absence, and anyone connected to a room that is not theirs.
  v_remove := v_remove || public._chat_breakout_sweep(p_call, v_kept);

  -- 3. Credit minutes per connection (whole minutes from joined_at, at least one) and the data estimate per receiving
  --    connection: each receives every other voice (0.6 MB/min) and the cameras on its
  --    screen, at most 8 others (5 MB/min). P1892: a camera that is not on screen is not received.
  FOR r IN SELECT * FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL LOOP
    -- P1908: people receive only their own room.
    SELECT count(*), count(*) FILTER (WHERE s.camera) INTO v_people, v_cams FROM public.chat_call_seen s
     WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.room_id IS NOT DISTINCT FROM r.room_id;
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
REVOKE ALL ON FUNCTION public.chat_call_sweep_call(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;

-- from 20261206124553_p1780_call_screen_share.sql
CREATE OR REPLACE FUNCTION public._chat_call_sweep_share(p_call uuid, p_participants jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p         jsonb;
  scr       jsonb;
  r         record;
  v_people  integer;
  v_users   integer;
  v_newest  text;
  v_over    boolean;
  v_back    boolean;
  v_multi   boolean;
  v_size    boolean;
  v_cnt     integer;
  v_add     integer;
  v_mb      numeric;
  v_mb_all  numeric := 0;
  v_bad     boolean;
  v_unshare jsonb := '[]'::jsonb;
  v_w       numeric;
  v_h       numeric;
  v_rate    numeric := public._chat_call_share_mb_per_minute();
BEGIN
  -- 1. Each kept connection's share as the engine reports it now. A share the engine no longer reports (stopped, or a
  --    connection not listed) is cleared first, so it is neither counted nor kept as the newest.
  UPDATE public.chat_call_seen s
     SET share_last_track = share_track, share_track = NULL, share_credited_at = NULL
   WHERE s.call_id = p_call AND s.share_track IS NOT NULL
     AND (s.gone_at IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
            WHERE x ->> 'sid' = s.sid AND jsonb_typeof(x -> 'screen') = 'object' AND x -> 'screen' ->> 'track' = s.share_track));
  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) LOOP
    scr := p -> 'screen';
    IF jsonb_typeof(scr) = 'object' AND COALESCE(scr ->> 'track', '') <> '' THEN
      UPDATE public.chat_call_seen s
         SET share_track = scr ->> 'track', share_credited_at = NULL,
             share_since = CASE WHEN s.share_last_track = scr ->> 'track' AND s.share_since IS NOT NULL THEN s.share_since
                                ELSE now() END
       WHERE s.call_id = p_call AND s.sid = p ->> 'sid' AND s.gone_at IS NULL
         AND s.share_track IS DISTINCT FROM scr ->> 'track';
    END IF;
  END LOOP;

  -- Connections receive the share (the count); people decide the size limit, as the pass does (review round 1, Opus M3).
  SELECT count(*), count(DISTINCT s.user_id) INTO v_people, v_users
    FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  v_over := v_users > public._chat_call_share_max();
  -- D2: the newest share wins. Two shares first seen in this run tie; the server ends neither this run and the pages
  -- decide (each stops its own on seeing a newer one), so the server never ends the newer of two close starts (Opus
  -- M1). A tie that outlives its first run is broken by the larger sid, so two shares never run on (security review).
  -- A share the sweep already ended and that came back (same track, unmuted by its page) never counts as newest.
  -- P1908: decided per room, in the loop below: a share in one room never ends a share in another.

  -- 2. Count and decide, share by share.
  FOR r IN SELECT s.*, (SELECT x FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
                         WHERE x ->> 'sid' = s.sid LIMIT 1) -> 'screen' AS scr
             FROM public.chat_call_seen s
            WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.share_track IS NOT NULL LOOP
    SELECT count(*) INTO v_people FROM public.chat_call_seen s
     WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.room_id IS NOT DISTINCT FROM r.room_id;
  SELECT CASE WHEN count(*) = 1 OR max(s.share_since) < now() THEN max(s.sid) END INTO v_newest FROM public.chat_call_seen s
   WHERE s.call_id = p_call AND s.room_id IS NOT DISTINCT FROM r.room_id AND s.gone_at IS NULL AND s.share_track IS NOT NULL
     AND s.share_track IS DISTINCT FROM s.share_ended_track
     AND s.share_since = (SELECT max(t.share_since) FROM public.chat_call_seen t
                           WHERE t.call_id = p_call AND t.room_id IS NOT DISTINCT FROM r.room_id AND t.gone_at IS NULL AND t.share_track IS NOT NULL
                             AND t.share_track IS DISTINCT FROM t.share_ended_track);
    -- Whole minutes since the last count, at least one on first sight, at most 5 per run (a long gap is caught up over
    -- the next runs).
    v_add := CASE WHEN r.share_credited_at IS NULL THEN 1
                  ELSE LEAST(5, floor(extract(epoch FROM now() - r.share_credited_at) / 60.0)::integer) END;
    -- Every share on the connection is counted, not only the one reported first (Gemini r4).
    -- At most 2 counted: the count is the page's own claim, and more than one share is ended and revoked this minute
    -- anyway; uncapped, a page could fill the month's meter and its watchers' shares in one run (security review r5).
    v_cnt := LEAST(2, GREATEST(1, COALESCE(CASE WHEN r.scr ->> 'count' ~ '^[0-9]{1,6}$' THEN (r.scr ->> 'count')::integer END, 1)));
    IF v_add > 0 AND v_people > 1 THEN
      v_mb := v_add * v_rate * v_cnt * (v_people - 1);
      v_mb_all := v_mb_all + v_mb;
      UPDATE public.chat_call_seen s SET mb_credited = s.mb_credited + v_add * v_rate * v_cnt
       WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.sid <> r.sid AND s.room_id IS NOT DISTINCT FROM r.room_id;
    END IF;
    IF v_add > 0 THEN
      UPDATE public.chat_call_seen s
         SET share_credited_at = CASE WHEN r.share_credited_at IS NULL THEN now()
                                      ELSE r.share_credited_at + make_interval(mins => v_add) END
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
    -- A size that is not a number counts as none (a size the engine does not report is not checked: spec, ACCEPT).
    v_w := CASE WHEN r.scr ->> 'width' ~ '^[0-9]+(\.[0-9]+)?$' THEN (r.scr ->> 'width')::numeric END;
    v_h := CASE WHEN r.scr ->> 'height' ~ '^[0-9]+(\.[0-9]+)?$' THEN (r.scr ->> 'height')::numeric END;
    -- An ended track reported unmuted on any later run is always ended again: its mute failed, or its page unmuted it
    -- (an honest page never does: it unpublishes and starts a new track). Whether it went away in between is not asked,
    -- so a quick unmute does not escape (security review r4, Opus r4).
    v_back := r.share_track IS NOT DISTINCT FROM r.share_ended_track;
    -- More than one share on one connection: never an honest page (Gemini r3, Opus r3).
    v_multi := v_cnt > 1;
    -- The size limit in either orientation: a portrait window of 720x1280 is the same size as 1280x720 (Gemini r2).
    v_size := GREATEST(COALESCE(v_w, 0), COALESCE(v_h, 0)) > 1280 OR LEAST(COALESCE(v_w, 0), COALESCE(v_h, 0)) > 720;
    v_bad := v_over OR v_back OR v_multi OR v_size OR (v_newest IS NOT NULL AND r.sid <> v_newest);
    IF v_bad THEN
      v_unshare := v_unshare || jsonb_build_array(jsonb_build_object(
                     'identity', r.user_id::text, 'track', r.share_track,
                     'tracks', CASE WHEN jsonb_typeof(r.scr -> 'tracks') = 'array' THEN r.scr -> 'tracks' ELSE '[]'::jsonb END,
                     -- The same track still there after two ends; a second size end on a NEW track (a page republishing
                     -- past the limit; a failed mute of one oversize track is not counted twice: Gemini r4).
                     'revoke', v_over OR v_multi OR (v_back AND r.share_track_ends >= 2)
                               OR (v_size AND NOT v_back AND r.share_size_ends >= 1)));
      UPDATE public.chat_call_seen s
         SET share_ended_track = r.share_track,
             share_track_ends = CASE WHEN v_back THEN s.share_track_ends + 1 ELSE 1 END,
             share_size_ends = s.share_size_ends + CASE WHEN v_size AND NOT v_back THEN 1 ELSE 0 END
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
  END LOOP;

  IF v_mb_all > 0 THEN
    INSERT INTO public.chat_call_meter AS m (month, minutes, mb) VALUES (public._chat_call_month(), 0, v_mb_all)
    ON CONFLICT (month) DO UPDATE SET mb = m.mb + EXCLUDED.mb;
  END IF;
  RETURN v_unshare;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_sweep_share(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- from 20261125162601_p1711_call_round4.sql
CREATE OR REPLACE FUNCTION public.chat_call_sweep_begin()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease uuid;
  v_work  boolean;
  v_lock  boolean;
  r       record;
BEGIN
  v_work := public._chat_call_has_work();
  -- Review round 2 (Opus 1): every other locker takes the pass lock before a call row, so this step does too, before
  -- the lease row and the hour loop's call rows. Only when either loop has work: an idle run never waits on it.
  v_lock := EXISTS (SELECT 1 FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes')
         OR EXISTS (SELECT 1 FROM public.chat_calls c
                     WHERE c.ended_at IS NULL AND c.answered_at IS NULL AND c.ring_until <= now());
  IF v_lock THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  END IF;
  UPDATE public.chat_call_sweep_state
     SET lease_id = gen_random_uuid(), lease_until = now() + interval '55 seconds', last_run_at = now()
   WHERE id AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lease_id INTO v_lease;
  IF v_lease IS NULL THEN
    RETURN jsonb_build_object('lease', NULL);
  END IF;
  -- M4: a ring past its deadline ends as missed here, with no engine call. The pass lock was taken above, so an answer
  -- that committed while this run waited is seen by this statement and its call is left alone. A ring that passed its
  -- deadline after that check waits for the next run.
  -- Review round 3 (Gemini 1): the hour loop runs only under the pass lock too. A call that crossed its hour after the
  -- check above waits for the next run, rather than having its row locked here before the pass lock.
  IF v_lock THEN
    FOR r IN SELECT c.id FROM public.chat_calls c WHERE c.ended_at IS NULL AND c.ends_at < now() - interval '2 minutes' LOOP
      PERFORM public._chat_call_end(r.id, 'hour');
    END LOOP;
    FOR r IN SELECT c.id FROM public.chat_calls c
              WHERE c.ended_at IS NULL AND c.answered_at IS NULL AND c.ring_until <= now() LOOP
      PERFORM public._chat_call_end(r.id, 'missed');
    END LOOP;
  END IF;
  RETURN jsonb_build_object(
    'lease', v_lease,
    'engine', v_work,
    -- A ringing direct call has no room: the engine is not asked about it.
    'calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id,
                                            'rooms', public._chat_breakout_live_rooms(c.id)))
                         FROM public.chat_calls c
                        WHERE c.ended_at IS NULL AND NOT (c.ring_until IS NOT NULL AND c.answered_at IS NULL)),
                      '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_begin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_begin() TO service_role;

-- from 20261124031404_p1711_room_calls.sql
CREATE OR REPLACE FUNCTION public.chat_call_sweep_running(p_lease uuid, p_ids uuid[])
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public._chat_call_assert_lease(p_lease);
  RETURN COALESCE((SELECT array_agg(c.id) FROM public.chat_calls c
                    WHERE c.id = ANY (p_ids) AND c.ended_at IS NULL), '{}'::uuid[])
      -- P1908: a breakout room of a running call; ten seconds more for people on their way out of one that closed.
      || COALESCE((SELECT array_agg(b.id) FROM public.chat_breakout_rooms b
                     JOIN public.chat_breakout_sessions s ON s.id = b.session_id
                     JOIN public.chat_calls c ON c.id = s.call_id
                    WHERE b.id = ANY (p_ids) AND c.ended_at IS NULL
                      AND COALESCE(b.deleted_at, s.closed_at, 'infinity') > now() - interval '10 seconds'), '{}'::uuid[]);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_running(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_running(uuid, uuid[]) TO service_role;

-- from 20261125112703_p1711_call_ringing.sql
CREATE OR REPLACE FUNCTION public._chat_call_state(p_call uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'call_id', c.id, 'conversation_id', c.conversation_id, 'started_at', c.started_at, 'ends_at', c.ends_at,
    'ended_at', c.ended_at, 'end_reason', c.end_reason, 'started_by', c.started_by, 'video', c.video,
    'ring_until', c.ring_until, 'rang_at', c.rang_at, 'answered_at', c.answered_at, 'people', c.people,
    'breakout', c.breakout,
    'server_now', now())
  FROM public.chat_calls c WHERE c.id = p_call;
$$;
REVOKE ALL ON FUNCTION public._chat_call_state(uuid) FROM PUBLIC, anon, authenticated;

-- from 20261223174410_p1865_remove_target_in_call.sql
CREATE OR REPLACE FUNCTION public.chat_call_host_act(p_uid uuid, p_call uuid, p_action text, p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv uuid;
  v_kind text;
  v_res  text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('mute', 'mute_all', 'remove', 'let_in') THEN
    RAISE EXCEPTION 'calls: bad action' USING ERRCODE = '22023';
  END IF;
  -- P1908: the pass lock first, in the order chat_call_issue_pass takes it: rooms and passes change under it.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  SELECT c.conversation_id, cv.kind INTO v_conv, v_kind
    FROM public.chat_calls c JOIN public.chat_conversations cv ON cv.id = c.conversation_id
   WHERE c.id = p_call AND c.ended_at IS NULL;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  -- The chat's row first, as circle_remove and circle_let_in take it, so a host hand-over cannot pass mid-action.
  PERFORM 1 FROM public.chat_conversations cv WHERE cv.id = v_conv FOR UPDATE;
  IF NOT public._chat_call_host_check(p_call, p_uid) THEN
    RAISE EXCEPTION 'calls: not the host' USING ERRCODE = '42501';
  END IF;
  IF p_action = 'mute_all' THEN
    PERFORM public._chat_breakout_mute(p_call, p_uid, NULL);
    RETURN jsonb_build_object('ok', true, 'rooms', public._chat_breakout_live_rooms(p_call));
  END IF;
  IF p_target IS NULL OR p_target = p_uid THEN
    RAISE EXCEPTION 'calls: bad target' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'mute' THEN
    PERFORM public._chat_breakout_mute(p_call, p_uid, p_target);
    RETURN jsonb_build_object('ok', true, 'rooms', public._chat_breakout_live_rooms(p_call));
  END IF;
  IF p_action = 'let_in' THEN
    DELETE FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = p_target;
    RETURN jsonb_build_object('ok', true);
  END IF;
  -- remove: only someone who has been in this call (a pass for it, or a presence row), or is already removed.
  IF NOT (EXISTS (SELECT 1 FROM public.chat_call_passes p WHERE p.call_id = p_call AND p.user_id = p_target)
          OR EXISTS (SELECT 1 FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.user_id = p_target)
          OR EXISTS (SELECT 1 FROM public.chat_call_removals r WHERE r.call_id = p_call AND r.user_id = p_target)) THEN
    RAISE EXCEPTION 'calls: not in this call' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_breakout_drop(p_call, p_target);  -- P1908
  -- D5: for a guest the call is the meeting, so the meeting's own removal (they may ask again by the link).
  IF v_kind = 'circle' AND public._is_held_account(p_target) THEN
    v_res := public._circle_remove_member(v_conv, p_uid, p_target);
    RETURN jsonb_build_object('ok', true, 'guest', true, 'result', v_res, 'rooms', public._chat_breakout_live_rooms(p_call));
  END IF;
  -- D4: this call only. Written before call-pass disconnects them; never touches event_rsvps, event_removals or the
  -- chat's membership. Leaving a call does not end a listening round, so the removal does (as circle_remove does).
  INSERT INTO public.chat_call_removals (call_id, user_id, removed_by) VALUES (p_call, p_target, p_uid)
  ON CONFLICT (call_id, user_id) DO NOTHING;
  PERFORM public._lg_end_user_rounds_in_conv(v_conv, p_target, 'left');
  RETURN jsonb_build_object('ok', true, 'guest', false, 'rooms', public._chat_breakout_live_rooms(p_call));
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_host_act(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_host_act(uuid, uuid, text, uuid) TO service_role;

-- from 20261223172845_p1865_review_fixes.sql
CREATE OR REPLACE FUNCTION public.chat_call_host_view(p_call uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._chat_call_host_check(p_call, v_uid) THEN
    RETURN jsonb_build_object('is_host', false, 'removed', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'is_host', true,
    -- P1908: may this host open breakout rooms, or do they get the upgrade prompt?
    'breakout', CASE WHEN public._plan_limited(public._plan_call_host(p_call)) THEN 'upgrade' ELSE 'ok' END,
    'removed', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.user_id, 'name', COALESCE(p.name, '')) ORDER BY r.removed_at, r.user_id)
        FROM public.chat_call_removals r LEFT JOIN public.profiles p ON p.id = r.user_id
       WHERE r.call_id = p_call AND r.user_id <> v_uid), '[]'::jsonb));  -- the host's own old removal no longer holds
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_host_view(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_host_view(uuid) TO authenticated, service_role;

-- from 20261214090000_p1799_recording_is_premium.sql
CREATE OR REPLACE FUNCTION public.call_recording_start(p_conversation uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_call uuid;
  v_id   uuid;
  v_new  boolean := false;
  v_host uuid;
BEGIN
  v_call := public._call_recording_my_call(p_conversation, v_uid);
  IF v_call IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_in_call');
  END IF;
  -- Held to the end of the transaction: the call's end waits for this start, so its trigger stops what we insert.
  PERFORM 1 FROM public.chat_calls c
   WHERE c.id = v_call AND c.ended_at IS NULL
     FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_in_call'); END IF;
  -- P1908 decision 11: no recording while breakout rooms are open. Opening rooms locks this same row first.
  IF EXISTS (SELECT 1 FROM public.chat_breakout_sessions b WHERE b.call_id = v_call AND b.closed_at IS NULL
               AND public._chat_breakout_deadline(b) > now()) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'breakouts');
  END IF;
  -- The running recording we join, held until we commit: a stop waits for us, and one that won finds it stopped here.
  SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL FOR SHARE;
  IF v_id IS NULL THEN
    -- P1822 plans: video recording is part of Premium, by the host's plan. Joining a running recording is not a new one.
    v_host := public._plan_call_host(v_call);
    IF public._plan_limited(v_host) THEN
      RETURN jsonb_build_object('ok', false, 'reason', CASE WHEN v_host = v_uid THEN 'plan_host' ELSE 'plan_other' END);
    END IF;
    BEGIN
      INSERT INTO public.call_recordings (conversation_id, call_id, started_by)
      VALUES (p_conversation, v_call, v_uid) RETURNING id INTO v_id;
      v_new := true;
    EXCEPTION WHEN unique_violation THEN
      SELECT r.id INTO v_id FROM public.call_recordings r WHERE r.call_id = v_call AND r.stopped_at IS NULL FOR SHARE;
      IF v_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_running');
      END IF;
    END;
  END IF;
  INSERT INTO public.call_recording_people (recording_id, user_id) VALUES (v_id, v_uid) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'recording_id', v_id, 'created', v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.call_recording_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_recording_start(uuid) TO authenticated;

-- from 20261103100000_p1604_incomplete_mark.sql
CREATE OR REPLACE FUNCTION public._post_clean_round_item(
  p_job_id uuid, p_member_id uuid, p_chunk_ms bigint, p_text text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_max CONSTANT integer := 4000;
  v_job     public.transcribe_round_clean_jobs;
  v_prior   uuid;
  v_speaker uuid;
  v_consent timestamptz;
  v_line    text;
  v_conv    uuid;
  v_since   timestamptz;
  v_round   public.event_rounds;
  v_thread  public.chat_round_threads;
  v_root    uuid;
  v_root_at timestamptz;
  v_root_del timestamptz;
  v_root_id uuid;
  v_msg     uuid;
  v_first   timestamptz;
  v_n_rounds integer;
  v_place   text;
  v_room    public.transcribe_rooms;
BEGIN
  -- The caller (post_clean_round) holds the job row FOR UPDATE and has checked the claim and the switch.
  SELECT j.* INTO v_job FROM public.transcribe_round_clean_jobs j WHERE j.id = p_job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clean post: job is gone' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_job.seats) s WHERE s ->> 'member_id' = p_member_id::text) THEN
    RAISE EXCEPTION 'clean post: member is not in the job snapshot' USING ERRCODE = '22023';
  END IF;

  SELECT p.chat_message_id INTO v_prior FROM public.transcribe_round_clean_posts p
   WHERE p.job_id = p_job_id AND p.member_id = p_member_id AND p.chunk_ms = p_chunk_ms;
  IF FOUND THEN
    RETURN v_prior;                              -- idempotent: never posted twice
  END IF;

  v_line := btrim(COALESCE(p_text, ''));
  IF v_line = '' THEN
    RETURN NULL;
  END IF;
  IF char_length(v_line) > c_max THEN
    v_line := regexp_replace(left(v_line, c_max), '\s+\S*$', '');
    IF v_line = '' THEN
      v_line := left(btrim(p_text), c_max);
    END IF;
  END IF;

  SELECT m.profile_id, m.consent_given_at INTO v_speaker, v_consent
    FROM public.transcribe_room_members m WHERE m.id = p_member_id;
  IF v_speaker IS NULL OR v_consent IS NULL THEN
    RETURN NULL;                                 -- no consent, or the account is gone
  END IF;
  -- Erasure of this speaker takes the same lock first (P1592): either we finish before it, or we find the account gone.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1592:speaker:' || v_speaker::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_speaker) THEN
    RETURN NULL;
  END IF;

  IF v_job.event_id IS NOT NULL THEN
    SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = v_job.event_id;
    IF v_conv IS NULL THEN
      INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', v_job.event_id)
      ON CONFLICT (event_id) WHERE kind = 'event' DO NOTHING;
      SELECT c.id INTO v_conv FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = v_job.event_id;
    END IF;
    IF v_conv IS NULL THEN
      RAISE EXCEPTION 'clean post: event channel unavailable' USING ERRCODE = '42501';
    END IF;
  ELSE
    -- P1604: a chat's room has its chat; a plain room has none, and its words go to the history table only
    -- (post_clean_round has already written them there).
    v_conv := v_job.conversation_id;
    IF v_conv IS NULL THEN
      RETURN NULL;
    END IF;
  END IF;
  v_since := public._chat_access_since(v_conv, v_speaker);
  IF v_since IS NULL THEN
    RETURN NULL;                                 -- words reach only readers of this channel
  END IF;

  -- P1908: words said in a breakout room go to that room's thread, whatever kind of job cleaned them.
  v_root := public._chat_breakout_root_at(v_conv, v_speaker, to_timestamp(p_chunk_ms / 1000.0));
  v_n_rounds := 0;
  IF v_job.event_id IS NOT NULL THEN
    SELECT s.first_start, s.n INTO v_first, v_n_rounds FROM public._transcribe_event_round_span(v_job.event_id) s;
  END IF;
  IF v_root IS NOT NULL THEN
    NULL;
  ELSIF v_job.kind = 'round' THEN
    SELECT er.* INTO v_round FROM public.event_rounds er WHERE er.id = v_job.round_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'clean post: round is gone' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(
      hashtextextended('p1592:thread:' || v_job.round_id::text || ':' || v_job.table_no::text, 0));
    SELECT t.* INTO v_thread FROM public.chat_round_threads t
     WHERE t.round_id = v_job.round_id AND t.table_no = v_job.table_no;
    IF NOT FOUND THEN
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL, 'Round ' || v_round.round_no, 'message', 'round_thread',
              public._transcribe_root_time(v_job.event_id, v_round.started_at, v_round.round_no))
      RETURNING id INTO v_root_id;
      INSERT INTO public.chat_round_threads (event_id, round_id, table_no, conversation_id, root_message_id)
      VALUES (v_job.event_id, v_job.round_id, v_job.table_no, v_conv, v_root_id)
      ON CONFLICT (round_id, table_no) DO NOTHING
      RETURNING * INTO v_thread;
      IF NOT FOUND THEN
        DELETE FROM public.chat_messages WHERE id = v_root_id;
        SELECT t.* INTO v_thread FROM public.chat_round_threads t
         WHERE t.round_id = v_job.round_id AND t.table_no = v_job.table_no;
      ELSE
        UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
      END IF;
    END IF;
    IF v_thread.conversation_id <> v_conv THEN
      RAISE EXCEPTION 'clean post: thread belongs to another conversation' USING ERRCODE = '22023';
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del
      FROM public.chat_messages m WHERE m.id = v_thread.root_message_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: round thread root is not available' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.chat_round_thread_members (thread_id, profile_id, display_name)
    SELECT v_thread.id, r.profile_id, r.display_name
      FROM public._transcribe_job_roster_locked(v_job.roster, v_job.event_id, v_thread.id, v_speaker) r
    ON CONFLICT (thread_id, profile_id) DO UPDATE SET display_name = EXCLUDED.display_name;
    PERFORM public._transcribe_retitle_thread(v_thread.id);
    IF v_since <= v_root_at THEN
      v_root := v_thread.root_message_id;
    END IF;
  ELSIF v_n_rounds = 0 THEN
    -- P1604 rule 6: a session outside rounds (a chat's room, or an event with no round at all) is ONE thread of its own,
    -- titled by the session's start. The root is made at the first post, i.e. after the session, so every reader who
    -- could read the chat then can read it and the chat shows it as new. Its body is "session|<start ISO>|<part_no>"; the
    -- client shows it as a date and time in the reader's time zone.
    PERFORM pg_advisory_xact_lock(hashtextextended('p1604:session:' || v_job.room_id::text, 0));
    SELECT t.root_message_id INTO v_root_id FROM public.transcribe_session_threads t WHERE t.room_id = v_job.room_id;
    IF v_root_id IS NULL THEN
      SELECT r.* INTO v_room FROM public.transcribe_rooms r WHERE r.id = v_job.room_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'clean post: room is gone' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL,
              'session|' || to_char(v_room.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '|' || v_room.part_no
                || CASE WHEN cardinality(v_job.incomplete_member_ids) > 0 THEN '|i' ELSE '' END,
              'message', 'outside_rounds', clock_timestamp())
      RETURNING id INTO v_root_id;
      INSERT INTO public.transcribe_session_threads (room_id, conversation_id, root_message_id)
      VALUES (v_job.room_id, v_conv, v_root_id);
      UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del FROM public.chat_messages m WHERE m.id = v_root_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: session thread root is not available' USING ERRCODE = '42501';
    END IF;
    IF v_since <= v_root_at THEN
      v_root := v_root_id;
    END IF;
  ELSE
    -- room job (P1596 founder, solo test 2026-11-02): the words land in the thread of the TIME they were said, one thread
    -- per event and place, shared by every room of the event. before: said before round 1 (the "before" job, or a
    -- stretch of a room that ended before round 1); after: said once rounds had begun and not at a table (between rounds,
    -- after the last, or while sitting a round out); conversation: the event has no round at all.
    SELECT s.first_start, s.n INTO v_first, v_n_rounds FROM public._transcribe_event_round_span(v_job.event_id) s;
    v_place := CASE WHEN v_job.place = 'before' THEN 'before'
                    WHEN v_n_rounds = 0 THEN 'conversation'
                    WHEN to_timestamp(p_chunk_ms / 1000.0) < v_first THEN 'before'
                    ELSE 'after' END;
    PERFORM pg_advisory_xact_lock(hashtextextended('p1596:place:' || v_conv::text || ':' || v_place, 0));
    SELECT o.root_message_id INTO v_root_id FROM public.chat_outside_round_threads o
     WHERE o.conversation_id = v_conv AND o.place = v_place;
    IF v_root_id IS NULL THEN
      INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind, created_at)
      VALUES (v_conv, NULL, public._transcribe_place_title(v_place), 'message', 'outside_rounds',
              public._transcribe_root_time(v_job.event_id,
                CASE v_place
                  WHEN 'before' THEN v_first - interval '1 second'
                  WHEN 'after' THEN COALESCE((SELECT greatest(max(er.started_at), max(er.ended_at))
                                                FROM public.event_rounds er WHERE er.event_id = v_job.event_id),
                                             clock_timestamp()) + interval '1 second'
                  ELSE clock_timestamp() END,
                CASE v_place WHEN 'before' THEN 0 WHEN 'after' THEN 100000 ELSE 0 END))
      RETURNING id INTO v_root_id;
      INSERT INTO public.chat_outside_round_threads (conversation_id, root_message_id, place)
      VALUES (v_conv, v_root_id, v_place);
      UPDATE public.chat_conversations c SET last_message_at = clock_timestamp() WHERE c.id = v_conv;
    END IF;
    SELECT m.created_at, m.deleted_at INTO v_root_at, v_root_del FROM public.chat_messages m WHERE m.id = v_root_id;
    IF NOT FOUND OR v_root_del IS NOT NULL THEN
      RAISE EXCEPTION 'clean post: outside-rounds root is not available' USING ERRCODE = '42501';
    END IF;
    IF v_since <= v_root_at THEN
      v_root := v_root_id;
    END IF;
  END IF;

  -- Never the channel's top level: a speaker who cannot read this thread's root gets no post (founder, P1592 D1).
  IF v_root IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM public._transcribe_lock_place(v_conv, v_root);
  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, thread_root_id, is_transcription, created_at)
  VALUES (v_conv, v_speaker, v_line, 'message', v_root, true, clock_timestamp())
  RETURNING id INTO v_msg;
  INSERT INTO public.transcribe_round_clean_posts (job_id, member_id, chunk_ms, chat_message_id)
  VALUES (p_job_id, p_member_id, p_chunk_ms, v_msg);
  RETURN v_msg;
END;
$$;
REVOKE ALL ON FUNCTION public._post_clean_round_item(uuid, uuid, bigint, text) FROM PUBLIC, anon, authenticated;

