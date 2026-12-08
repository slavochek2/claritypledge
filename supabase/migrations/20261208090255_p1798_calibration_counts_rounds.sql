-- P1798: listening calibration counts call and meeting-room rounds as it counts /live records, shows one score
-- to every visitor, and letters store the sender's missing rating as "not rated" (NULL).
--
-- diffed against: 20260911173000_p1278_d_a_guest_round_is_recorded.sql (get_my_listener_calibration_diffs)
--   diff: rows come from public._calibration_records (one rule, shared with the profile function), so counted
--   rounds appear among /live rows. Five columns are added at the end (kind, round_id, conversation_id,
--   thread_root_id, topic_text); the nine existing ones keep their names, types and meaning for /live rows.
--   Ties order by id. search_path '' (was public), names qualified. A changed return shape needs DROP + CREATE.
--   Grants re-asserted exactly as before: authenticated only.
-- diffed against: 20260910130000_p1278_c_live_rows_must_carry_both_ratings.sql (policy story_verifications_insert)
--   diff: the letter branch's `speaker_rating = 0` becomes `speaker_rating IS NULL`. Everything else is byte-for-byte.
-- diffed against: 20260817120000_p1067_anon_rating_gates.sql (submit_rating_by_token)
--   diff: the inserted speaker_rating is NULL, not 0. Everything else is byte-for-byte.
--
-- client-safe: deployed clients keep working; the revokes re-assert existing grants, the DROP+CREATE keeps every old column. Detail:
--   * A deployed client still writes a letter rating with speaker_rating 0. The BEFORE INSERT trigger below turns
--     that 0 into NULL on a letter screening row before the policy's WITH CHECK runs (Postgres checks it after
--     BEFORE ROW triggers), so the old client keeps working. The edge function and submit_rating_by_token write
--     with rights that skip the policy; the trigger covers them until they deploy. Transitional: removed by a
--     later spec once nothing writes the 0.
--   * A deployed breakdown page reads the old nine columns by name and gets them; a round row has story_title
--     NULL, and the deployed page renders no story link for a NULL title.
--   * A deployed profile page still reads story_verifications directly until it reloads; nothing it reads changes
--     shape, only letter rows' speaker_rating (0 to NULL), which its Listener read already filters out.

-- ---------------------------------------------------------------------------------------
-- 1. One rule for which records count (D1, D2, D4, D7). Internal: no client may call it.
-- ---------------------------------------------------------------------------------------
-- A /live record counts when both ratings are present (as before; a letter now stores NULL for the sender's
-- side, so it drops out by this same rule). A round counts once it ended, was accepted, its check 1 was revealed
-- between the round's own pair, and the Speaker's slider moved after the reveal. The Listener's number is check
-- 1's hidden listener_rating; the Speaker's number is the slider's resting value, frozen once the round is not
-- active (lg_update_slider refuses otherwise). NULL slider never passes `<>`, so a pre-redesign round without
-- sliders is skipped. Nothing reads call_listening_sealed_ratings.
-- SECURITY DEFINER because it must read rounds of chats the person has left (call_listening_rounds_select limits
-- reads to current chat members), and both callers are SECURITY DEFINER themselves.
CREATE OR REPLACE FUNCTION public._calibration_records(p_profile uuid)
RETURNS TABLE (
  role            text,
  kind            text,
  record_id       uuid,
  listener_number smallint,
  speaker_number  smallint,
  at              timestamptz,
  other_id        uuid,
  story_id        uuid,
  sort_order      integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT 'listener', 'live', sv.id, sv.listener_rating, sv.speaker_rating, sv.created_at, sv.speaker_id,
         sv.story_id, sv.sort_order
    FROM public.story_verifications sv
   WHERE sv.listener_id = p_profile
     AND sv.listener_rating IS NOT NULL
     AND sv.speaker_rating IS NOT NULL
  UNION ALL
  SELECT 'speaker', 'live', sv.id, sv.listener_rating, sv.speaker_rating, sv.created_at, sv.listener_id,
         sv.story_id, sv.sort_order
    FROM public.story_verifications sv
   WHERE sv.speaker_id = p_profile
     AND sv.listener_rating IS NOT NULL
     AND sv.speaker_rating IS NOT NULL
  UNION ALL
  SELECT 'listener', 'round', r.id, c.listener_rating, r.speaker_slider, r.ended_at, r.speaker_id,
         NULL::uuid, NULL::integer
    FROM public.call_listening_rounds r
    JOIN public.call_listening_checks c ON c.round_id = r.id AND c.check_index = 1
   WHERE r.listener_id = p_profile
     AND r.status = 'ended'
     AND r.accepted_at IS NOT NULL
     AND c.revealed_at IS NOT NULL
     AND c.speaker_id = r.speaker_id
     AND c.listener_id = r.listener_id
     AND c.listener_rating IS NOT NULL
     AND r.speaker_slider IS NOT NULL
     AND r.speaker_slider <> c.speaker_rating
  UNION ALL
  SELECT 'speaker', 'round', r.id, c.listener_rating, r.speaker_slider, r.ended_at, r.listener_id,
         NULL::uuid, NULL::integer
    FROM public.call_listening_rounds r
    JOIN public.call_listening_checks c ON c.round_id = r.id AND c.check_index = 1
   WHERE r.speaker_id = p_profile
     AND r.status = 'ended'
     AND r.accepted_at IS NOT NULL
     AND c.revealed_at IS NOT NULL
     AND c.speaker_id = r.speaker_id
     AND c.listener_id = r.listener_id
     AND c.listener_rating IS NOT NULL
     AND r.speaker_slider IS NOT NULL
     AND r.speaker_slider <> c.speaker_rating;
$$;

REVOKE ALL ON FUNCTION public._calibration_records(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. The profile score, the same for every visitor (D3). Numbers only, gated on the server.
-- ---------------------------------------------------------------------------------------
-- Always one row. A role's averages are returned only when that role has 5 or more counted records
-- (SESSIONS_THRESHOLD in calibration-service-real.ts); below that, NULL. The Speaker gate is new: today's
-- browser read returned Speaker averages from one record, and under D3 a stranger would otherwise read the exact
-- numbers of someone's first Speaker round. Never returns a record, partner, topic or date.
CREATE OR REPLACE FUNCTION public.get_profile_calibration(p_profile_id uuid)
RETURNS TABLE (
  listener_count          integer,
  speaker_count           integer,
  listener_partner_avg    double precision,
  listener_self_avg       double precision,
  speaker_given_avg       double precision,
  speaker_partner_self_avg double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH agg AS (
    SELECT count(*) FILTER (WHERE x.role = 'listener')::integer                        AS lc,
           count(*) FILTER (WHERE x.role = 'speaker')::integer                         AS sc,
           avg(x.speaker_number::double precision)  FILTER (WHERE x.role = 'listener') AS lp,
           avg(x.listener_number::double precision) FILTER (WHERE x.role = 'listener') AS ls,
           avg(x.speaker_number::double precision)  FILTER (WHERE x.role = 'speaker')  AS sg,
           avg(x.listener_number::double precision) FILTER (WHERE x.role = 'speaker')  AS sp
      FROM public._calibration_records(p_profile_id) x
  )
  SELECT agg.lc,
         agg.sc,
         CASE WHEN agg.lc >= 5 THEN agg.lp END,
         CASE WHEN agg.lc >= 5 THEN agg.ls END,
         CASE WHEN agg.sc >= 5 THEN agg.sg END,
         CASE WHEN agg.sc >= 5 THEN agg.sp END
    FROM agg;
$$;

REVOKE ALL ON FUNCTION public.get_profile_calibration(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_profile_calibration(uuid) TO anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 3 + 4. The breakdown lists counted rounds among /live rows (D5).
-- ---------------------------------------------------------------------------------------
-- Same rule as the profile's Listener side, so its rows rebuild the profile average (P967 faithfulness).
-- A round row: story_id and story_title NULL; the other person in speaker_name/slug; the round's ended_at as
-- created_at. conversation_id and thread_root_id only while the caller can read the chat now (the round was made
-- inside their current access window, as lg_get_my_round_history requires). topic_text follows P1778's
-- readability rule: public, the caller's own, or attached in that chat inside their current access window; it is
-- cut to 140 characters with line breaks removed. A round in a chat the caller left keeps its numbers.
-- Deliberately NOT lg_get_my_round_history's row filter: that would drop the left chat's rounds and break
-- faithfulness.
DROP FUNCTION IF EXISTS public.get_my_listener_calibration_diffs();

CREATE FUNCTION public.get_my_listener_calibration_diffs()
RETURNS TABLE (
  id              uuid,
  story_id        uuid,
  listener_rating smallint,
  speaker_rating  smallint,
  speaker_name    text,
  speaker_slug    text,
  story_title     text,
  created_at      timestamptz,
  sort_order      integer,
  kind            text,
  round_id        uuid,
  conversation_id uuid,
  thread_root_id  uuid,
  topic_text      text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH rec AS (
    SELECT x.* FROM public._calibration_records(auth.uid()) x WHERE x.role = 'listener'
  ), rnd AS (
    SELECT r.id, r.conversation_id, r.thread_root_id, r.point_id, r.story_id, r.created_at,
           public._chat_access_since(r.conversation_id, auth.uid()) AS access_since
      FROM rec
      JOIN public.call_listening_rounds r ON r.id = rec.record_id
     WHERE rec.kind = 'round'
  ), rnd2 AS (
    SELECT rnd.*,
           (rnd.access_since IS NOT NULL AND rnd.created_at >= rnd.access_since) AS readable,
           CASE
             WHEN rnd.point_id IS NOT NULL THEN (
               SELECT pt.statement FROM public.points pt
                WHERE pt.id = rnd.point_id
                  AND (pt.visibility = 'public' OR pt.first_validator_id = auth.uid()
                       OR EXISTS (SELECT 1 FROM public.chat_messages cm
                                   WHERE cm.conversation_id = rnd.conversation_id
                                     AND cm.attachment_kind = 'point' AND cm.attachment_id = rnd.point_id
                                     AND cm.deleted_at IS NULL AND cm.created_at >= rnd.access_since)))
             WHEN rnd.story_id IS NOT NULL THEN (
               SELECT st.content FROM public.stories st
                WHERE st.id = rnd.story_id
                  AND (st.visibility = 'public' OR st.author_id = auth.uid()
                       OR EXISTS (SELECT 1 FROM public.chat_messages cm
                                   WHERE cm.conversation_id = rnd.conversation_id
                                     AND cm.attachment_kind = 'story' AND cm.attachment_id = rnd.story_id
                                     AND cm.deleted_at IS NULL AND cm.created_at >= rnd.access_since)))
           END AS raw_topic
      FROM rnd
  )
  SELECT rec.record_id,
         rec.story_id,
         rec.listener_number,
         rec.speaker_number,
         p.name::text,
         p.slug::text,
         NULL::text,
         rec.at,
         rec.sort_order,
         rec.kind,
         CASE WHEN rec.kind = 'round' THEN rec.record_id END,
         CASE WHEN rnd2.readable THEN rnd2.conversation_id END,
         CASE WHEN rnd2.readable THEN rnd2.thread_root_id END,
         NULLIF(left(btrim(regexp_replace(rnd2.raw_topic, '\s*[\r\n]+\s*', ' ', 'g')), 140), '')
    FROM rec
    LEFT JOIN rnd2 ON rnd2.id = rec.record_id AND rec.kind = 'round'
    -- P1278 D: LEFT, so a /live round whose speaker was a guest (no profile) stays in the breakdown.
    LEFT JOIN public.profiles p ON p.id = rec.other_id
   ORDER BY rec.at DESC, rec.record_id DESC;
$$;

REVOKE ALL ON FUNCTION public.get_my_listener_calibration_diffs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_listener_calibration_diffs() TO authenticated;

-- ---------------------------------------------------------------------------------------
-- 5. Letters store the sender's missing rating as "not rated" (D6).
-- ---------------------------------------------------------------------------------------
-- Transitional: a letter screening row (source 'letter', verified false) arriving with speaker_rating 0 is a
-- placeholder from a writer that predates P1798; store it as NULL. A /live 0 is a real rating and is never touched.
CREATE OR REPLACE FUNCTION public.p1798_letter_sender_rating_not_rated()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.source = 'letter' AND NEW.verified = false AND NEW.speaker_rating = 0 THEN
    NEW.speaker_rating := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.p1798_letter_sender_rating_not_rated() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_p1798_letter_sender_rating_not_rated ON public.story_verifications;
CREATE TRIGGER trg_p1798_letter_sender_rating_not_rated
  BEFORE INSERT ON public.story_verifications
  FOR EACH ROW EXECUTE FUNCTION public.p1798_letter_sender_rating_not_rated();

ALTER POLICY "story_verifications_insert"
  ON public.story_verifications
  WITH CHECK (
    -- Branch 1 — letter screening. P1150 B; P1798: the sender's side is stored as not rated (NULL).
    (
      auth.uid() IS NOT NULL
      AND listener_id = auth.uid()
      AND speaker_id IS DISTINCT FROM auth.uid()
      AND source = 'letter'
      AND verified = false
      AND session_id IS NULL
      AND speaker_rating IS NULL
      AND listener_rating IS NOT NULL
      AND delivery_id IS NOT NULL
      AND public.p1150_letter_rating_admissible(story_id, speaker_id, version_id, delivery_id)
    )
    OR
    -- Branch 2 — /live calibration. P1278 A, plus C's two rating conjuncts. Unchanged.
    (
      source = 'live'
      AND verified = true
      AND session_id IS NOT NULL
      AND delivery_id IS NULL
      AND speaker_rating IS NOT NULL
      AND listener_rating IS NOT NULL
      AND public.p1278_live_verification_admissible(
            session_id, speaker_id, listener_id, story_id, version_id)
    )
  );

CREATE OR REPLACE FUNCTION public.submit_rating_by_token(p_token uuid, p_story_id uuid, p_rating integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_delivery_id UUID;
  v_letter_id   UUID;
  v_sender_id   UUID;
BEGIN
  -- Validate token + get sender + letter
  SELECT ld.id, cl.id, cl.sender_id INTO v_delivery_id, v_letter_id, v_sender_id
  FROM letter_deliveries ld
  JOIN clarity_letters cl ON cl.id = ld.letter_id
  WHERE ld.invitation_token = p_token
    AND cl.status = 'sealed'
  LIMIT 1;

  IF v_delivery_id IS NULL THEN
    RETURN false;
  END IF;

  -- P684: reject anonymous callers on one-to-many letters only
  IF (SELECT mode FROM clarity_letters WHERE id = v_letter_id) = 'one-to-many'
     AND auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required for one-to-many responses';
  END IF;

  -- P1067: the story id arrives from the caller and was never checked against
  -- the letter, so any story could be attributed to this letter's sender. A
  -- sealed letter's snapshot does not change, so a miss here is never a race.
  IF NOT EXISTS (
    SELECT 1 FROM letter_story_snapshots
    WHERE letter_id = v_letter_id AND story_id = p_story_id
  ) THEN
    RAISE EXCEPTION 'Story does not belong to this letter';
  END IF;

  -- Insert story verification (rating)
  -- Note: accuracy_achieved is GENERATED; session_id is FK to clarity_sessions (NULL for letters)
  -- P1067: delivery_id binds the rating to this delivery — it is what the reveal
  -- gate scopes to, and what makes ON CONFLICT below catch anything at all.
  -- P1798: the sender did not rate, so their side is NULL ("not rated"), never 0.
  INSERT INTO story_verifications (
    story_id, version_id, speaker_id, listener_id,
    listener_rating, speaker_rating,
    source, verified, session_id, delivery_id
  ) VALUES (
    p_story_id,
    (SELECT version_id FROM letter_story_snapshots WHERE letter_id = v_letter_id AND story_id = p_story_id LIMIT 1),
    v_sender_id,
    COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid),
    p_rating, NULL,
    'letter', false, NULL, v_delivery_id
  )
  ON CONFLICT DO NOTHING;

  -- P721: Only increment counter if a row was actually inserted.
  -- Without this guard, duplicate calls (retries, double-submits) inflate
  -- stories_rated past the real story count, producing "9 of 8 steps" in the inbox.
  IF FOUND THEN
    UPDATE letter_deliveries
    SET stories_rated = stories_rated + 1
    WHERE id = v_delivery_id;
  END IF;

  RETURN true;
END;
$function$;

-- Old letter rows: the placeholder 0 becomes NULL. No writer ever stored a real sender rating on a letter screening
-- row, so no real 0 is lost. There are no UPDATE triggers on story_verifications; accuracy_achieved recomputes.
DO $$
DECLARE
  v_before integer;
  v_after  integer;
BEGIN
  SELECT count(*) INTO v_before FROM public.story_verifications
   WHERE source = 'letter' AND verified = false AND speaker_rating = 0;
  UPDATE public.story_verifications
     SET speaker_rating = NULL
   WHERE source = 'letter' AND verified = false AND speaker_rating = 0;
  SELECT count(*) INTO v_after FROM public.story_verifications
   WHERE source = 'letter' AND verified = false AND speaker_rating = 0;
  RAISE NOTICE 'P1798: letter rows with speaker_rating 0 — before %, after %', v_before, v_after;
  IF v_after <> 0 THEN
    RAISE EXCEPTION 'P1798: % letter rows still hold the placeholder 0', v_after;
  END IF;
END;
$$;

-- ============================================================================
-- Verification — fail loud, in the migration itself
-- ============================================================================
DO $$
DECLARE
  v_check text;
  v_src   text;
  v_n     integer;
BEGIN
  SELECT with_check INTO v_check FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'story_verifications' AND policyname = 'story_verifications_insert';
  IF v_check IS NULL
     OR v_check NOT LIKE '%p1150_letter_rating_admissible%'
     OR v_check NOT LIKE '%delivery_id IS NOT NULL%'
     OR v_check NOT LIKE '%p1278_live_verification_admissible%'
     OR v_check LIKE '%speaker_rating = 0%' THEN
    RAISE EXCEPTION 'P1798: the insert policy lost a conjunct or still requires the placeholder 0: %', v_check;
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'story_verifications' AND cmd = 'INSERT';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'P1798: expected exactly one INSERT policy on story_verifications (the P1150 invariant), found %', v_n;
  END IF;

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.submit_rating_by_token(uuid, uuid, integer)'::regprocedure;
  IF v_src NOT LIKE '%p_rating, NULL,%' OR v_src NOT LIKE '%letter_story_snapshots%' THEN
    RAISE EXCEPTION 'P1798: submit_rating_by_token still writes the placeholder or lost its P1067 gate';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_p1798_letter_sender_rating_not_rated'
                  AND tgrelid = 'public.story_verifications'::regclass AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'P1798: the letter placeholder trigger is missing';
  END IF;

  IF has_function_privilege('anon', 'public._calibration_records(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._calibration_records(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1798: a client role can execute the internal calibration rule';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_profile_calibration(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_profile_calibration(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1798: the profile calibration function is not callable by every visitor';
  END IF;
  IF has_function_privilege('anon', 'public.get_my_listener_calibration_diffs()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_my_listener_calibration_diffs()', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1798: the breakdown function grants are wrong';
  END IF;

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public._calibration_records(uuid)'::regprocedure;
  IF v_src LIKE '%call_listening_sealed_ratings%' OR v_src NOT LIKE '%r.speaker_slider <> c.speaker_rating%'
     OR v_src LIKE '%IS DISTINCT FROM c.speaker_rating%' THEN
    RAISE EXCEPTION 'P1798: the calibration rule reads sealed numbers or lost the slider-moved condition';
  END IF;

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.get_my_listener_calibration_diffs()'::regprocedure;
  IF v_src NOT LIKE '%public._calibration_records(auth.uid())%' THEN
    RAISE EXCEPTION 'P1798: the breakdown does not read the shared rule';
  END IF;

  RAISE NOTICE 'P1798: calibration counts revealed, moved rounds; one score for every visitor; letters store not-rated.';
END;
$$;
