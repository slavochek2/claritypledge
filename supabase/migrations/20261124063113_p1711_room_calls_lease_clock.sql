-- P1711 review round 6 (Gemini 2, Opus L1): the sweep's lease check reads the wall clock.
--
-- chat_call_sweep_call takes the pass lock BEFORE the lease check (round 4), so a lease that ran out while the run
-- waited for that lock is refused. The check compared against now(), which is the transaction's START time: a run
-- that began before its lease ran out and waited past it still passed, while the next run's chat_call_sweep_begin
-- (which takes no pass lock) could already have taken a new lease and be calling the engine. clock_timestamp() is
-- the time of the check itself.
--
-- Client-safe: no table, signature or grant changes; the function stays private to the service role's sweep.
--
-- diffed against: 20261124031404_p1711_room_calls.sql (_chat_call_assert_lease: now() becomes clock_timestamp()).

CREATE OR REPLACE FUNCTION public._chat_call_assert_lease(p_lease uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_lease IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_call_sweep_state st
                                     WHERE st.id AND st.lease_id = p_lease AND st.lease_until > clock_timestamp()) THEN
    RAISE EXCEPTION 'calls: sweep lease lost' USING ERRCODE = '55P03';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_assert_lease(uuid) FROM PUBLIC, anon, authenticated;
