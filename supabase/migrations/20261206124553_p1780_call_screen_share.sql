-- P1780: screen sharing in a call.
--
-- 1. chat_call_share_allowed: the pass carries the `screen_share` source only while the call has at most
--    _chat_call_share_max() people with the joiner counted (D3, founder 2026-12-06: 10 on the free plan).
-- 2. chat_call_seen gains the share's state per connection: which track, since when (D2: the newest share wins), and
--    up to when its data was counted.
-- 3. _chat_call_sweep_share: run by the sweep for each running call that did not end this minute. It counts 6 MB a
--    minute per share for every other connection in the call (Cost Budget; people, not who is looking, so it can only
--    count too much) into the month's meter and each watcher's own share, and names the shares that must end: the call
--    has more people than the limit (`revoke`: the right to share goes too), the picture is larger than 1280x720, or a
--    newer share started (D2). Ending a share mutes that one track; the right to share stays (review round 1).
-- 4. chat_call_sweep_calls: as before, plus `unshare` in each call's answer. The share step runs in its own
--    subtransaction, so its failure never undoes the call's own sweep (review round 1, Opus M5).
--
-- Client-safe: additive nullable columns on a table clients cannot read, and service-role-only functions.
-- diffed against: 20261124204941_p1711_room_calls_sweep_batch.sql (chat_call_sweep_calls, unchanged apart from the
-- share step).

ALTER TABLE public.chat_call_seen
  ADD COLUMN IF NOT EXISTS share_track       text,
  ADD COLUMN IF NOT EXISTS share_since       timestamptz,
  ADD COLUMN IF NOT EXISTS share_credited_at timestamptz,
  -- The last share track the sweep ended on this connection. Seen again unmuted, the page did not stop it (a modified
  -- client unmuting its own track): the right to share is taken then (security review, round 1).
  ADD COLUMN IF NOT EXISTS share_ended_track text,
  -- Shares this connection had ended for size. An honest page sends the preset size, so a second is a modified page.
  ADD COLUMN IF NOT EXISTS share_size_ends   integer NOT NULL DEFAULT 0,
  -- How many times the sweep has ended share_ended_track. Still reported after two ends: revoked (a failed mute gets
  -- one retry; a page that unmutes it again does not get a third) (security review r4, Opus r4).
  ADD COLUMN IF NOT EXISTS share_track_ends  integer NOT NULL DEFAULT 0,
  -- The last share track seen on this connection. The engine pauses an honest share by itself (the browser muted the
  -- capture for 5 s, e.g. a minimised window) and resumes the same track: it keeps its first-seen time, so it never
  -- comes back as the newest share and ends a share started meanwhile (Opus r5).
  ADD COLUMN IF NOT EXISTS share_last_track  text;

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

-- The people in this call, the asker not counted, plus the asker: everyone the sweep last saw and everyone given a pass
-- for it in the last 5 minutes (a pass lives 5 minutes), so a call that fills before its first sweep is counted too
-- (review round 1). Can count someone who never joined; then sharing is refused, never wrongly allowed.
CREATE OR REPLACE FUNCTION public.chat_call_share_allowed(p_call uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT count(DISTINCT x.user_id) FROM (
            SELECT s.user_id FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL
            UNION
            SELECT pa.user_id FROM public.chat_call_passes pa
             WHERE pa.call_id = p_call AND pa.issued_at > now() - interval '5 minutes') x
           WHERE x.user_id <> p_uid) + 1
         <= public._chat_call_share_max()
$$;
REVOKE ALL ON FUNCTION public.chat_call_share_allowed(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_call_share_allowed(uuid, uuid) TO service_role;

-- p_participants: the engine's list as the sweep sends it; a person sharing carries
-- "screen": {"track": <track sid>, "width": <int|null>, "height": <int|null>}. Runs after chat_call_sweep_call, which
-- has already marked every connection not kept as gone. Returns [{identity, track, revoke}] for each share that must
-- end; `revoke` only when the call is over the size limit.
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
  v_users   integer;
  v_newest  text;
  v_over    boolean;
  v_back    boolean;
  v_multi   boolean;
  v_size    boolean;
  v_cnt     integer;
  v_add     integer;
  v_mb      numeric;
  v_mb_all  numeric := 0;
  v_bad     boolean;
  v_unshare jsonb := '[]'::jsonb;
  v_w       numeric;
  v_h       numeric;
  v_rate    numeric := public._chat_call_share_mb_per_minute();
BEGIN
  -- 1. Each kept connection's share as the engine reports it now. A share the engine no longer reports (stopped, or a
  --    connection not listed) is cleared first, so it is neither counted nor kept as the newest.
  UPDATE public.chat_call_seen s
     SET share_last_track = share_track, share_track = NULL, share_credited_at = NULL
   WHERE s.call_id = p_call AND s.share_track IS NOT NULL
     AND (s.gone_at IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
            WHERE x ->> 'sid' = s.sid AND jsonb_typeof(x -> 'screen') = 'object' AND x -> 'screen' ->> 'track' = s.share_track));
  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) LOOP
    scr := p -> 'screen';
    IF jsonb_typeof(scr) = 'object' AND COALESCE(scr ->> 'track', '') <> '' THEN
      UPDATE public.chat_call_seen s
         SET share_track = scr ->> 'track', share_credited_at = NULL,
             share_since = CASE WHEN s.share_last_track = scr ->> 'track' AND s.share_since IS NOT NULL THEN s.share_since
                                ELSE now() END
       WHERE s.call_id = p_call AND s.sid = p ->> 'sid' AND s.gone_at IS NULL
         AND s.share_track IS DISTINCT FROM scr ->> 'track';
    END IF;
  END LOOP;

  -- Connections receive the share (the count); people decide the size limit, as the pass does (review round 1, Opus M3).
  SELECT count(*), count(DISTINCT s.user_id) INTO v_people, v_users
    FROM public.chat_call_seen s WHERE s.call_id = p_call AND s.gone_at IS NULL;
  v_over := v_users > public._chat_call_share_max();
  -- D2: the newest share wins. Two shares first seen in this run tie; the server ends neither this run and the pages
  -- decide (each stops its own on seeing a newer one), so the server never ends the newer of two close starts (Opus
  -- M1). A tie that outlives its first run is broken by the larger sid, so two shares never run on (security review).
  -- A share the sweep already ended and that came back (same track, unmuted by its page) never counts as newest.
  SELECT CASE WHEN count(*) = 1 OR max(s.share_since) < now() THEN max(s.sid) END INTO v_newest FROM public.chat_call_seen s
   WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.share_track IS NOT NULL
     AND s.share_track IS DISTINCT FROM s.share_ended_track
     AND s.share_since = (SELECT max(t.share_since) FROM public.chat_call_seen t
                           WHERE t.call_id = p_call AND t.gone_at IS NULL AND t.share_track IS NOT NULL
                             AND t.share_track IS DISTINCT FROM t.share_ended_track);

  -- 2. Count and decide, share by share.
  FOR r IN SELECT s.*, (SELECT x FROM jsonb_array_elements(COALESCE(p_participants, '[]'::jsonb)) x
                         WHERE x ->> 'sid' = s.sid LIMIT 1) -> 'screen' AS scr
             FROM public.chat_call_seen s
            WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.share_track IS NOT NULL LOOP
    -- Whole minutes since the last count, at least one on first sight, at most 5 per run (a long gap is caught up over
    -- the next runs).
    v_add := CASE WHEN r.share_credited_at IS NULL THEN 1
                  ELSE LEAST(5, floor(extract(epoch FROM now() - r.share_credited_at) / 60.0)::integer) END;
    -- Every share on the connection is counted, not only the one reported first (Gemini r4).
    -- At most 2 counted: the count is the page's own claim, and more than one share is ended and revoked this minute
    -- anyway; uncapped, a page could fill the month's meter and its watchers' shares in one run (security review r5).
    v_cnt := LEAST(2, GREATEST(1, COALESCE(CASE WHEN r.scr ->> 'count' ~ '^[0-9]{1,6}$' THEN (r.scr ->> 'count')::integer END, 1)));
    IF v_add > 0 AND v_people > 1 THEN
      v_mb := v_add * v_rate * v_cnt * (v_people - 1);
      v_mb_all := v_mb_all + v_mb;
      UPDATE public.chat_call_seen s SET mb_credited = s.mb_credited + v_add * v_rate * v_cnt
       WHERE s.call_id = p_call AND s.gone_at IS NULL AND s.sid <> r.sid;
    END IF;
    IF v_add > 0 THEN
      UPDATE public.chat_call_seen s
         SET share_credited_at = CASE WHEN r.share_credited_at IS NULL THEN now()
                                      ELSE r.share_credited_at + make_interval(mins => v_add) END
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
    -- A size that is not a number counts as none (a size the engine does not report is not checked: spec, ACCEPT).
    v_w := CASE WHEN r.scr ->> 'width' ~ '^[0-9]+(\.[0-9]+)?$' THEN (r.scr ->> 'width')::numeric END;
    v_h := CASE WHEN r.scr ->> 'height' ~ '^[0-9]+(\.[0-9]+)?$' THEN (r.scr ->> 'height')::numeric END;
    -- An ended track reported unmuted on any later run is always ended again: its mute failed, or its page unmuted it
    -- (an honest page never does: it unpublishes and starts a new track). Whether it went away in between is not asked,
    -- so a quick unmute does not escape (security review r4, Opus r4).
    v_back := r.share_track IS NOT DISTINCT FROM r.share_ended_track;
    -- More than one share on one connection: never an honest page (Gemini r3, Opus r3).
    v_multi := v_cnt > 1;
    -- The size limit in either orientation: a portrait window of 720x1280 is the same size as 1280x720 (Gemini r2).
    v_size := GREATEST(COALESCE(v_w, 0), COALESCE(v_h, 0)) > 1280 OR LEAST(COALESCE(v_w, 0), COALESCE(v_h, 0)) > 720;
    v_bad := v_over OR v_back OR v_multi OR v_size OR (v_newest IS NOT NULL AND r.sid <> v_newest);
    IF v_bad THEN
      v_unshare := v_unshare || jsonb_build_array(jsonb_build_object(
                     'identity', r.user_id::text, 'track', r.share_track,
                     'tracks', CASE WHEN jsonb_typeof(r.scr -> 'tracks') = 'array' THEN r.scr -> 'tracks' ELSE '[]'::jsonb END,
                     -- The same track still there after two ends; a second size end on a NEW track (a page republishing
                     -- past the limit; a failed mute of one oversize track is not counted twice: Gemini r4).
                     'revoke', v_over OR v_multi OR (v_back AND r.share_track_ends >= 2)
                               OR (v_size AND NOT v_back AND r.share_size_ends >= 1)));
      UPDATE public.chat_call_seen s
         SET share_ended_track = r.share_track,
             share_track_ends = CASE WHEN v_back THEN s.share_track_ends + 1 ELSE 1 END,
             share_size_ends = s.share_size_ends + CASE WHEN v_size AND NOT v_back THEN 1 ELSE 0 END
       WHERE s.call_id = p_call AND s.sid = r.sid;
    END IF;
  END LOOP;

  IF v_mb_all > 0 THEN
    INSERT INTO public.chat_call_meter AS m (month, minutes, mb) VALUES (public._chat_call_month(), 0, v_mb_all)
    ON CONFLICT (month) DO UPDATE SET mb = m.mb + EXCLUDED.mb;
  END IF;
  RETURN v_unshare;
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
        BEGIN
          v_res := v_res || jsonb_build_object('unshare',
                     public._chat_call_sweep_share(v_key::uuid, COALESCE(it -> 'participants', '[]'::jsonb)));
        EXCEPTION WHEN OTHERS THEN
          v_res := v_res || jsonb_build_object('share_error', SQLSTATE);
        END;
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
