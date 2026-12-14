-- P1811: hike rides are arranged in the hike's own chat, on hikes whose host switched it on.
--
-- client-safe: additive. One event setting with a default that changes nothing, one nullable column on the person's own hike
--   answers row, two new functions. No existing function, policy or grant changes: register_for_hike does not touch the new
--   column, and cancelling a registration already deletes the answers row, so a new registration starts with no record.
--
-- Nothing is posted without the person's press: post_ride_offer is the only path that sends a ride post, it sends as the
-- caller through send_chat_message (membership, length and alert rules unchanged), and no registration path calls it.
--
-- new function: _event_takes_ride_posts, post_ride_offer, dismiss_ride_offer (none existed before).

BEGIN;

-- 1. The host's switch. Honoured only while the event is a hike whose form asks how people are coming.
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS rides_in_chat boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.events.rides_in_chat IS
  'P1811: rides are arranged in the event chat. Honoured only for a social-hike event whose hike_registration asks transport (when_transport, all).';

-- 2. What the person did with the offer to post their ride. NULL = not answered yet.
ALTER TABLE public.event_hike_answers
  ADD COLUMN IF NOT EXISTS ride_offer text
  CONSTRAINT event_hike_answers_ride_offer_check CHECK (ride_offer IS NULL OR ride_offer IN ('posted', 'dismissed'));
COMMENT ON COLUMN public.event_hike_answers.ride_offer IS
  'P1811: posted = the person posted their ride in the event chat from the offer; dismissed = Not now; NULL = not answered. Written only by post_ride_offer and dismiss_ride_offer.';

-- 3. The one server rule for "a ride can be posted now": the switch is on, the hike asks transport, and it has neither been
--    cancelled nor started (client twin: ridesInChat in rides/ride-offer.ts, plus the start time where the offer is shown).
CREATE OR REPLACE FUNCTION public._event_takes_ride_posts(p_event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT e.rides_in_chat
       AND e.hike_registration IN ('when_transport', 'all')
       AND e.status IS DISTINCT FROM 'cancelled'
       AND now() < e.datetime
       AND public._event_flow(e.id) = 'social-hike'
      FROM public.events e WHERE e.id = p_event), false);
$$;
REVOKE ALL ON FUNCTION public._event_takes_ride_posts(uuid) FROM PUBLIC, anon, authenticated;

-- 4. Post the ride: the message and its record in one transaction, so neither exists without the other. The row lock makes a
--    second tap (or a second device) wait, find 'posted' and send nothing. Returns the event's conversation, to open it.
CREATE OR REPLACE FUNCTION public.post_ride_offer(p_event uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_answer public.event_hike_answers%ROWTYPE;
  v_chat   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in to post your ride' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_answer FROM public.event_hike_answers a
   WHERE a.event_id = p_event AND a.profile_id = v_uid FOR UPDATE;
  -- Already posted: a repeat tap, a second device or a retry after a lost reply gets the chat back and sends nothing, whatever
  -- changed since (the hike may have started, the host may have turned the switch off).
  IF FOUND AND v_answer.ride_offer = 'posted' THEN
    SELECT c.id INTO v_chat FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = p_event;
    RETURN v_chat;
  END IF;
  -- One refusal for "not registered", "no switch", "started" and "nothing to offer", so nothing about a hidden event can be
  -- probed. COALESCE: someone who registered before the hike asked about transport has a NULL answer, which must refuse.
  IF v_answer.profile_id IS NULL OR NOT public._event_takes_ride_posts(p_event)
     OR NOT COALESCE(v_answer.transport = 'need_ride'
                     OR (v_answer.transport IN ('car', 'motorbike') AND v_answer.free_seats >= 1), false) THEN
    RAISE EXCEPTION 'no ride to post for this event' USING ERRCODE = '22023';
  END IF;
  -- Event chats are made the first time one of their people opens the chat list (_chat_ensure_for_user), so the first poster may
  -- be the one who makes it. Whether the caller may post is still decided by send_chat_message.
  INSERT INTO public.chat_conversations (kind, event_id) VALUES ('event', p_event)
  ON CONFLICT (event_id) WHERE kind = 'event' DO NOTHING;
  SELECT c.id INTO v_chat FROM public.chat_conversations c WHERE c.kind = 'event' AND c.event_id = p_event;
  PERFORM public.send_chat_message(p_conversation => v_chat, p_body => p_body);
  UPDATE public.event_hike_answers a SET ride_offer = 'posted' WHERE a.event_id = p_event AND a.profile_id = v_uid;
  RETURN v_chat;
END;
$$;
REVOKE ALL ON FUNCTION public.post_ride_offer(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_ride_offer(uuid, text) TO authenticated;

-- 5. Not now. Own row only; a ride already posted stays posted.
CREATE OR REPLACE FUNCTION public.dismiss_ride_offer(p_event uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in first' USING ERRCODE = '42501';
  END IF;
  UPDATE public.event_hike_answers a SET ride_offer = 'dismissed'
   WHERE a.event_id = p_event AND a.profile_id = v_uid AND a.ride_offer IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.dismiss_ride_offer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dismiss_ride_offer(uuid) TO authenticated;

COMMIT;
