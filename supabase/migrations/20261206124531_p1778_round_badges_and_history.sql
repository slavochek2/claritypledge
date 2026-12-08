-- client-safe: deployed clients write badge_points only with a session_id (the /live path, unchanged), never read round_id, and call none of the new functions.
-- diffed against: 20260412000000_p686_badge_points.sql (badge_points DDL and policies), 20261204060808_p1776_listening_game_in_chat_calls.sql (live lg_submit_rating / lg_update_slider, unchanged here), 20261202080849_p1725_r8_polish.sql (lg_get_round_topic_preview read rules, copied for the history topic)
-- P1778: listening rounds earn badge points (server-side) and appear in Session History.
--
-- Award: one AFTER UPDATE trigger on call_listening_rounds, fired when verified_10_at goes from NULL to a value.
-- Both lg_submit_rating and lg_update_slider set verified_10_at only when both numbers are 10 and clear it when
-- either moves away, so the trigger runs in the same transaction as every reach of 10/10, whichever function made
-- it, and the browser never says who earned what. A failure is caught and logged (RAISE WARNING); 10/10 stands.
--
-- Rules (as /live, P686/P804): the Speaker is a badge giver (profiles.is_certifier); the topic's understanding point
-- (a story: its current point tagged `understanding` with the highest v-number; a point: itself, only if tagged
-- `understanding` and not superseded); the Listener's saved position on it is agree or strongly_agree. One badge per
-- person and point (UNIQUE(user_id, point_id)); a conflict is "already earned".
--
-- Storage: badge_points.session_id becomes optional and round_id is added. Never both (table check); exactly one on
-- insert (trigger, since a table check cannot tell a deleted source from a missing one). Deleting a round (its chat,
-- or a player's account) empties round_id and keeps the badge; deleting its call keeps the round (call_id is SET NULL
-- since P1725), so the badge keeps its round_id; deleting a /live session deletes its badge, as before. The
-- browser's insert policy now also requires a session and no round.
--
-- Readers of badge_points.session_id (every one, checked 2026-12-06):
--   src/app/data/badge-service-real.ts  DbBadgePointRow.session_id / BadgePoint.sessionId — typed nullable; mapped only.
--   SQL function bodies (p1631, p1722)   read point_id only.
--   p520 erasure                         reads verified_by / user_id only.
--   e2e badge specs (p686, p797, p804, p806, p814) insert or count /live badges with a session — unchanged.
-- Readers expecting story_id: badge-service-real.ts getBadgePointsWithDetails already treats a null story_id.
--
-- Rollback: DROP TRIGGER trg_p1778_award_round_badge ON public.call_listening_rounds; rounds work as before.
-- session_id stays optional once a round badge exists.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Storage
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.badge_points ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE public.badge_points
  ADD COLUMN IF NOT EXISTS round_id uuid REFERENCES public.call_listening_rounds(id) ON DELETE SET NULL;

ALTER TABLE public.badge_points DROP CONSTRAINT IF EXISTS badge_points_one_source;
ALTER TABLE public.badge_points ADD CONSTRAINT badge_points_one_source
  CHECK (session_id IS NULL OR round_id IS NULL);

CREATE INDEX IF NOT EXISTS badge_points_round_idx ON public.badge_points (round_id) WHERE round_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public._trg_badge_points_require_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (NEW.session_id IS NULL) = (NEW.round_id IS NULL) THEN
    RAISE EXCEPTION 'badge_points: exactly one of session_id and round_id is required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_badge_points_require_source() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1778_badge_points_require_source ON public.badge_points;
CREATE TRIGGER trg_p1778_badge_points_require_source
  BEFORE INSERT ON public.badge_points
  FOR EACH ROW EXECUTE FUNCTION public._trg_badge_points_require_source();

-- The /live browser path: a session, never a round.
DROP POLICY IF EXISTS "badge_points_insert" ON public.badge_points;
CREATE POLICY "badge_points_insert"
  ON public.badge_points FOR INSERT
  WITH CHECK (
    auth.uid() = verified_by
    AND session_id IS NOT NULL
    AND round_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.profiles
       WHERE id = auth.uid()
         AND is_certifier = true
    )
  );

-- ---------------------------------------------------------------------------------------------------------
-- 2. The award
-- ---------------------------------------------------------------------------------------------------------
-- The understanding point a round is judged on, or NULL.
CREATE OR REPLACE FUNCTION public._lg_round_understanding_point(p_point_id uuid, p_story_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_point_id IS NOT NULL THEN (
      SELECT p.id FROM public.points p
       WHERE p.id = p_point_id
         AND 'understanding' = ANY (p.system_tags)
         AND p.superseded_by IS NULL
    )
    WHEN p_story_id IS NOT NULL THEN (
      SELECT p.id
        FROM public.story_points sp
        JOIN public.points p ON p.id = sp.point_id
       WHERE sp.story_id = p_story_id
         AND 'understanding' = ANY (p.system_tags)
         AND p.superseded_by IS NULL
       ORDER BY COALESCE((
                  SELECT max(substring(t FROM 2)::numeric) FROM unnest(p.system_tags) t WHERE t ~ '^v[0-9]+$'
                ), 0) DESC,
                p.created_at DESC
       LIMIT 1
    )
  END;
$$;
REVOKE ALL ON FUNCTION public._lg_round_understanding_point(uuid, uuid) FROM PUBLIC, anon, authenticated;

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

DROP TRIGGER IF EXISTS trg_p1778_award_round_badge ON public.call_listening_rounds;
CREATE TRIGGER trg_p1778_award_round_badge
  AFTER UPDATE OF verified_10_at ON public.call_listening_rounds
  FOR EACH ROW
  WHEN (OLD.verified_10_at IS NULL AND NEW.verified_10_at IS NOT NULL)
  EXECUTE FUNCTION public._trg_lg_award_round_badge();

-- ---------------------------------------------------------------------------------------------------------
-- 3. The message on the 10/10 view: the two players only.
-- ---------------------------------------------------------------------------------------------------------
-- {earned, count}: whether this round earned the Listener a badge point, and the Listener's badge count.
-- NULL for anyone but the round's Speaker and Listener with current access to its chat.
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
  RETURN jsonb_build_object(
    'earned', EXISTS (SELECT 1 FROM public.badge_points b WHERE b.round_id = v_round.id AND b.user_id = v_round.listener_id),
    'count',  (SELECT count(*) FROM public.badge_points b WHERE b.user_id = v_round.listener_id)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_round_badge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lg_get_round_badge(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Session History: rounds you played, accepted and ended, newest first, 50 at a time.
-- ---------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS call_listening_rounds_speaker_created
  ON public.call_listening_rounds (speaker_id, created_at DESC);
CREATE INDEX IF NOT EXISTS call_listening_rounds_listener_created
  ON public.call_listening_rounds (listener_id, created_at DESC);

-- Keyset page: p_before_at/p_before_id are the created_at and id of the last row of the page before.
-- final_number is the lower of the two numbers at the end of the round (the round's "Shared understanding");
-- NULL when the round ended without numbers. chat_name: the event's title, else the chat's, else its organisation's
-- (a group chat), else NULL (a dm: the other person names it). topic follows lg_get_round_topic_preview's read rules.
CREATE OR REPLACE FUNCTION public.lg_get_my_round_history(
  p_before_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  round_id        uuid,
  conversation_id uuid,
  thread_root_id  uuid,
  created_at      timestamptz,
  ended_at        timestamptz,
  role            text,
  other_id        uuid,
  other_name      text,
  chat_name       text,
  topic_kind      text,
  topic_text      text,
  final_number    smallint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 50);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH mine AS (
    SELECT r.* FROM public.call_listening_rounds r
     WHERE r.speaker_id = v_uid
    UNION ALL
    SELECT r.* FROM public.call_listening_rounds r
     WHERE r.listener_id = v_uid
  ), visible AS (
    SELECT m.*, public._chat_access_since(m.conversation_id, v_uid) AS access_since
      FROM mine m
     WHERE m.status = 'ended'
       AND m.accepted_at IS NOT NULL
       AND (p_before_at IS NULL OR m.created_at < p_before_at
            OR (p_before_id IS NOT NULL AND m.created_at = p_before_at AND m.id < p_before_id))
  )
  SELECT v.id,
         v.conversation_id,
         v.thread_root_id,
         v.created_at,
         v.ended_at,
         CASE WHEN v.speaker_id = v_uid THEN 'speaker' ELSE 'listener' END,
         o.id,
         o.name,
         COALESCE(e.title, c.title, og.name),
         CASE WHEN v.point_id IS NOT NULL THEN 'point' WHEN v.story_id IS NOT NULL THEN 'story' END,
         CASE
           WHEN v.point_id IS NOT NULL THEN (
             SELECT pt.statement FROM public.points pt
              WHERE pt.id = v.point_id
                AND (pt.visibility = 'public' OR pt.first_validator_id = v_uid
                     OR EXISTS (SELECT 1 FROM public.chat_messages cm
                                 WHERE cm.conversation_id = v.conversation_id
                                   AND cm.attachment_kind = 'point' AND cm.attachment_id = v.point_id
                                   AND cm.deleted_at IS NULL AND cm.created_at >= v.access_since)))
           WHEN v.story_id IS NOT NULL THEN (
             SELECT st.content FROM public.stories st
              WHERE st.id = v.story_id
                AND (st.visibility = 'public' OR st.author_id = v_uid
                     OR EXISTS (SELECT 1 FROM public.chat_messages cm
                                 WHERE cm.conversation_id = v.conversation_id
                                   AND cm.attachment_kind = 'story' AND cm.attachment_id = v.story_id
                                   AND cm.deleted_at IS NULL AND cm.created_at >= v.access_since)))
         END,
         CASE WHEN v.speaker_slider IS NOT NULL AND v.listener_slider IS NOT NULL
              THEN LEAST(v.speaker_slider, v.listener_slider) END
    FROM visible v
    JOIN public.profiles o ON o.id = CASE WHEN v.speaker_id = v_uid THEN v.listener_id ELSE v.speaker_id END
    JOIN public.chat_conversations c ON c.id = v.conversation_id
    LEFT JOIN public.events e ON e.id = c.event_id
    LEFT JOIN public.organization og ON og.id = c.org_id
   WHERE v.access_since IS NOT NULL
     AND v.created_at >= v.access_since
   ORDER BY v.created_at DESC, v.id DESC
   LIMIT v_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_my_round_history(timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lg_get_my_round_history(timestamptz, uuid, integer) TO authenticated;
