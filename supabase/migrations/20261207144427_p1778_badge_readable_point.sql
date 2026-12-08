-- client-safe: adds an internal helper (_lg_can_read_point, no client grant) and changes the bodies of the two badge award triggers and lg_get_round_badge; no signature, return shape, table or column changes. A position write's outcome is unchanged.
-- diffed against: 20261207141004_p1778_agree_award_race.sql (_trg_lg_award_on_agree, lg_get_round_badge), 20261206124531_p1778_round_badges_and_history.sql (_trg_lg_award_round_badge), 20260325120000_p586_visibility_privacy_foundation.sql ("Points visible by visibility"), 20261112190000_p1631_publish_read_set.sql (points_select_chat_shared), 20261112150000_p1631_publish_to_chat.sql (_chat_point_readable)
-- P1778 UAT round 1, review round 2 (finish).
--
-- A badge only for a point the Listener can read. point_positions INSERT/UPDATE policies check only that the row is the
-- writer's own; they do not check that the point is readable. story_points shows a story's point ids to anyone who can
-- read the story, so a Listener could write `agree` on a PRIVATE understanding point they cannot read (a hand-made API
-- write; the app never shows such a point) and earn a public badge for it, at 10/10 or on the spot. Both award triggers
-- now skip a point the Listener cannot read, and lg_get_round_badge uses the same helper for its `none` (round 1).
--
-- _lg_can_read_point writes out the points SELECT policies, because it runs as the definer: public, or the person's own
-- (first_validator_id), or shared to them as a live chat point card (_chat_point_readable). If those policies change,
-- change this with them.
--
-- Also: the agree trigger's candidate order gets a tie-break on id, so two rounds created in the same instant are
-- always locked in the same order.
--
-- Rollback: re-run 20261207141004 and 20261206124531's _trg_lg_award_round_badge (the previous bodies); the helper can stay.

CREATE OR REPLACE FUNCTION public._lg_can_read_point(p_point uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.points p
     WHERE p.id = p_point
       AND (p.visibility = 'public'::public.content_visibility
            OR p.first_validator_id = p_uid
            OR public._chat_point_readable(p.id, p_uid))
  );
$$;
REVOKE ALL ON FUNCTION public._lg_can_read_point(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The 10/10 award: nothing for a point the Listener cannot read.
CREATE OR REPLACE FUNCTION public._trg_lg_award_round_badge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_point    uuid;
  v_position text;
BEGIN
  BEGIN
    -- Test seam: lets the integration suite prove a failed award never blocks 10/10. Not settable by clients.
    IF current_setting('p1778.force_award_failure', true) = 'on' THEN
      RAISE EXCEPTION 'p1778: forced award failure';
    END IF;

    IF NEW.status <> 'active' OR NEW.speaker_slider IS DISTINCT FROM 10 OR NEW.listener_slider IS DISTINCT FROM 10 THEN
      RETURN NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = NEW.speaker_id AND pr.is_certifier = true) THEN
      RETURN NULL;
    END IF;

    v_point := public._lg_round_understanding_point(NEW.point_id, NEW.story_id);
    IF v_point IS NULL THEN
      RETURN NULL;
    END IF;
    -- Review round 2: a position on a point the Listener cannot read counts for nothing (it can only come from a
    -- hand-made API write, since the app never shows such a point).
    IF NOT public._lg_can_read_point(v_point, NEW.listener_id) THEN
      RETURN NULL;
    END IF;

    SELECT pp.position::text INTO v_position
      FROM public.point_positions pp
     WHERE pp.point_id = v_point AND pp.user_id = NEW.listener_id;
    IF v_position IS NULL OR v_position NOT IN ('agree', 'strongly_agree') THEN
      RETURN NULL;
    END IF;

    INSERT INTO public.badge_points (user_id, point_id, story_id, verified_by, session_id, round_id, position)
    VALUES (NEW.listener_id, v_point, NEW.story_id, NEW.speaker_id, NULL, NEW.id, v_position)
    ON CONFLICT (user_id, point_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'p1778: round badge award failed for round %: % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_lg_award_round_badge() FROM PUBLIC, anon, authenticated;

-- Agree on the spot: nothing for a point the Listener cannot read; candidates in a fixed order.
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
       ORDER BY r.created_at DESC, r.id DESC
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
      -- Review round 2: a point the Listener cannot read earns nothing (only a hand-made API write can reach this).
      CONTINUE WHEN NOT public._lg_can_read_point(NEW.point_id, NEW.user_id);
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

-- The reason: the same helper.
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
      ELSIF NOT public._lg_can_read_point(v_point, v_round.listener_id) THEN
        -- A private understanding point the Listener cannot read: they cannot agree with it, so a line asking them to
        -- would be untrue, and its control would open nothing (review round 1).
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
