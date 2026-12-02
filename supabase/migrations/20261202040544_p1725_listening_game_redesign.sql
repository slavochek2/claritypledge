-- client-safe: P1725 UAT redesign — 2-state cards (retires pause/flip/ask-again), Speaker-only start with sealed Check 1 rating, pair-only call_listening_declines table, post-reveal live sliders (0..10) + verified_10_at, universal advisory+NOWAIT lock ordering, universal sealed-row purge, topic authorization for points & stories, and opt-out trigger on INSERT/UPDATE.
-- diffed against: 20261201181407_p1725_listening_game.sql, 20261201194028_p1725_listening_game_hardening.sql, 20261201195226_p1725_listening_game_bell_and_payload.sql, 20261201200936_p1725_listening_game_guard_sync.sql, 20261201202652_p1725_listening_game_round2.sql, 20261201204158_p1725_listening_game_round3.sql

-- ============================================================================
-- 1. Pair-only decline reasons table (excluded from supabase_realtime)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.call_listening_declines (
  round_id    uuid PRIMARY KEY REFERENCES public.call_listening_rounds(id) ON DELETE CASCADE,
  speaker_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  listener_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason      text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.call_listening_declines ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.call_listening_declines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.call_listening_declines TO authenticated;

DROP POLICY IF EXISTS call_listening_declines_select_pair ON public.call_listening_declines;
CREATE POLICY call_listening_declines_select_pair ON public.call_listening_declines
  FOR SELECT TO authenticated
  USING (
    speaker_id = (SELECT auth.uid())
    OR listener_id = (SELECT auth.uid())
  );

-- ============================================================================
-- 2. Upgrade existing TEST DB data & schema cleanly (forward-only)
-- ============================================================================
-- Backfill any historical decline reasons into pair-only storage before dropping column.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'call_listening_rounds'
       AND column_name = 'decline_reason'
  ) THEN
    INSERT INTO public.call_listening_declines (round_id, speaker_id, listener_id, reason, created_at)
    SELECT r.id, r.speaker_id, r.listener_id, LEFT(btrim(r.decline_reason), 200), COALESCE(r.ended_at, r.created_at)
      FROM public.call_listening_rounds r
     WHERE r.decline_reason IS NOT NULL
       AND char_length(btrim(r.decline_reason)) > 0
    ON CONFLICT (round_id) DO NOTHING;

    ALTER TABLE public.call_listening_rounds DROP COLUMN decline_reason;
  END IF;
END $$;

-- Close any legacy open rounds on TEST DB and purge any orphaned sealed rows.
UPDATE public.call_listening_rounds
   SET status = 'ended',
       end_reason = COALESCE(end_reason, 'call_ended'),
       ended_at = COALESCE(ended_at, now())
 WHERE status IN ('pending', 'active');

DELETE FROM public.call_listening_sealed_ratings;

-- Revoke direct client SELECT on sealed ratings (strictly RPC-only).
DROP POLICY IF EXISTS call_listening_sealed_select_own ON public.call_listening_sealed_ratings;
REVOKE ALL ON TABLE public.call_listening_sealed_ratings FROM PUBLIC, anon, authenticated;

-- Add story_id, live slider columns, verified_10_at, and mutual-exclusivity check.
ALTER TABLE public.call_listening_rounds
  ADD COLUMN IF NOT EXISTS story_id uuid REFERENCES public.stories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS speaker_slider smallint CHECK (speaker_slider BETWEEN 0 AND 10),
  ADD COLUMN IF NOT EXISTS listener_slider smallint CHECK (listener_slider BETWEEN 0 AND 10),
  ADD COLUMN IF NOT EXISTS verified_10_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'chk_lg_round_single_topic'
       AND conrelid = 'public.call_listening_rounds'::regclass
  ) THEN
    ALTER TABLE public.call_listening_rounds
      ADD CONSTRAINT chk_lg_round_single_topic CHECK (num_nonnulls(point_id, story_id) <= 1);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lg_rounds_one_open_per_call
  ON public.call_listening_rounds (call_id)
  WHERE call_id IS NOT NULL AND status IN ('pending', 'active');

-- ============================================================================
-- 3. Drop legacy RPC overloads and retired RPCs cleanly (zero overload traps)
-- ============================================================================
DROP FUNCTION IF EXISTS public.lg_start_round(uuid, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.lg_end_round(uuid, text);
DROP FUNCTION IF EXISTS public.lg_set_paused(uuid, boolean);
DROP FUNCTION IF EXISTS public.lg_flip_card(uuid);
DROP FUNCTION IF EXISTS public.lg_ask_again(uuid);

-- ============================================================================
-- 4. Canonical SECURITY DEFINER RPCs
--    Shared lock order: pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || conv))
--    -> chat_calls FOR SHARE NOWAIT (lock_not_available -> call ending)
--    -> call_listening_rounds FOR UPDATE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.lg_start_round(
  p_conversation_id uuid,
  p_partner_id      uuid,
  p_speaker_rating  smallint,
  p_point_id        uuid DEFAULT NULL,
  p_story_id        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv    public.chat_conversations;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
  v_root_id uuid;
  v_round_id uuid := gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;
  IF p_speaker_rating IS NULL OR p_speaker_rating < 0 OR p_speaker_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  IF p_point_id IS NOT NULL AND p_story_id IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind <> 'event' OR v_conv.event_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '22023';
  END IF;
  IF public._chat_access_since(p_conversation_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
  END IF;

  -- Serialize all round transitions for this conversation.
  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  BEGIN
    SELECT * INTO v_call
      FROM public.chat_calls c
     WHERE c.conversation_id = p_conversation_id
       AND c.ended_at IS NULL
     ORDER BY c.started_at DESC
     LIMIT 1
       FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  -- Topic authorization (identical predicate to client picker):
  IF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.points pt WHERE pt.id = p_point_id) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in this event chat' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.point_positions pp
       WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in this event chat' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_story_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.stories st
       WHERE st.id = p_story_id
         AND (
           st.visibility = 'public'
           OR EXISTS (
             SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = p_conversation_id
                AND m.attachment_kind = 'story'
                AND m.attachment_id = p_story_id
                AND m.deleted_at IS NULL
           )
         )
    ) THEN
      RAISE EXCEPTION 'listening_game: story is not available in this event chat' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id
       AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, author_id, body, kind, system_kind, created_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'v', 1,
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_uid,
      'listener_id', p_partner_id,
      'point_id', p_point_id,
      'story_id', p_story_id
    )::text,
    'message',
    'listening_round',
    clock_timestamp()
  )
  RETURNING id INTO v_root_id;

  UPDATE public.chat_conversations
     SET last_message_at = clock_timestamp()
   WHERE id = p_conversation_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id, story_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status, current_check_index
  ) VALUES (
    v_round_id, v_call.id, p_conversation_id, v_conv.event_id, v_root_id, p_point_id, p_story_id,
    v_uid, p_partner_id, v_uid, p_partner_id,
    'speaker', 'listener', 'pending', 1
  )
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id,
    speaker_answered, listener_answered
  ) VALUES (
    v_round.id, v_round.conversation_id, 1, v_uid, v_uid, p_partner_id,
    true, false
  )
  RETURNING * INTO v_check;

  INSERT INTO public.call_listening_sealed_ratings (
    check_id, round_id, user_id, role, rating
  ) VALUES (
    v_check.id, v_round.id, v_uid, 'speaker', p_speaker_rating
  );

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  BEGIN
    SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can accept' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to accept' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: starter has left the call' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_opted_in(v_round.event_id, v_uid) OR NOT public._lg_is_opted_in(v_round.event_id, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'active',
         accepted_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_accept_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_accept_round(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_decline_round(p_round_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_round   public.call_listening_rounds;
  v_reason  text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  v_reason := btrim(COALESCE(p_reason, ''));
  IF char_length(v_reason) = 0 OR char_length(v_reason) > 200 THEN
    RAISE EXCEPTION 'listening_game: decline reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id INTO v_conv_id FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can decline' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.call_listening_declines (round_id, speaker_id, listener_id, reason)
  VALUES (v_round.id, v_round.speaker_id, v_round.listener_id, v_reason)
  ON CONFLICT (round_id) DO UPDATE SET reason = EXCLUDED.reason;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = 'declined',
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

CREATE OR REPLACE FUNCTION public.lg_cancel_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_host_id uuid;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id INTO v_conv_id FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;
  IF v_uid <> v_round.starter_id AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only the starter or host can cancel' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  IF v_round.status NOT IN ('pending', 'active') OR (v_round.status = 'active' AND v_check.revealed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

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
  v_uid        uuid := auth.uid();
  v_conv_id    uuid;
  v_call_id    uuid;
  v_call       public.chat_calls;
  v_round      public.call_listening_rounds;
  v_check      public.call_listening_checks;
  v_sp_rating  smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to submit a rating' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = p_round_id AND c.check_index = p_check_index
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: check already revealed' USING ERRCODE = '22023';
  END IF;

  IF v_uid <> v_check.speaker_id AND v_uid <> v_check.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can submit ratings' USING ERRCODE = '42501';
  END IF;
  IF v_uid = v_check.speaker_id THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;
  IF v_check.listener_answered THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;

  SELECT s.rating INTO v_sp_rating
    FROM public.call_listening_sealed_ratings s
   WHERE s.check_id = v_check.id AND s.role = 'speaker';
  IF v_sp_rating IS NULL THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.call_listening_checks
     SET listener_answered = true,
         speaker_rating = v_sp_rating,
         listener_rating = p_rating::smallint,
         verified_understanding = LEAST(v_sp_rating, p_rating::smallint),
         rating_gap = ABS(v_sp_rating - p_rating::smallint),
         revealed_at = now()
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_sp_rating,
         listener_slider = p_rating::smallint,
         verified_10_at = CASE WHEN v_sp_rating = 10 AND p_rating = 10 THEN now() ELSE NULL END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_submit_rating(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_submit_rating(uuid, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_update_slider(
  p_round_id uuid,
  p_value    smallint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_conv_id  uuid;
  v_call_id  uuid;
  v_call     public.chat_calls;
  v_round    public.call_listening_rounds;
  v_check    public.call_listening_checks;
  v_new_sp   smallint;
  v_new_li   smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF v_uid <> v_round.speaker_id AND v_uid <> v_round.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can update sliders' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to update slider' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;
  IF NOT FOUND OR v_check.revealed_at IS NULL THEN
    RAISE EXCEPTION 'listening_game: check 1 is not yet revealed' USING ERRCODE = '22023';
  END IF;

  v_new_sp := CASE WHEN v_uid = v_round.speaker_id THEN p_value ELSE v_round.speaker_slider END;
  v_new_li := CASE WHEN v_uid = v_round.listener_id THEN p_value ELSE v_round.listener_slider END;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_new_sp,
         listener_slider = v_new_li,
         verified_10_at = CASE
           WHEN v_new_sp = 10 AND v_new_li = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_update_slider(uuid, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_update_slider(uuid, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_end_round(
  p_round_id     uuid,
  p_reason       text DEFAULT 'ended',
  p_final_slider smallint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_conv_id     uuid;
  v_round       public.call_listening_rounds;
  v_check       public.call_listening_checks;
  v_host_id     uuid;
  v_was_pending boolean;
  v_new_sp      smallint;
  v_new_li      smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_reason NOT IN ('ended', 'left') THEN
    RAISE EXCEPTION 'listening_game: invalid end reason' USING ERRCODE = '22023';
  END IF;
  IF p_final_slider IS NOT NULL AND (p_final_slider < 0 OR p_final_slider > 10) THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id INTO v_conv_id FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  -- Authorize caller BEFORE returning any row data (even for already-terminal rounds).
  SELECT e.host_id INTO v_host_id FROM public.events e WHERE e.id = v_round.event_id;
  IF v_uid <> v_round.speaker_id
     AND v_uid <> v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'listening_game: only a pair member or the host can end a round' USING ERRCODE = '42501';
  END IF;

  IF v_round.status NOT IN ('pending', 'active') THEN
    RETURN to_jsonb(v_round);
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  -- Non-host Listener cannot end while Check 1 is unrevealed (except on call departure 'left').
  IF p_reason = 'ended'
     AND v_uid = v_round.listener_id
     AND v_host_id IS DISTINCT FROM v_uid
     AND (v_check.id IS NULL OR v_check.revealed_at IS NULL) THEN
    RAISE EXCEPTION 'listening_game: submit your 0 to 10 rating before ending' USING ERRCODE = '42501';
  END IF;

  v_was_pending := (v_round.status = 'pending');
  v_new_sp := v_round.speaker_slider;
  v_new_li := v_round.listener_slider;

  IF p_final_slider IS NOT NULL AND v_check.id IS NOT NULL AND v_check.revealed_at IS NOT NULL THEN
    IF v_uid = v_round.speaker_id THEN
      v_new_sp := p_final_slider;
    ELSIF v_uid = v_round.listener_id THEN
      v_new_li := p_final_slider;
    END IF;
  END IF;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET status = 'ended',
         speaker_slider = v_new_sp,
         listener_slider = v_new_li,
         verified_10_at = CASE
           WHEN v_new_sp = 10 AND v_new_li = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE v_round.verified_10_at
         END,
         ended_by = v_uid,
         end_reason = p_reason,
         ended_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  IF (v_was_pending OR v_check.revealed_at IS NULL) AND v_round.thread_root_id IS NOT NULL THEN
    UPDATE public.chat_messages
       SET deleted_at = now(), body = NULL
     WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
  END IF;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_end_round(uuid, text, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_end_round(uuid, text, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.lg_ring_bell(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_conv_id uuid;
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_now     timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id INTO v_conv_id, v_call_id
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NOT NULL THEN
    BEGIN
      SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
    END;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: only people in the call can ring' USING ERRCODE = '42501';
  END IF;

  v_now := clock_timestamp();
  IF v_round.last_ring_at IS NOT NULL AND v_now - v_round.last_ring_at < interval '1 second' THEN
    RAISE EXCEPTION 'listening_game: ring cooldown' USING ERRCODE = '22023';
  END IF;

  UPDATE public.call_listening_rounds
     SET last_ring_by = v_uid,
         last_ring_at = v_now,
         ring_seq = ring_seq + 1
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;
REVOKE ALL ON FUNCTION public.lg_ring_bell(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_ring_bell(uuid) TO authenticated;

-- ============================================================================
-- 5. Lifecycle Triggers (all purge sealed rows, no paused writes, opt-out on INSERT/UPDATE)
-- ============================================================================

CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.call_id = NEW.id
       AND r.status IN ('pending', 'active')
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    UPDATE public.call_listening_rounds
       SET status = 'ended',
           end_reason = 'call_ended',
           ended_at = NEW.ended_at
     WHERE id = v_round.id;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_end() FROM PUBLIC, anon, authenticated;

-- 35-day sweep safety: close any open rounds and purge sealed rows before call_id -> NULL.
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_call_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
BEGIN
  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.call_id = OLD.id
       AND r.status IN ('pending', 'active')
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    UPDATE public.call_listening_rounds
       SET status = 'ended',
           end_reason = 'call_ended',
           ended_at = now()
     WHERE id = v_round.id;
  END LOOP;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_call_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_end_rounds_on_call_delete ON public.chat_calls;
CREATE TRIGGER trg_p1725_end_rounds_on_call_delete
  BEFORE DELETE ON public.chat_calls
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_lg_end_on_call_delete();

-- Opt-out trigger: fires on INSERT with opted_in = false OR UPDATE to non-true.
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_opt_out()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_round public.call_listening_rounds;
  v_conv_id uuid;
BEGIN
  IF NEW.profile_id IS NULL OR NEW.opted_in IS TRUE THEN
    RETURN NEW;
  END IF;
  -- Only fire if this row explicitly opted out (false) OR dropped from true to null/false.
  IF TG_OP = 'INSERT' AND NEW.opted_in IS DISTINCT FROM FALSE THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.opted_in IS NOT TRUE AND NEW.opted_in IS DISTINCT FROM FALSE THEN
    RETURN NEW;
  END IF;

  SELECT c.id INTO v_conv_id
    FROM public.chat_conversations c
   WHERE c.kind = 'event' AND c.event_id = NEW.event_id
   LIMIT 1;
  IF v_conv_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));
  END IF;

  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.event_id = NEW.event_id
       AND r.status IN ('pending', 'active')
       AND NEW.profile_id IN (r.starter_id, r.partner_id)
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    UPDATE public.call_listening_rounds
       SET status = 'ended',
           ended_by = NEW.profile_id,
           end_reason = 'opt_out',
           ended_at = now()
     WHERE id = v_round.id;

    IF v_round.status = 'pending' AND v_round.thread_root_id IS NOT NULL THEN
      UPDATE public.chat_messages
         SET deleted_at = now(), body = NULL
       WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_opt_out() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1725_end_rounds_on_opt_out ON public.event_room_members;
CREATE TRIGGER trg_p1725_end_rounds_on_opt_out
  AFTER INSERT OR UPDATE OF opted_in ON public.event_room_members
  FOR EACH ROW
  EXECUTE FUNCTION public._trg_lg_end_on_opt_out();

-- Confirmed call departure trigger: always purges sealed rows and skips paused writes.
CREATE OR REPLACE FUNCTION public._lg_on_call_member_leave()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv_id uuid;
  v_round   public.call_listening_rounds;
BEGIN
  IF OLD.gone_at IS NULL AND NEW.gone_at IS NOT NULL THEN
    SELECT c.conversation_id INTO v_conv_id FROM public.chat_calls c WHERE c.id = NEW.call_id;
    IF v_conv_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.chat_call_seen s
       WHERE s.call_id = NEW.call_id
         AND s.user_id = NEW.user_id
         AND s.gone_at IS NULL
    ) THEN
      FOR v_round IN
        SELECT * FROM public.call_listening_rounds r
         WHERE r.call_id = NEW.call_id
           AND r.status IN ('pending', 'active')
           AND (r.starter_id = NEW.user_id OR r.partner_id = NEW.user_id)
           FOR UPDATE
      LOOP
        DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

        IF v_round.status = 'pending' THEN
          UPDATE public.call_listening_rounds
             SET status = 'cancelled',
                 ended_by = NEW.user_id,
                 end_reason = 'left',
                 ended_at = now()
           WHERE id = v_round.id;

          IF v_round.thread_root_id IS NOT NULL THEN
            UPDATE public.chat_messages
               SET deleted_at = now(), body = NULL
             WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
          END IF;
        ELSE
          UPDATE public.call_listening_rounds
             SET status = 'ended',
                 ended_by = NEW.user_id,
                 end_reason = 'left',
                 ended_at = now()
           WHERE id = v_round.id;
        END IF;
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._lg_on_call_member_leave() FROM PUBLIC, anon, authenticated;
