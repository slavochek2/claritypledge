-- client-safe: deployed clients read only `earned` and `count` from lg_get_round_badge, which keep their meaning; they ignore the new keys (reason, point_id) and the new round column (badge_agreed_at). The new point_positions trigger never changes a position write's outcome (its failure is caught and logged).
-- diffed against: 20261206124531_p1778_round_badges_and_history.sql (lg_get_round_badge, _lg_round_understanding_point, _trg_lg_award_round_badge), 20261204060808_p1776_listening_game_in_chat_calls.sql (lg_update_slider: verified_10_at is set only while both numbers are 10 and cleared when either moves), 20261201202652_p1725_listening_game_round2.sql (_lg_is_in_call, the state_version bump trigger)
-- P1778 UAT round 1 (founder, 2026-12-07).
--
-- 1. Why no badge, at 10/10. lg_get_round_badge also returns `reason` (no_position, disagrees, already_earned, none) and,
--    to the Listener only, the understanding point's id when the reason is no_position or disagrees (so the Listener can
--    open that one point). Nothing about the reason is returned before the round is at 10/10 (verified_10_at set):
--    numbers are sealed until both are in (P1725), and the reason would tell the Speaker the Listener's position.
--    Precedence: earned by this round > a condition that makes a badge impossible (none) > already earned on this point
--    > the Listener's position > all conditions held and no badge (the award failed and was logged): none.
--
-- 2. Agree on the spot (founder option A). A position of agree or strongly agree saved by a round's Listener, on that
--    round's understanding point, while the round is active and still at 10/10 (verified_10_at set, both numbers 10) and
--    the Listener is in the call, earns the badge then, by the same rule and the same unique constraint as at 10/10.
--    Of client writes, only the Listener's own reaches it: point_positions writes are RLS-scoped to auth.uid() = user_id,
--    so the Speaker, a watcher or a stranger can only write their own position, and NEW.user_id must be the Listener.
--    (Server-side writers that fill a person's own positions, such as the letter replay at sign-in, also fire it; they
--    write that person's row only where none exists, and the window's checks still apply.)
--    Once the round leaves 10/10, verified_10_at is NULL and a position earns nothing until 10/10 again.
--    Lock order: the round row is locked BEFORE the badge insert. The slider path holds the round row and inserts a
--    badge only on verified_10_at's NULL -> set transition, which this path never sees (it selects rounds already at
--    10/10, and re-checks them after the lock), so the two cannot wait on each other's badge insert.
--
-- 3. Both screens learn of it. The award sets call_listening_rounds.badge_agreed_at; the clients' existing realtime
--    subscription on call_listening_rounds carries the change, and each player's 10/10 view reads the badge again.
--
-- Rollback: DROP TRIGGER trg_p1778_award_on_agree ON public.point_positions; the reason keys can stay (ignored).

-- ---------------------------------------------------------------------------------------------------------
-- 1. The signal column
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.call_listening_rounds
  ADD COLUMN IF NOT EXISTS badge_agreed_at timestamptz;

COMMENT ON COLUMN public.call_listening_rounds.badge_agreed_at IS
  'P1778: set when the Listener''s agreement, saved while the round was at 10/10, earned the badge point. Clients read the badge again when it changes.';

-- ---------------------------------------------------------------------------------------------------------
-- 2. The reason, and the understanding point for the Listener
-- ---------------------------------------------------------------------------------------------------------
-- {earned, count, reason, point_id}. NULL for anyone but the round's Speaker and Listener with current access to its chat.
-- reason and point_id are NULL until the round is at 10/10; point_id is returned to the Listener only, and only with
-- no_position or disagrees.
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
      ELSE
        SELECT pp.position::text INTO v_position
          FROM public.point_positions pp
         WHERE pp.point_id = v_point AND pp.user_id = v_round.listener_id;
        v_reason := CASE
          WHEN v_position IS NULL OR v_position IN ('unsure', 'somewhat_agree') THEN 'no_position'
          WHEN v_position IN ('somewhat_disagree', 'disagree', 'strongly_disagree') THEN 'disagrees'
          -- agree or strongly agree and no badge: the award failed (logged). Never an untrue reason.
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

-- ---------------------------------------------------------------------------------------------------------
-- 3. Agree on the spot
-- ---------------------------------------------------------------------------------------------------------
-- Partial index: the trigger below runs on every agree/strongly-agree position write in the app; it looks only at the
-- writer's rounds that are active and at 10/10, which are few.
CREATE INDEX IF NOT EXISTS call_listening_rounds_listener_at_10
  ON public.call_listening_rounds (listener_id)
  WHERE status = 'active' AND verified_10_at IS NOT NULL;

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

    FOR v_candidate IN
      SELECT r.id
        FROM public.call_listening_rounds r
       WHERE r.listener_id = NEW.user_id
         AND r.status = 'active'
         AND r.verified_10_at IS NOT NULL
       ORDER BY r.created_at DESC
    LOOP
      -- Lock, then re-read: a slider move that left 10/10 meanwhile has cleared verified_10_at.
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

DROP TRIGGER IF EXISTS trg_p1778_award_on_agree ON public.point_positions;
CREATE TRIGGER trg_p1778_award_on_agree
  AFTER INSERT OR UPDATE OF position, point_id, user_id ON public.point_positions
  FOR EACH ROW
  WHEN (NEW.position IN ('agree', 'strongly_agree'))
  EXECUTE FUNCTION public._trg_lg_award_on_agree();
