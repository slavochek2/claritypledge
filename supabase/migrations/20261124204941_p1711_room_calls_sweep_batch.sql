-- P1711 review round 19: the sweep's database work is one request per run, and the finish says whether it recorded.
--
-- Codex 1 (metered-services rule 1, "bulk operations run on the server as one batch"): the sweep called
-- chat_call_sweep_call once per running call, so 90 running calls made 90 database requests a minute. The new
-- chat_call_sweep_calls takes a batch of running calls in one request (the sweep sends at most 50 per request, review
-- round 20, Opus 2) and runs chat_call_sweep_call for each in its own subtransaction, so one call's error is reported
-- for that call and never stops the others. A statement timeout is not an error a subtransaction catches: it undoes the
-- whole request, those 50 calls at most. Every per-call lock is held until the request commits; a pass request waits.
-- (Header corrected before this file was first committed, review round 21, Opus 9; the SQL below is unchanged, so the
-- copy already applied to TEST matches it.)
--
-- Codex 4: chat_call_sweep_finish returned nothing, so a run whose lease ran out before its finish still answered
-- ok: true over HTTP although the database recorded no success. Codex 3: e2e test 11 could only learn its own success
-- time by a separate read. chat_call_sweep_complete is the finish, returning the success time it wrote, or NULL when it
-- recorded none (another lease, an expired lease, or a failed run). chat_call_sweep_finish keeps its signature and return
-- type and now calls it, so no DROP is needed; the sweep calls chat_call_sweep_complete.
--
-- Client-safe: two new service-role-only functions; chat_call_sweep_finish keeps its signature, grant and behaviour.
--
-- diffed against: 20261124082651_p1711_room_calls_finish_lease.sql (chat_call_sweep_finish, its body moved unchanged
-- into chat_call_sweep_complete apart from the returned time).

CREATE OR REPLACE FUNCTION public.chat_call_sweep_calls(p_lease uuid, p_calls jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  it    jsonb;
  v_key text;
  v_out jsonb := '{}'::jsonb;
BEGIN
  IF p_calls IS NULL OR jsonb_typeof(p_calls) <> 'array' OR jsonb_array_length(p_calls) > 1000 THEN
    RAISE EXCEPTION 'p_calls must be an array of at most 1000 calls' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_call_assert_lease(p_lease);
  FOR it IN SELECT * FROM jsonb_array_elements(p_calls) LOOP
    v_key := COALESCE(it ->> 'call_id', '');
    BEGIN
      v_out := v_out || jsonb_build_object(v_key, public.chat_call_sweep_call(
        p_lease,
        v_key::uuid,
        COALESCE((it ->> 'room_exists')::boolean, false),
        COALESCE(it -> 'participants', '[]'::jsonb)));
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object(v_key, jsonb_build_object('error', SQLSTATE));
    END;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_calls(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_calls(uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_complete(p_lease uuid, p_ok boolean)
RETURNS timestamptz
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
    RETURN NULL; -- another run holds the lease now, or none does: this run records nothing
  END IF;
  UPDATE public.chat_call_sweep_state
     SET lease_id = NULL, lease_until = NULL,
         last_ok_at = CASE WHEN p_ok AND v_live THEN now() ELSE last_ok_at END
   WHERE id AND lease_id = p_lease;
  IF NOT (p_ok AND v_live) THEN
    RETURN NULL;
  END IF;
  -- Retention: passes are needed for 15 minutes, connections for this month's per-person share, ended calls not at all.
  DELETE FROM public.chat_call_passes p WHERE p.issued_at < now() - interval '2 days';
  DELETE FROM public.chat_calls c WHERE c.ended_at < now() - interval '35 days';
  RETURN now();
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_complete(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_complete(uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_finish(p_lease uuid, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.chat_call_sweep_complete(p_lease, p_ok);
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_finish(uuid, boolean) TO service_role;
