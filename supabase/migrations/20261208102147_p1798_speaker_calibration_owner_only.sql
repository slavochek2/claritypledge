-- P1798 (round 1 review, founder 2026-12-08): the Speaker numbers go to the profile's owner only.
--
-- Why: get_profile_calibration returned every visitor the Speaker count (at any size) and the Speaker averages
-- (from 5 records). One round moves the Listener's listener numbers and the Speaker's speaker numbers at the same
-- moment, so a visitor polling two profiles could tell who had a round with whom, roughly when, and both hidden
-- numbers. No screen shows the Speaker numbers (the profile renders the Listener bar only), so the founder chose to
-- stop sending them to anyone but the owner. The Listener side is unchanged: the same for every visitor (D3).
--
-- diffed against: 20261208090255_p1798_calibration_counts_rounds.sql (get_profile_calibration)
--   diff: a `me` CTE (is_owner = auth.uid() = p_profile_id); speaker_count and both Speaker averages wrapped in
--   CASE WHEN me.is_owner; nothing else changed (Listener columns, gates, grants identical).
--
-- client-safe: same return shape and columns, and no deployed client calls this function yet (it ships with P1798's
-- client, which maps a NULL speaker_count to 0 and renders no Speaker numbers).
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
  ), me AS (
    SELECT (auth.uid() IS NOT NULL AND auth.uid() = p_profile_id) AS is_owner
  )
  SELECT agg.lc,
         CASE WHEN me.is_owner THEN agg.sc END,
         CASE WHEN agg.lc >= 5 THEN agg.lp END,
         CASE WHEN agg.lc >= 5 THEN agg.ls END,
         CASE WHEN me.is_owner AND agg.sc >= 5 THEN agg.sg END,
         CASE WHEN me.is_owner AND agg.sc >= 5 THEN agg.sp END
    FROM agg, me;
$$;

REVOKE ALL ON FUNCTION public.get_profile_calibration(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_profile_calibration(uuid) TO anon, authenticated;

DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'get_profile_calibration';
  IF v_src IS NULL OR position('is_owner' IN v_src) = 0 THEN
    RAISE EXCEPTION 'P1798: get_profile_calibration does not gate the Speaker numbers on the owner';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_profile_calibration(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1798: anon lost EXECUTE on get_profile_calibration';
  END IF;
END $$;
