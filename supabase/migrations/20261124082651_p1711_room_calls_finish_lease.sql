-- P1711 review round 12 (Codex 1): the sweep records a success only while its lease is still live.
--
-- chat_call_sweep_finish matched the lease id alone. A run that overran its 55-second lease, with no later run taking it,
-- still matched, so it set last_ok_at, against D3's fail-closed rule ("only a run that reached the engine without an error
-- records a success"; a run past its lease may have acted on a state another run can no longer trust). The success time
-- and the retention pruning now need the same lease to be unexpired at the moment of the check (clock_timestamp(), as the
-- lease check in 20261124063113 does). An expired lease is still released.
--
-- Client-safe: no table, signature or grant changes; the function stays private to the service role's sweep.
--
-- diffed against: 20261124031404_p1711_room_calls.sql (chat_call_sweep_finish).

CREATE OR REPLACE FUNCTION public.chat_call_sweep_finish(p_lease uuid, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_live boolean;
BEGIN
  SELECT st.lease_until > clock_timestamp() INTO v_live
    FROM public.chat_call_sweep_state st
   WHERE st.id AND st.lease_id = p_lease
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN; -- another run holds the lease now, or none does: this run records nothing
  END IF;
  UPDATE public.chat_call_sweep_state
     SET lease_id = NULL, lease_until = NULL,
         last_ok_at = CASE WHEN p_ok AND v_live THEN now() ELSE last_ok_at END
   WHERE id AND lease_id = p_lease;
  IF p_ok AND v_live THEN
    -- Retention: passes are needed for 15 minutes, connections for this month's per-person share, ended calls not at all.
    DELETE FROM public.chat_call_passes p WHERE p.issued_at < now() - interval '2 days';
    DELETE FROM public.chat_calls c WHERE c.ended_at < now() - interval '35 days';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) TO service_role;
