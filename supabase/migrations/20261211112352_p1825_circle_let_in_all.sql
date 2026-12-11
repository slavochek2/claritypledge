-- P1825 /finish round 1 (Codex HIGH, metered-services rule 1: bulk operations run on the server as one batch).
-- "Admit all" sent one circle_let_in per waiting person. This lets them in with one call, in the order given,
-- stopping at the first 'full' (nobody after it is tried, as before).
--
-- Every decision stays circle_let_in's own: this function runs as the caller (SECURITY INVOKER) and calls
-- public.circle_let_in for each person, so the host check, the blocks, the barred check, the waiting check and the cap
-- are exactly that function's. It catches no exception: any error (for example a caller who is not the host, 42501)
-- rolls the whole batch back and reaches the client, which shows "Couldn't update the list. Please try again.".
--
-- Returns a jsonb array, one element per person tried: {"profile": <uuid>, "result": "ok"|"blocked"|"full"|"gone"}.
-- At most 20 people (circle_waiting returns at most 20); more is refused with 22023.
--
-- new function (circle_let_in_all did not exist before; circle_let_in is called, not redefined).
-- client-safe: a new function; nothing existing changes. Rollback: DROP FUNCTION public.circle_let_in_all(uuid, uuid[]).

CREATE OR REPLACE FUNCTION public.circle_let_in_all(p_conversation uuid, p_profiles uuid[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_profile uuid;
  v_result text;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF p_profiles IS NULL OR cardinality(p_profiles) = 0 THEN
    RETURN v_out;
  END IF;
  IF cardinality(p_profiles) > 20 THEN
    RAISE EXCEPTION 'chat: at most 20 people at once' USING ERRCODE = '22023';
  END IF;
  FOREACH v_profile IN ARRAY p_profiles LOOP
    v_result := public.circle_let_in(p_conversation, v_profile);
    v_out := v_out || jsonb_build_array(jsonb_build_object('profile', v_profile, 'result', v_result));
    EXIT WHEN v_result = 'full';
  END LOOP;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.circle_let_in_all(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_let_in_all(uuid, uuid[]) TO authenticated;
