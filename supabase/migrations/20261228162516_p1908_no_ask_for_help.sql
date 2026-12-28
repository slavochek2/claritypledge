-- P1908: Ask for help is gone (founder, 2026-12-27; its removal here, 2026-12-28). No page has called it since
-- 20261227084600. Dropped: chat_call_breakout_help and chat_breakout_rooms.help_by / help_at, which never held anything
-- outside TEST; on 2026-12-28 no row on TEST had a value in them.
-- The five functions that cleared or published those columns are redefined without them first; nothing else in them changes.
-- Diffed against: pg_get_functiondef on TEST, 2026-12-28, whose bodies come from 20261226162135 (_chat_breakout_end_stay,
--   _chat_breakout_shut, chat_call_breakout_edit), 20261227014230 (_chat_breakout_arrive), 20261227084600 (_chat_breakout_publish).
-- existing function redefined: _chat_breakout_publish, _chat_breakout_end_stay, _chat_breakout_shut, _chat_breakout_arrive, chat_call_breakout_edit
-- Rollback: add both columns back (help_by uuid REFERENCES auth.users(id) ON DELETE SET NULL, help_at timestamptz), then re-run
--   those definitions as CREATE OR REPLACE (some are plain CREATE there) and chat_call_breakout_help with its grants from 20261226162135.
-- client-safe: same signatures and grants; the call's copy loses rooms[].help_by and help_at, which no page reads.

-- help_by refers to auth.users, so dropping it locks that table for a moment: give up instead of holding up sign-ins behind a long reader.
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public._chat_breakout_publish(p_call uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'host', public._chat_call_host_of(p_call), 'choose', s.people_choose,
      'rooms', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'root', r.root_message_id) ORDER BY r.position)
                           FROM public.chat_breakout_rooms r WHERE r.session_id = s.id AND r.deleted_at IS NULL), '[]'::jsonb),
      'people', COALESCE((SELECT jsonb_object_agg(p.user_id, jsonb_build_object('assigned', p.assigned_room,
                                    'current', p.current_room, 'prompt', p.prompt, 'present', p.present, 'seat', p.passes))
                            FROM public.chat_breakout_people p WHERE p.session_id = s.id), '{}'::jsonb))
   WHERE c.id = p_call AND c.ended_at IS NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public._chat_breakout_end_stay(p_call uuid, p_user uuid, p_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.chat_breakout_stays s SET ended_at = GREATEST(s.started_at, p_at)
   WHERE s.call_id = p_call AND s.user_id = p_user AND s.ended_at IS NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public._chat_breakout_shut(p_call uuid, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public._chat_breakout_arrive(p_call uuid, p_uid uuid, p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  s         public.chat_breakout_sessions;
  o         public.chat_breakout_people;
  v_until   timestamptz;
  v_chosen  boolean := p_room IS NOT NULL;  -- the call's own id: its main room, by choice; NULL: a join that named no place
BEGIN
  p_room := NULLIF(p_room, p_call);
  SELECT * INTO s FROM public._chat_breakout_open_session(p_call);
  IF s.id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO o FROM public.chat_breakout_people p WHERE p.session_id = s.id AND p.user_id = p_uid;
  IF o.user_id IS NULL THEN
    INSERT INTO public.chat_breakout_people (session_id, user_id, assigned_room, current_room, moved_at, passes)
    VALUES (s.id, p_uid, p_room, p_room, now(), 1);
  ELSIF o.current_room IS DISTINCT FROM p_room THEN
    UPDATE public.chat_breakout_people p
       SET assigned_room = CASE WHEN v_chosen THEN p_room ELSE p.assigned_room END, current_room = p_room,
           prompt = NOT v_chosen AND p.assigned_room IS NOT NULL, present = true, moved_at = now(), passes = p.passes + 1
     WHERE p.session_id = s.id AND p.user_id = p_uid;
  ELSE
    UPDATE public.chat_breakout_people p SET present = true, moved_at = now(), passes = p.passes + 1 WHERE p.session_id = s.id AND p.user_id = p_uid;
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
    UPDATE public.chat_breakout_sessions x SET host_gone_at = NULL, host_missed_at = NULL WHERE x.id = s.id;
  END IF;
  -- Always: a pass into the same room changes the number too, and an older device learns from it that it was replaced.
  PERFORM public._chat_breakout_publish(p_call);
  SELECT NULLIF(public._chat_breakout_deadline(x), 'infinity') INTO v_until FROM public.chat_breakout_sessions x WHERE x.id = s.id;
  RETURN jsonb_build_object(
    'room', p_room, 'session', s.id, 'seat', COALESCE(o.passes, 0) + 1,
    -- A mute pressed while they were between rooms found no microphone to mute; the browser arrives muted instead.
    'muted', COALESCE(o.muted_at > now() - interval '20 seconds', false),
    'until', v_until);
END;
$function$;

CREATE OR REPLACE FUNCTION public.chat_call_breakout_edit(p_call uuid, p_rooms jsonb, p_people jsonb, p_timer boolean DEFAULT false, p_seconds integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  UPDATE public.chat_breakout_rooms b SET deleted_at = now()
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
$function$;

DROP FUNCTION IF EXISTS public.chat_call_breakout_help(uuid, boolean);
ALTER TABLE public.chat_breakout_rooms DROP COLUMN IF EXISTS help_by, DROP COLUMN IF EXISTS help_at;
