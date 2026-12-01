-- client-safe: P1725 review round 2 hardening — adds monotonic state_version column + BEFORE UPDATE trigger on call_listening_rounds (prevents late HTTP flip/pause rollbacks), compares gone_at >= issued_at in _lg_is_in_call (fixes returning caller rejoin), aligns lg_accept_round lock order (chat_calls FOR SHARE -> call_listening_rounds FOR UPDATE) to prevent teardown deadlocks, and acquires conversation advisory lock in _lg_on_call_member_leave to serialize departure vs lg_start_round.
-- diffed against: 20261201194028_p1725_listening_game_hardening.sql, 20261201200936_p1725_listening_game_guard_sync.sql

-- ============================================================================
-- 1. Monotonic state_version on call_listening_rounds (Codex R2 #2)
-- ============================================================================
ALTER TABLE public.call_listening_rounds
  ADD COLUMN IF NOT EXISTS state_version integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public._lg_bump_round_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.state_version := OLD.state_version + 1;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_p1725_bump_round_version ON public.call_listening_rounds;
CREATE TRIGGER trg_p1725_bump_round_version
  BEFORE UPDATE ON public.call_listening_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public._lg_bump_round_version();

-- ============================================================================
-- 2. Rejoin-safe _lg_is_in_call: compare gone_at >= p.issued_at (Gemini R2 #4)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._lg_is_in_call(p_call_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_call_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.chat_calls c
       WHERE c.id = p_call_id AND c.ended_at IS NULL
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.chat_call_seen s
         WHERE s.call_id = p_call_id
           AND s.user_id = p_uid
           AND s.gone_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.chat_call_passes p
         WHERE p.call_id = p_call_id
           AND p.user_id = p_uid
           AND p.issued_at >= now() - interval '5 minutes'
           AND NOT EXISTS (
             SELECT 1 FROM public.chat_call_seen s
              WHERE s.call_id = p_call_id
                AND s.user_id = p_uid
                AND s.gone_at IS NOT NULL
                AND s.gone_at >= p.issued_at
           )
      )
    );
$$;
REVOKE ALL ON FUNCTION public._lg_is_in_call(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. Deadlock-free lg_accept_round: lock chat_calls FOR SHARE BEFORE round FOR UPDATE (Codex R2 #8)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_call_id uuid;
  v_call    public.chat_calls;
  v_round   public.call_listening_rounds;
  v_check   public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  -- Peek call_id unlocked so we can acquire chat_calls FOR SHARE BEFORE locking the round row,
  -- matching call teardown's lock order (chat_calls -> call_listening_rounds) to prevent deadlocks.
  SELECT r.call_id INTO v_call_id FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r
   WHERE r.id = p_round_id
     FOR UPDATE;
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
         accepted_at = now(),
         current_check_index = 1
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by, speaker_id, listener_id
  ) VALUES (
    v_round.id, v_round.conversation_id, 1, v_uid, v_round.speaker_id, v_round.listener_id
  )
  RETURNING * INTO v_check;

  RETURN jsonb_build_object(
    'round', to_jsonb(v_round),
    'check', to_jsonb(v_check)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_accept_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_accept_round(uuid) TO authenticated;

-- ============================================================================
-- 4. Serialize _lg_on_call_member_leave with lg_start_round advisory lock (Codex R2 #9)
-- ============================================================================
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
                 paused = false,
                 paused_by = NULL,
                 paused_at = NULL,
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
