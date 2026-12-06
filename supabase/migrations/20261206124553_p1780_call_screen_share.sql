-- P1780: screen sharing in a call.
--
-- 1. chat_call_share_allowed: the pass carries the `screen_share` source only while the call has at most
--    _chat_call_share_max() people with the joiner counted (D3, founder 2026-12-06: 10 on the free plan).
-- 2. chat_call_seen gains the share's state per connection: which track, since when (D2: the newest share wins), and
--    up to when its data was counted.
-- 3. _chat_call_sweep_share: run by the sweep for each running call that did not end this minute. It counts 6 MB a
--    minute per share for every other person in the call (Cost Budget; people, not who is looking, so it can only count
--    too much) into the month's meter and each watcher's own share, and names the people whose share must end: the
--    call is over the size limit, the picture is larger than 1280x720, or a newer share started (D2).
-- 4. chat_call_sweep_calls: as before, plus `unshare` in each call's answer.
--
-- Client-safe: additive nullable columns on a table clients cannot read, and service-role-only functions.
-- diffed against: 20261124204941_p1711_room_calls_sweep_batch.sql (chat_call_sweep_calls, unchanged apart from the
-- share step).

ALTER TABLE public.chat_call_seen
  ADD COLUMN IF NOT EXISTS share_track       text,
  ADD COLUMN IF NOT EXISTS share_since       timestamptz,
  ADD COLUMN IF NOT EXISTS share_credited_at timestamptz;

-- D3: the most people a call may hold while someone shares.
CREATE OR REPLACE FUNCTION public._chat_call_share_max()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT 10 $$;
REVOKE ALL ON FUNCTION public._chat_call_share_max() FROM PUBLIC, anon, authenticated;

-- 6 MB a minute per watcher: 800 kbit/s (h720fps5) / 8 x 60.
CREATE OR REPLACE FUNCTION public._chat_call_share_mb_per_minute()
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT 6.0::numeric $$;
REVOKE ALL ON FUNCTION public._chat_call_share_mb_per_minute() FROM PUBLIC, anon, authenticated;

-- The people the sweep last saw in this call, the asker not counted, plus the asker. A call the sweep has not yet seen
-- counts only the asker. Lags the engine by up to a minute; the sweep ends a share in a call that grew past the limit.
CREATE OR REPLACE FUNCTION public.chat_call_share_allowed(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT count(DISTINCT s.user_id) FROM public.chat_call_seen s
           WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.user_id <> p_uid) + 1
         <= public._chat_call_share_max()
$$;
REVOKE ALL ON FUNCTION public.chat_call_share_allowed(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_share_allowed(uuid, uuid) TO service_role;

-- p_participants: the engine's list as the sweep sends it; a person sharing carries
-- "screen": {"track": <track sid>, "width": <int|null>, "height": <int|null>}. Runs after chat_call_sweep_call, which
-- has already marked every connection not kept as gone. Returns the identities whose share must end.
CREATE OR REPLACE FUNCTION public._chat_call_sweep_share(p_call uuid, p_participants jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p         jsonb;
  scr       jsonb;
  r         record;
  v_people  integer;
  v_newest  text;
  v_add     integer;
  v_mb      numeric;
  v_mb_all  numeric := 0;
  v_bad     boolean;
  v_unshare text[] := '{}';
  v_rate    numeric := public._chat_call_share_mb_per_minute();
BEGIN
  -- 1. Each kept connection's share as the engine reports it now. A share the engine no longer reports (stopped, or a
  --    connection not listed) is cleared first, so it is neither counted nor kept as the newest.
  UPDATE public.chat_call_seen s
     SET share_track = NULL, share_since = NULL, share_credited_at = NULL
   WHERE s.call_id = p_call AND s.share_track IS NOT NULL
     AND (s.gone_at IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
            WHERE x ->> 'sid' = s.sid AND jsonb_typeof(x -> 'screen') = 'object' AND x -> 'screen' ->> 'track' = s.share_track));
  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) LOOP
    scr := p -> 'screen';
    IF jsonb_typeof(scr) = 'object' AND COALESCE(scr ->> 'track', '') <> '' THEN
      UPDATE public.chat_call_seen s
         SET share_track = scr ->> 'track', share_since = now(), share_credited_at = NULL
       WHERE s.call_id = p_call AND s.sid = p ->> 'sid' AND s.gone_at IS NULL
         AND s.share_track IS DISTINCT FROM scr ->> 'track';
    END IF;
  END LOOP;

  SELECT count(*) INTO v_people FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  -- D2: the newest share wins; a tie goes to the larger sid, so exactly one is kept.
  SELECT s.sid INTO v_newest FROM public.chat_call_seen s
   WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.share_track IS NOT NULL
   ORDER BY s.share_since DESC, s.sid DESC LIMIT 1;

  -- 2. Count and decide, share by share.
  FOR r IN SELECT s.*, (SELECT x FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
                         WHERE x ->> 'sid' = s.sid LIMIT 1) -> 'screen' AS scr
             FROM public.chat_call_seen s
            WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.share_track IS NOT NULL LOOP
    -- Whole minutes since the last count, at least one on first sight, at most 5 (a run that was skipped).
    v_add := CASE WHEN r.share_credited_at IS NULL THEN 1
                  ELSE LEAST(5, floor(extract(epoch FROM now() - r.share_credited_at) / 60.0)::integer) END;
    IF v_add > 0 AND v_people > 1 THEN
      v_mb := v_add * v_rate * (v_people - 1);
      v_mb_all := v_mb_all + v_mb;
      UPDATE public.chat_call_seen s SET mb_credited = s.mb_credited + v_add * v_rate
       WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.sid <> r.sid;
    END IF;
    IF v_add > 0 THEN
      UPDATE public.chat_call_seen s
         SET share_credited_at = CASE WHEN r.share_credited_at IS NULL THEN now()
                                      ELSE r.share_credited_at + make_interval(mins => v_add) END
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
    v_bad := v_people > public._chat_call_share_max()
             OR r.sid <> v_newest
             OR COALESCE((r.scr ->> 'width')::numeric, 0) > 1280
             OR COALESCE((r.scr ->> 'height')::numeric, 0) > 720;
    IF v_bad AND NOT (r.user_id::text = ANY (v_unshare)) THEN
      v_unshare := v_unshare || r.user_id::text;
    END IF;
  END LOOP;

  IF v_mb_all > 0 THEN
    INSERT INTO public.chat_call_meter AS m (month, minutes, mb) VALUES (public._chat_call_month(), 0, v_mb_all)
    ON CONFLICT (month) DO UPDATE SET mb = m.mb + EXCLUDED.mb;
  END IF;
  RETURN to_jsonb(v_unshare);
END;
$$;
REVOKE ALL ON FUNCTION public._chat_call_sweep_share(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chat_call_sweep_calls(p_lease uuid, p_calls jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  it    jsonb;
  v_key text;
  v_res jsonb;
  v_out jsonb := '{}'::jsonb;
BEGIN
  IF p_calls IS NULL OR jsonb_typeof(p_calls) <> 'array' OR jsonb_array_length(p_calls) > 1000 THEN
    RAISE EXCEPTION 'p_calls must be an array of at most 1000 calls' USING ERRCODE = '22023';
  END IF;
  PERFORM public._chat_call_assert_lease(p_lease);
  FOR it IN SELECT * FROM jsonb_array_elements(p_calls) LOOP
    v_key := COALESCE(it ->> 'call_id', '');
    BEGIN
      v_res := public.chat_call_sweep_call(
        p_lease,
        v_key::uuid,
        COALESCE((it ->> 'room_exists')::boolean, false),
        COALESCE(it -> 'participants', '[]'::jsonb));
      -- P1780: a call that runs on gets its shares counted and checked.
      IF v_res ->> 'end' IS NULL AND NOT (v_res ? 'already_ended') THEN
        v_res := v_res || jsonb_build_object('unshare',
                   public._chat_call_sweep_share(v_key::uuid, COALESCE(it -> 'participants', '[]'::jsonb)));
      END IF;
      v_out := v_out || jsonb_build_object(v_key, v_res);
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object(v_key, jsonb_build_object('error', SQLSTATE));
    END;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_call_sweep_calls(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_sweep_calls(uuid, jsonb) TO service_role;
