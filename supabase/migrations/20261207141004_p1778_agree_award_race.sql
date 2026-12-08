-- client-safe: changes only the body of the point_positions trigger function _trg_lg_award_on_agree, the index it reads, and the body of lg_get_round_badge (same signature and keys); no RPC signature, return shape, table or column changes. A position write's outcome is unchanged (an award failure is still caught and logged).
-- diffed against: 20261207134524_p1778_uat1_badge_reason_and_agree.sql (_trg_lg_award_on_agree, call_listening_rounds_listener_at_10), 20261206124531_p1778_round_badges_and_history.sql (_trg_lg_award_round_badge, _lg_round_understanding_point), 20261204060808_p1776_listening_game_in_chat_calls.sql (lg_update_slider)
-- P1778 UAT round 1, review round 1 (finish): the agree-on-the-spot award could be lost when the Listener's agree and the
-- move to 10/10 commit at the same moment.
--
-- The race (READ COMMITTED). The slider transaction sets verified_10_at; its award trigger reads point_positions and does
-- not see the Listener's agree, which is not committed yet. The agree transaction's trigger looked only at rounds whose
-- verified_10_at was already set, and did not see the slider's uncommitted 10/10, so it locked nothing and waited for
-- nothing. Both committed and neither awarded: the pair sat at 10/10 with an agree and no badge, and no reason line
-- (lg_get_round_badge answers `none` for an agree with no badge). The UAT 1 flow makes this timing real: the story card's
-- position buttons are on screen while the round runs.
--
-- The fix: the candidates are the Listener's ACTIVE rounds on this point, whether or not they are at 10/10 yet, and each is
-- locked before it is judged. Locking waits for a slider transaction that holds the round row, and the re-read after the
-- lock sees its committed verified_10_at.
--   * Slider first: the agree path waits on the round row, re-reads it at 10/10, and awards.
--   * Agree first: the agree path holds the round row (not at 10/10, so no award) until it commits; the slider's UPDATE
--     waits for it, and the slider's award trigger, a later statement, then sees the committed agree and awards.
-- Lock order is unchanged and has no cycle: the agree path takes only its own point_positions row and then the round row,
-- and inserts a badge only while holding the round row; the slider path holds the round row and only reads
-- point_positions. The unique (user_id, point_id) rule still means one badge at most, whichever path writes it.
--
-- Cost: still one index read per agree/strongly-agree write in the app (the Listener's active rounds, normally none or
-- one); a lock is taken only for an active round whose understanding point is the point being agreed with.
--
-- Also (review round 1, Opus): lg_get_round_badge answers `none`, not no_position or disagrees, when the Listener cannot
-- read the understanding point (a private point in the story). Same signature and keys; only that case's value changes.
--
-- Rollback: re-run sections 2 and 3 of 20261207134524 (the previous function bodies and index).

CREATE INDEX IF NOT EXISTS call_listening_rounds_listener_active
  ON public.call_listening_rounds (listener_id)
  WHERE status = 'active';

CREATE OR REPLACE FUNCTION public._trg_lg_award_on_agree()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_candidate uuid;
  v_round     public.call_listening_rounds;
  v_inserted  uuid;
BEGIN
  BEGIN
    -- Test seam, as in _trg_lg_award_round_badge: proves a failed award never blocks the position write.
    IF current_setting('p1778.force_award_failure', true) = 'on' THEN
      RAISE EXCEPTION 'p1778: forced agree-award failure';
    END IF;

    -- Not filtered on verified_10_at: a round reaching 10/10 in a transaction that has not committed yet must be waited
    -- for (the lock below), not skipped.
    FOR v_candidate IN
      SELECT r.id
        FROM public.call_listening_rounds r
       WHERE r.listener_id = NEW.user_id
         AND r.status = 'active'
         AND public._lg_round_understanding_point(r.point_id, r.story_id) = NEW.point_id
       ORDER BY r.created_at DESC
    LOOP
      -- Lock, then re-read: this waits for a slider move in flight and sees where it left the round.
      SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = v_candidate FOR UPDATE;
      CONTINUE WHEN NOT FOUND
        OR v_round.status <> 'active'
        OR v_round.verified_10_at IS NULL
        OR v_round.speaker_slider IS DISTINCT FROM 10
        OR v_round.listener_slider IS DISTINCT FROM 10
        OR v_round.listener_id <> NEW.user_id;
      CONTINUE WHEN public._lg_round_understanding_point(v_round.point_id, v_round.story_id) IS DISTINCT FROM NEW.point_id;
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = v_round.speaker_id AND pr.is_certifier = true);
      CONTINUE WHEN NOT public._lg_is_in_call(v_round.call_id, NEW.user_id);

      v_inserted := NULL;
      INSERT INTO public.badge_points (user_id, point_id, story_id, verified_by, session_id, round_id, position)
      VALUES (NEW.user_id, NEW.point_id, v_round.story_id, v_round.speaker_id, NULL, v_round.id, NEW.position::text)
      ON CONFLICT (user_id, point_id) DO NOTHING
      RETURNING id INTO v_inserted;

      IF v_inserted IS NOT NULL THEN
        UPDATE public.call_listening_rounds SET badge_agreed_at = now() WHERE id = v_round.id;
      END IF;
      -- One badge per person and point: whichever round earned it (or none, if it was already earned), stop here.
      EXIT;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'p1778: agree-on-the-spot award failed for user % point %: % (%)', NEW.user_id, NEW.point_id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_award_on_agree() FROM PUBLIC, anon, authenticated;

-- The previous index matched only rounds already at 10/10; nothing reads it now.
DROP INDEX IF EXISTS public.call_listening_rounds_listener_at_10;

-- The reason: none for an understanding point the Listener cannot read.
CREATE OR REPLACE FUNCTION public.lg_get_round_badge(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_round        public.call_listening_rounds;
  v_access_since timestamptz;
  v_earned       boolean;
  v_point        uuid;
  v_position     text;
  v_reason       text := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND OR (v_uid <> v_round.speaker_id AND v_uid <> v_round.listener_id) THEN
    RETURN NULL;
  END IF;
  v_access_since := public._chat_access_since(v_round.conversation_id, v_uid);
  IF v_access_since IS NULL OR v_round.created_at < v_access_since THEN
    RETURN NULL;
  END IF;

  v_earned := EXISTS (SELECT 1 FROM public.badge_points b WHERE b.round_id = v_round.id AND b.user_id = v_round.listener_id);

  IF v_round.verified_10_at IS NOT NULL THEN
    IF v_earned THEN
      v_reason := 'none';
    ELSIF NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = v_round.speaker_id AND pr.is_certifier = true) THEN
      v_reason := 'none';
    ELSE
      v_point := public._lg_round_understanding_point(v_round.point_id, v_round.story_id);
      IF v_point IS NULL THEN
        v_reason := 'none';
      ELSIF EXISTS (SELECT 1 FROM public.badge_points b WHERE b.user_id = v_round.listener_id AND b.point_id = v_point) THEN
        v_reason := 'already_earned';
      ELSIF NOT EXISTS (
        -- Review round 1 (Opus): a private understanding point the Listener cannot read. They cannot agree with it, so
        -- a line asking them to would be untrue, and its control would open nothing. The points SELECT policies,
        -- written out because this runs as the definer ("Points visible by visibility" and points_select_chat_shared):
        -- public, or theirs, or shared to them as a live chat card. If those policies change, change this with them.
        SELECT 1 FROM public.points p
         WHERE p.id = v_point
           AND (p.visibility = 'public'::public.content_visibility
                OR p.first_validator_id = v_round.listener_id
                OR public._chat_point_readable(p.id, v_round.listener_id))
      ) THEN
        v_reason := 'none';
      ELSE
        SELECT pp.position::text INTO v_position
          FROM public.point_positions pp
         WHERE pp.point_id = v_point AND pp.user_id = v_round.listener_id;
        v_reason := CASE
          WHEN v_position IS NULL OR v_position IN ('unsure', 'somewhat_agree') THEN 'no_position'
          WHEN v_position IN ('somewhat_disagree', 'disagree', 'strongly_disagree') THEN 'disagrees'
          -- agree or strongly agree and no badge: the award did not happen (it failed and was logged, or the position
          -- was saved outside the window). Never an untrue reason.
          ELSE 'none'
        END;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'earned',   v_earned,
    'count',    (SELECT count(*) FROM public.badge_points b WHERE b.user_id = v_round.listener_id),
    'reason',   v_reason,
    'point_id', CASE WHEN v_uid = v_round.listener_id AND v_reason IN ('no_position', 'disagrees') THEN v_point END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_round_badge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lg_get_round_badge(uuid) TO authenticated;
