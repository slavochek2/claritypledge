-- P1725: The Listening Game inside our own call (event chat meetings)
-- diffed against:
--   20261125112703_p1711_call_ringing.sql (chat_messages_system_kind_check, chat_calls)
--   20261124054233_p1711_room_calls_round3.sql (_chat_call_people)
--   20261019203000_p1512_clarity_chat.sql (chat_my_access, chat_messages, chat_conversations)
--   20261001120000_p1336_event_preparations.sql (event_preparations, event_room_members)
--   20260204_stories_points_calibration.sql (point_positions)
-- client-safe: purely additive tables, system_kind value 'listening_round', triggers, and
--   SECURITY DEFINER RPCs for authenticated callers. No existing client path is broken.

-- ============================================================================
-- 1. Extend chat_messages.system_kind CHECK with 'listening_round'
-- ============================================================================
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_system_kind_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_system_kind_check
  CHECK (system_kind IS NULL OR system_kind IN ('round_thread', 'outside_rounds', 'call', 'call_unread', 'listening_round'));

-- ============================================================================
-- 2. Tables
-- ============================================================================

-- One row per listening round inside an event call. Published to supabase_realtime.
-- NEVER stores unrevealed ratings.
CREATE TABLE IF NOT EXISTS public.call_listening_rounds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id             uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  conversation_id     uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  event_id            uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  thread_root_id      uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  point_id            uuid REFERENCES public.points(id) ON DELETE SET NULL,
  starter_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  partner_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  speaker_id          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  listener_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  speaker_card        text NOT NULL DEFAULT 'speaker' CHECK (speaker_card IN ('speaker', 'listener')),
  listener_card       text NOT NULL DEFAULT 'listener' CHECK (listener_card IN ('speaker', 'listener')),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined', 'cancelled', 'ended')),
  decline_reason      text,
  paused              boolean NOT NULL DEFAULT false,
  paused_by           uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  paused_at           timestamptz,
  current_check_index integer NOT NULL DEFAULT 0 CHECK (current_check_index >= 0),
  last_ring_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_ring_at        timestamptz,
  ring_seq            integer NOT NULL DEFAULT 0 CHECK (ring_seq >= 0),
  ended_by            uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  end_reason          text CHECK (end_reason IS NULL OR end_reason IN ('ended', 'declined', 'cancelled', 'left', 'call_ended', 'opt_out')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  accepted_at         timestamptz,
  ended_at            timestamptz,
  CHECK (starter_id <> partner_id),
  CHECK (speaker_id <> listener_id),
  CHECK (
    (speaker_id = starter_id AND listener_id = partner_id)
    OR (speaker_id = partner_id AND listener_id = starter_id)
  ),
  CHECK (
    (status IN ('pending', 'active') AND ended_at IS NULL)
    OR (status IN ('declined', 'cancelled', 'ended') AND ended_at IS NOT NULL)
  )
);

-- At most one pending or active listening round at a time in a call.
CREATE UNIQUE INDEX IF NOT EXISTS call_listening_rounds_one_open
  ON public.call_listening_rounds (call_id)
  WHERE status IN ('pending', 'active');

CREATE INDEX IF NOT EXISTS call_listening_rounds_conv_created
  ON public.call_listening_rounds (conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS call_listening_rounds_point
  ON public.call_listening_rounds (point_id, created_at DESC)
  WHERE point_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS call_listening_rounds_thread_root
  ON public.call_listening_rounds (thread_root_id)
  WHERE thread_root_id IS NOT NULL;

-- One row per simultaneous 0-10 check within a listening round. Published to supabase_realtime.
-- Structural invariant: rating columns are ALWAYS NULL until both pair members have answered
-- and revealed_at is set atomically by lg_submit_rating.
CREATE TABLE IF NOT EXISTS public.call_listening_checks (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id               uuid NOT NULL REFERENCES public.call_listening_rounds(id) ON DELETE CASCADE,
  conversation_id        uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  check_index            integer NOT NULL CHECK (check_index >= 1),
  asked_by               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  speaker_id             uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  listener_id            uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  speaker_answered       boolean NOT NULL DEFAULT false,
  listener_answered      boolean NOT NULL DEFAULT false,
  speaker_rating         smallint CHECK (speaker_rating IS NULL OR (speaker_rating >= 0 AND speaker_rating <= 10)),
  listener_rating        smallint CHECK (listener_rating IS NULL OR (listener_rating >= 0 AND listener_rating <= 10)),
  verified_understanding smallint CHECK (verified_understanding IS NULL OR (verified_understanding >= 0 AND verified_understanding <= 10)),
  rating_gap             smallint CHECK (rating_gap IS NULL OR (rating_gap >= 0 AND rating_gap <= 10)),
  revealed_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (round_id, check_index),
  CHECK (speaker_id <> listener_id),
  CHECK (
    (
      revealed_at IS NULL
      AND speaker_rating IS NULL
      AND listener_rating IS NULL
      AND verified_understanding IS NULL
      AND rating_gap IS NULL
    )
    OR (
      revealed_at IS NOT NULL
      AND speaker_answered = true
      AND listener_answered = true
      AND speaker_rating IS NOT NULL
      AND listener_rating IS NOT NULL
      AND verified_understanding = LEAST(speaker_rating, listener_rating)
      AND rating_gap = ABS(speaker_rating - listener_rating)
    )
  )
);

CREATE INDEX IF NOT EXISTS call_listening_checks_round
  ON public.call_listening_checks (round_id, check_index ASC);

CREATE INDEX IF NOT EXISTS call_listening_checks_conv
  ON public.call_listening_checks (conversation_id, created_at DESC);

-- Private sealed ratings before reveal. NEVER added to supabase_realtime.
-- RLS allows each user to read ONLY their own row; neither the host, the partner, nor any watcher
-- can read another person's unrevealed number.
CREATE TABLE IF NOT EXISTS public.call_listening_sealed_ratings (
  check_id     uuid NOT NULL REFERENCES public.call_listening_checks(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating       smallint NOT NULL CHECK (rating >= 0 AND rating <= 10),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (check_id, user_id)
);

-- ============================================================================
-- 3. RLS & Grants (clients read under RLS; all writes via SECURITY DEFINER RPCs)
-- ============================================================================
ALTER TABLE public.call_listening_rounds         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_listening_checks         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_listening_sealed_ratings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.call_listening_rounds         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.call_listening_checks         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.call_listening_sealed_ratings FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.call_listening_rounds         TO authenticated;
GRANT SELECT ON public.call_listening_checks         TO authenticated;
GRANT SELECT ON public.call_listening_sealed_ratings TO authenticated;

DROP POLICY IF EXISTS call_listening_rounds_select ON public.call_listening_rounds;
CREATE POLICY call_listening_rounds_select ON public.call_listening_rounds
  FOR SELECT TO authenticated
  USING (
    conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a)
  );

DROP POLICY IF EXISTS call_listening_checks_select ON public.call_listening_checks;
CREATE POLICY call_listening_checks_select ON public.call_listening_checks
  FOR SELECT TO authenticated
  USING (
    conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a)
  );

DROP POLICY IF EXISTS call_listening_sealed_select_own ON public.call_listening_sealed_ratings;
CREATE POLICY call_listening_sealed_select_own ON public.call_listening_sealed_ratings
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Publish only rounds and checks (never sealed ratings) to supabase_realtime.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_listening_rounds'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_listening_rounds;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'call_listening_checks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.call_listening_checks;
  END IF;
END $$;

-- ============================================================================
-- 4. Internal Helpers
-- ============================================================================

-- Explicit opt-in check for an event. Room member answer takes precedence over prep row.
CREATE OR REPLACE FUNCTION public._lg_is_opted_in(p_event_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT m.opted_in FROM public.event_room_members m
      WHERE m.event_id = p_event_id AND m.profile_id = p_uid
      LIMIT 1),
    (SELECT p.opted_in FROM public.event_preparations p
      WHERE p.event_id = p_event_id AND p.profile_id = p_uid
      LIMIT 1),
    false
  );
$$;
REVOKE ALL ON FUNCTION public._lg_is_opted_in(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Whether p_uid is currently in the running call (active sweep presence or valid pass after last gone_at).
CREATE OR REPLACE FUNCTION public._lg_is_in_call(p_call_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public._chat_call_people(p_call_id) pp WHERE pp.user_id = p_uid
  ) OR EXISTS (
    SELECT 1 FROM public.chat_call_passes p
     WHERE p.call_id = p_call_id
       AND p.user_id = p_uid
       AND p.issued_at > COALESCE(
         (SELECT MAX(s.gone_at) FROM public.chat_call_seen s
           WHERE s.call_id = p_call_id AND s.user_id = p_uid AND s.gone_at IS NOT NULL),
         '-infinity'::timestamptz
       )
  );
$$;
REVOKE ALL ON FUNCTION public._lg_is_in_call(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Whether p_uid has access to this event conversation (host or active RSVP).
CREATE OR REPLACE FUNCTION public._lg_has_event_access(p_conversation_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.chat_conversations c
      JOIN public.events e ON e.id = c.event_id
     WHERE c.id = p_conversation_id
       AND c.kind = 'event'
       AND (
         e.host_id = p_uid
         OR EXISTS (
           SELECT 1 FROM public.event_rsvps r
            WHERE r.event_id = e.id AND r.profile_id = p_uid
         )
       )
  );
$$;
REVOKE ALL ON FUNCTION public._lg_has_event_access(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. RPCs
-- ============================================================================

-- Start a listening round (pending until partner accepts).
CREATE OR REPLACE FUNCTION public.lg_start_round(
  p_conversation_id uuid,
  p_partner_id      uuid,
  p_starter_role    text DEFAULT 'speaker',
  p_point_id        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_conv       record;
  v_call       record;
  v_speaker_id uuid;
  v_listener_id uuid;
  v_round_id   uuid;
  v_root_id    uuid;
  v_round      public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;

  IF p_starter_role NOT IN ('speaker', 'listener') THEN
    RAISE EXCEPTION 'listening_game: invalid role' USING ERRCODE = '22023';
  END IF;

  SELECT c.id, c.kind, c.event_id INTO v_conv
    FROM public.chat_conversations c
   WHERE c.id = p_conversation_id;

  IF v_conv.id IS NULL OR v_conv.kind <> 'event' OR v_conv.event_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
  END IF;

  IF NOT public._lg_has_event_access(p_conversation_id, v_uid)
     OR NOT public._lg_has_event_access(p_conversation_id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
  END IF;

  SELECT cc.id, cc.ended_at INTO v_call
    FROM public.chat_calls cc
   WHERE cc.conversation_id = p_conversation_id
     AND cc.ended_at IS NULL;

  IF v_call.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '55000';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;

  IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid)
     OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  IF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.point_positions pp
       WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Serialize round creation per call.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1725:round:' || v_call.id::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  IF p_starter_role = 'speaker' THEN
    v_speaker_id := v_uid;
    v_listener_id := p_partner_id;
  ELSE
    v_speaker_id := p_partner_id;
    v_listener_id := v_uid;
  END IF;

  v_round_id := gen_random_uuid();

  INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, system_kind)
  VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_speaker_id,
      'listener_id', v_listener_id,
      'point_id', p_point_id
    )::text,
    'message',
    'listening_round'
  )
  RETURNING id INTO v_root_id;

  UPDATE public.chat_conversations
     SET last_message_at = clock_timestamp()
   WHERE id = p_conversation_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status
  )
  VALUES (
    v_round_id, v_call.id, p_conversation_id, v_conv.event_id, v_root_id, p_point_id,
    v_uid, p_partner_id, v_speaker_id, v_listener_id,
    'speaker', 'listener', 'pending'
  )
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, text, uuid) TO authenticated;

-- Accept a pending listening round request (partner only). Opens check #1 simultaneously for both.
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
  v_check public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can accept' USING ERRCODE = '42501';
  END IF;

  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '55000';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.chat_calls cc
     WHERE cc.id = v_round.call_id AND cc.ended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '55000';
  END IF;

  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to accept' USING ERRCODE = '42501';
  END IF;

  IF NOT public._lg_is_opted_in(v_round.event_id, v_round.starter_id)
     OR NOT public._lg_is_opted_in(v_round.event_id, v_round.partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'active',
         accepted_at = now(),
         current_check_index = 1
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id
  )
  VALUES (
    v_round.id, v_round.conversation_id, 1, v_uid, v_round.speaker_id, v_round.listener_id
  )
  RETURNING * INTO v_check;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_accept_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_accept_round(uuid) TO authenticated;

-- Decline a pending round with a required reason (partner only). Leaves no open round.
CREATE OR REPLACE FUNCTION public.lg_decline_round(p_round_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_round  public.call_listening_rounds;
  v_reason text := left(btrim(COALESCE(p_reason, '')), 500);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'listening_game: decline reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can decline' USING ERRCODE = '42501';
  END IF;

  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '55000';
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'declined',
         decline_reason = v_reason,
         ended_by = v_uid,
         end_reason = 'declined',
         ended_at = now()
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  IF v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_decline_round(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_decline_round(uuid, text) TO authenticated;

-- Cancel a pending round (starter or event host).
CREATE OR REPLACE FUNCTION public.lg_cancel_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_round   public.call_listening_rounds;
  v_host_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;

  IF v_round.starter_id <> v_uid AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only the starter or host can cancel' USING ERRCODE = '42501';
  END IF;

  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '55000';
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'cancelled',
         ended_by = v_uid,
         end_reason = 'cancelled',
         ended_at = now()
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  IF v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_cancel_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_cancel_round(uuid) TO authenticated;

-- Flip ONLY the caller's own card (strictly wearer-only; host and watchers refused).
CREATE OR REPLACE FUNCTION public.lg_flip_card(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '55000';
  END IF;

  IF v_uid = v_round.speaker_id THEN
    UPDATE public.call_listening_rounds
       SET speaker_card = CASE WHEN speaker_card = 'speaker' THEN 'listener' ELSE 'speaker' END
     WHERE id = v_round.id
     RETURNING * INTO v_round;
  ELSIF v_uid = v_round.listener_id THEN
    UPDATE public.call_listening_rounds
       SET listener_card = CASE WHEN listener_card = 'speaker' THEN 'listener' ELSE 'speaker' END
     WHERE id = v_round.id
     RETURNING * INTO v_round;
  ELSE
    RAISE EXCEPTION 'listening_game: only the wearer can flip their own card' USING ERRCODE = '42501';
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_flip_card(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_flip_card(uuid) TO authenticated;

-- Pause or resume the game (anyone actively in the call; never touches transcription).
CREATE OR REPLACE FUNCTION public.lg_set_paused(p_round_id uuid, p_paused boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_paused IS NULL THEN
    RAISE EXCEPTION 'listening_game: paused flag required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '55000';
  END IF;

  IF NOT public._lg_has_event_access(v_round.conversation_id, v_uid)
     OR NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: only people in the call can pause or resume' USING ERRCODE = '42501';
  END IF;

  UPDATE public.call_listening_rounds
     SET paused = p_paused,
         paused_by = CASE WHEN p_paused THEN v_uid ELSE NULL END,
         paused_at = CASE WHEN p_paused THEN now() ELSE NULL END
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_set_paused(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_set_paused(uuid, boolean) TO authenticated;

-- Ring the bell (anyone in the call, opted-in or not; 1s cooldown to block audio spam).
CREATE OR REPLACE FUNCTION public.lg_ring_bell(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_round public.call_listening_rounds;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '55000';
  END IF;

  IF NOT public._lg_has_event_access(v_round.conversation_id, v_uid)
     OR NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: only people in the call can ring' USING ERRCODE = '42501';
  END IF;

  IF v_round.last_ring_at IS NOT NULL AND now() - v_round.last_ring_at < interval '1 second' THEN
    RAISE EXCEPTION 'listening_game: ring cooldown' USING ERRCODE = 'LG001';
  END IF;

  UPDATE public.call_listening_rounds
     SET last_ring_by = v_uid,
         last_ring_at = now(),
         ring_seq = ring_seq + 1
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_ring_bell(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_ring_bell(uuid) TO authenticated;

-- Submit a sealed 0-10 rating. Atomically reveals both ratings ONLY once both pair members answer.
CREATE OR REPLACE FUNCTION public.lg_submit_rating(
  p_round_id    uuid,
  p_check_index integer,
  p_rating      integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_round    public.call_listening_rounds;
  v_check    public.call_listening_checks;
  v_sp_val   smallint;
  v_li_val   smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = p_round_id AND c.check_index = p_check_index
   FOR UPDATE;

  IF v_check.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_uid <> v_check.speaker_id AND v_uid <> v_check.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can submit ratings' USING ERRCODE = '42501';
  END IF;

  IF v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: check already revealed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.call_listening_sealed_ratings (check_id, user_id, rating)
  VALUES (v_check.id, v_uid, p_rating::smallint)
  ON CONFLICT (check_id, user_id) DO NOTHING;

  SELECT rating INTO v_sp_val
    FROM public.call_listening_sealed_ratings
   WHERE check_id = v_check.id AND user_id = v_check.speaker_id;

  SELECT rating INTO v_li_val
    FROM public.call_listening_sealed_ratings
   WHERE check_id = v_check.id AND user_id = v_check.listener_id;

  IF v_sp_val IS NOT NULL AND v_li_val IS NOT NULL THEN
    UPDATE public.call_listening_checks
       SET speaker_answered = true,
           listener_answered = true,
           speaker_rating = v_sp_val,
           listener_rating = v_li_val,
           verified_understanding = LEAST(v_sp_val, v_li_val),
           rating_gap = ABS(v_sp_val - v_li_val),
           revealed_at = now()
     WHERE id = v_check.id
     RETURNING * INTO v_check;
  ELSE
    UPDATE public.call_listening_checks
       SET speaker_answered = (v_sp_val IS NOT NULL),
           listener_answered = (v_li_val IS NOT NULL)
     WHERE id = v_check.id
     RETURNING * INTO v_check;
  END IF;

  RETURN to_jsonb(v_check);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

-- Ask again after an explain-back (pair only; requires previous check to be revealed).
CREATE OR REPLACE FUNCTION public.lg_ask_again(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_round      public.call_listening_rounds;
  v_prev_check public.call_listening_checks;
  v_next_index integer;
  v_sp_id      uuid;
  v_li_id      uuid;
  v_check      public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '55000';
  END IF;

  IF v_uid <> v_round.speaker_id AND v_uid <> v_round.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can ask again' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prev_check
    FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id
   ORDER BY c.check_index DESC
   LIMIT 1;

  IF v_prev_check.id IS NOT NULL AND v_prev_check.revealed_at IS NULL THEN
    RAISE EXCEPTION 'listening_game: current check is not yet revealed' USING ERRCODE = '55000';
  END IF;

  -- Follow swapped cards if cleanly swapped; otherwise keep round's speaker/listener roles.
  IF v_round.speaker_card = 'listener' AND v_round.listener_card = 'speaker' THEN
    v_sp_id := v_round.listener_id;
    v_li_id := v_round.speaker_id;
  ELSE
    v_sp_id := v_round.speaker_id;
    v_li_id := v_round.listener_id;
  END IF;

  v_next_index := COALESCE(v_prev_check.check_index, 0) + 1;

  UPDATE public.call_listening_rounds
     SET current_check_index = v_next_index
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id
  )
  VALUES (
    v_round.id, v_round.conversation_id, v_next_index, v_uid, v_sp_id, v_li_id
  )
  RETURNING * INTO v_check;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_ask_again(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_ask_again(uuid) TO authenticated;

-- End an active or pending round (either pair member or the event host; no confirmation, no veto).
CREATE OR REPLACE FUNCTION public.lg_end_round(p_round_id uuid, p_reason text DEFAULT 'ended')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid        uuid := auth.uid();
  v_round      public.call_listening_rounds;
  v_host_id    uuid;
  v_was_pending boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_reason NOT IN ('ended', 'left') THEN
    RAISE EXCEPTION 'listening_game: invalid end reason' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round.id IS NULL THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_round.status NOT IN ('pending', 'active') THEN
    RETURN to_jsonb(v_round);
  END IF;

  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;

  IF v_uid <> v_round.speaker_id
     AND v_uid <> v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only a pair member or the host can end a round' USING ERRCODE = '42501';
  END IF;

  v_was_pending := (v_round.status = 'pending');

  UPDATE public.call_listening_rounds
     SET status = 'ended',
         paused = false,
         paused_by = NULL,
         paused_at = NULL,
         ended_by = v_uid,
         end_reason = p_reason,
         ended_at = now()
   WHERE id = v_round.id
   RETURNING * INTO v_round;

  IF v_was_pending AND v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_end_round(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_end_round(uuid, text) TO authenticated;

-- ============================================================================
-- 6. Lifecycle Triggers (call ended, or pair member revokes opt-in)
-- ============================================================================

CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.call_listening_rounds
     SET status = 'ended',
         paused = false,
         paused_by = NULL,
         paused_at = NULL,
         end_reason = 'call_ended',
         ended_at = NEW.ended_at
   WHERE call_id = NEW.id
     AND status IN ('pending', 'active');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_end() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_end_rounds_on_call_end ON public.chat_calls;
CREATE TRIGGER trg_p1725_end_rounds_on_call_end
  AFTER UPDATE OF ended_at ON public.chat_calls
  FOR EACH ROW
  WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION public._trg_lg_end_on_call_end();

CREATE OR REPLACE FUNCTION public._trg_lg_end_on_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.profile_id IS NULL THEN
    RETURN NEW;
  END IF;
  UPDATE public.call_listening_rounds
     SET status = 'ended',
         paused = false,
         paused_by = NULL,
         paused_at = NULL,
         ended_by = NEW.profile_id,
         end_reason = 'opt_out',
         ended_at = now()
   WHERE event_id = NEW.event_id
     AND status IN ('pending', 'active')
     AND NEW.profile_id IN (starter_id, partner_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_opt_out() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_end_rounds_on_opt_out ON public.event_room_members;
CREATE TRIGGER trg_p1725_end_rounds_on_opt_out
  AFTER UPDATE OF opted_in ON public.event_room_members
  FOR EACH ROW
  WHEN (OLD.opted_in IS TRUE AND NEW.opted_in IS NOT TRUE)
  EXECUTE FUNCTION public._trg_lg_end_on_opt_out();
