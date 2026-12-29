-- Migration: P1965 — a person alone in a meeting has 2 minutes to answer "Are you still there?", not 60 seconds
-- Spec: features/p1965_still_there_question_reaches_you_outside_the_call_tab.md
-- diffed against: 20261226162135_p1908_breakout_actions.sql (the newest chat_call_sweep_call): its body, with the two
--   21-minute intervals of the alone rule now 22 minutes, and their comment. Nothing else differs.
-- client-safe: the server waits a minute longer. A page from before this change still leaves by itself at 21 minutes.
-- Order: before the website change. The other way round the server would end the meeting while the page still offers a minute.
-- Rollback: a second migration with that file's body (after the website change is taken back).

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
  -- 20 minutes whether they are still there and has 2 minutes to press Stay (chat_call_still_here sets alone_ack_at).
  -- The meeting ends once both the time alone and the last Stay are 22 minutes old, so a closed laptop is ended too (P1965).
  ELSIF v_alone IS NOT NULL
        AND v_alone <= now() - (CASE WHEN v_long_alone THEN interval '22 minutes' ELSE interval '5 minutes' END)
        AND (NOT v_long_alone OR v_ack IS NULL OR v_ack <= now() - interval '22 minutes')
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
