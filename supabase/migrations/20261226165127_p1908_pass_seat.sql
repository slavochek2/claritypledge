-- P1908: which pass a person's place comes from. Each pass while rooms are open is numbered per person (`passes`); the answer
-- carries its number (`seat`) and the browsers' copy the latest one. A browser whose place no longer matches the copy can
-- then tell its own later pass, a move by the host (same number) and another device of the same person that took over (a
-- higher one): without it the older device would follow into the main call and throw the newer one out.
-- diffed against: 20261226162135_p1908_breakout_actions.sql (_chat_breakout_publish: `seat`; _chat_breakout_arrive: `passes`,
-- `session` and `seat`, and every pass is published, not only one that changes the place)
-- client-safe: a new column with a default, and two more fields in answers no deployed client reads.
-- Rollback: re-create both functions from 20261226162135, then drop the column.
ALTER TABLE public.chat_breakout_people ADD COLUMN passes integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.chat_breakout_people.passes IS 'P1908: how many passes this person was granted while these rooms were open.';

-- from 20261226162135
CREATE OR REPLACE FUNCTION public._chat_breakout_publish(p_call uuid)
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
                                    'current', p.current_room, 'prompt', p.prompt, 'present', p.present, 'seat', p.passes))
                            FROM public.chat_breakout_people p WHERE p.session_id = s.id), '{}'::jsonb))
   WHERE c.id = p_call AND c.ended_at IS NULL;
END;
$$;

-- from 20261226162135
CREATE OR REPLACE FUNCTION public._chat_breakout_arrive(p_call uuid, p_uid uuid, p_room uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s         public.chat_breakout_sessions;
  o         public.chat_breakout_people;
  v_until   timestamptz;
BEGIN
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
       SET assigned_room = p_room, current_room = p_room, prompt = false, present = true, moved_at = now(), passes = p.passes + 1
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
    UPDATE public.chat_breakout_rooms r SET help_by = NULL, help_at = NULL WHERE r.id = p_room AND r.help_at IS NOT NULL;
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
$$;
