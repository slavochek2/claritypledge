-- Migration: P1861 - a finished session posts its live text when the microphones are already separate
-- Spec: features/p1861_skip_transcript_cleanup_when_mics_are_separate.md
-- Guaranteed by: e2e/integration/p1861-live-text-route.spec.ts (grants, the ledger, the route decision, the posting fence, what
--   each person's history shows, the waiting state), services/transcribe-room-batch/tests/test_live_route.py (the decision itself)
--
-- diffed against:
--   20261104100000_p1604_review_fixes.sql (post_clean_round): one new argument p_route and the block "P1861" that refuses the
--     route the job was not saved for. Nothing else changed.
--   20261104110000_p1604_transcription_states.sql (get_my_room_transcription_states) and
--   20261125104835_p1722_solo_clarify_in_the_mirror.sql (get_chat_transcription_processing): one new last column, preparing.
--
-- What this adds:
--   1. transcribe_live_pieces: one row per live piece the server received and handled. Numbers and codes only, never text. The
--      worker reads it to know whether any piece of a microphone was lost and whether its last one arrived. A piece that failed
--      leaves no row, so it reads as a gap. No row at all means "not known", which is treated as not complete.
--   2. transcribe_round_clean_jobs.route / route_reason / route_stats: which way the job went and why. Saved by
--      decide_clean_route BEFORE anything is posted; a retry is told the saved route. A saved cleanup stays one. A saved live
--      route may still become the cleanup while nothing is posted, so a rollback or the switch never strands a session.
--   3. transcribe_channel_posting.live_route_enabled: the switch. Ships FALSE: every job then takes the cleanup, as before.
--   4. post_clean_round refuses to add one route's text beside the other's, so a retry (or a worker from before this change)
--      never posts a session twice.
--   5. both state reads say whether the route is still undecided, so the screen can say "preparing" instead of "cleaning up".
--
-- client-safe: the ledger is written by transcribe-slice with the service role; a client reads the two state functions by column
--   name, so one from before this change ignores the new column. The old worker calls post_clean_round with five arguments, which
--   the default keeps working. Apply before deploying transcribe-slice and the worker.

-- ── 1. The ledger of live pieces ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.transcribe_live_pieces (
  member_id   uuid        NOT NULL REFERENCES public.transcribe_room_members(id) ON DELETE CASCADE,
  -- one recorder start. Every mute, pause, reload or microphone change starts a new run, numbered from 0 again (P1802).
  run_id      uuid        NOT NULL,
  sequence    integer     NOT NULL CHECK (sequence >= 0),
  -- how much audio this run had recorded at the END of the piece, counted in samples on the device
  end_ms      integer     NOT NULL CHECK (end_ms >= 0),
  -- the length of the audio sent, read from the WAV itself on the server (0 for the closing note that carries no audio)
  audio_ms    integer     NOT NULL CHECK (audio_ms >= 0),
  is_last     boolean     NOT NULL DEFAULT false,
  outcome     text        NOT NULL CHECK (outcome IN ('stored', 'silent', 'duplicate', 'end')),
  -- the stored line, for a 'stored' piece. A line deleted later leaves NULL, which reads as a lost piece.
  message_id  uuid        REFERENCES public.transcribe_messages(id) ON DELETE SET NULL,
  -- when the piece's audio had ended, at the latest: the request's arrival, before it was transcribed, less the time the device
  -- says the piece had waited to be sent
  received_at timestamptz NOT NULL,
  PRIMARY KEY (member_id, run_id, sequence)
);
-- the foreign key's own lookups (a deleted line)
CREATE INDEX IF NOT EXISTS transcribe_live_pieces_message ON public.transcribe_live_pieces (message_id) WHERE message_id IS NOT NULL;

ALTER TABLE public.transcribe_live_pieces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.transcribe_live_pieces FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.transcribe_live_pieces TO service_role;
COMMENT ON TABLE public.transcribe_live_pieces IS
  'P1861: one row per live transcription piece the server handled (silent ones included). Numbers and codes only, never text. '
  'Service role only. A gap in a run''s sequence is a lost piece; a run with no is_last row never said it had finished.';

-- ── 2. The route, on the job ────────────────────────────────────────────────
ALTER TABLE public.transcribe_round_clean_jobs
  ADD COLUMN IF NOT EXISTS route text CHECK (route IN ('live', 'cleanup')),
  ADD COLUMN IF NOT EXISTS route_reason text,
  ADD COLUMN IF NOT EXISTS route_stats jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.transcribe_round_clean_jobs.route IS
  'P1861: live (the live text was posted as it is) or cleanup. NULL until decided. Set by decide_clean_route; never changes once text is posted.';
COMMENT ON COLUMN public.transcribe_round_clean_jobs.route_reason IS
  'P1861: a short code for why (separate, switched_off, rounds, overlap, late_join, lost_piece, no_answer, script, no_words, check_error, ...).';
COMMENT ON COLUMN public.transcribe_round_clean_jobs.route_stats IS
  'P1861: the numbers behind the route (overlap per microphone in percent, pieces, seconds). Never text.';

-- ── 3. The switch ───────────────────────────────────────────────────────────
ALTER TABLE public.transcribe_channel_posting ADD COLUMN IF NOT EXISTS live_route_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.transcribe_channel_posting.live_route_enabled IS
  'P1861: may a finished session post its live text instead of being cleaned? Off until both Decision Criteria pass.';

-- ── 4. Helpers ──────────────────────────────────────────────────────────────
-- A host's reset deletes the rounds, so counting rounds alone would miss an event that had them (P1699).
CREATE FUNCTION public._transcribe_event_had_rounds(p_event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_event IS NOT NULL
     AND (EXISTS (SELECT 1 FROM public.event_rounds er WHERE er.event_id = p_event)
          OR EXISTS (SELECT 1 FROM public.event_round_resets x WHERE x.event_id = p_event));
$$;
REVOKE ALL ON FUNCTION public._transcribe_event_had_rounds(uuid) FROM PUBLIC, anon, authenticated;

-- ── 5. The decision, saved once ─────────────────────────────────────────────
CREATE FUNCTION public.decide_clean_route(p_job_id uuid, p_attempt integer, p_route text, p_reason text,
  p_stats jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job    public.transcribe_round_clean_jobs;
  v_route  text := p_route;
  v_reason text := p_reason;
  v_posted boolean;
BEGIN
  SELECT j.* INTO v_job FROM public.transcribe_round_clean_jobs j WHERE j.id = p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.attempts IS DISTINCT FROM p_attempt THEN
    RAISE EXCEPTION 'clean route: stale or unclaimed job' USING ERRCODE = '22023';
  END IF;
  IF p_route IS NULL OR p_route NOT IN ('live', 'cleanup') OR p_reason IS NULL OR p_reason !~ '^[a-z_]{1,40}$' THEN
    RAISE EXCEPTION 'clean route: bad route or reason' USING ERRCODE = '22023';
  END IF;
  -- numbers and codes only: a string value anywhere in the record is refused, so no words can end up in it
  IF p_stats IS NULL OR jsonb_typeof(p_stats) <> 'object' OR length(p_stats::text) > 4000
     OR jsonb_path_exists(p_stats, 'lax $.** ? (@.type() == "string")') THEN
    RAISE EXCEPTION 'clean route: the record may hold numbers only' USING ERRCODE = '22023';
  END IF;
  v_posted := EXISTS (SELECT 1 FROM public.transcribe_clean_texts t WHERE t.job_id = p_job_id)
           OR EXISTS (SELECT 1 FROM public.transcribe_round_clean_posts p WHERE p.job_id = p_job_id);

  IF v_job.route IS NULL OR (v_job.route = 'live' AND NOT v_posted) THEN
    -- Everything the database itself knows is checked here, under the job's lock. Any doubt is the cleanup.
    IF v_route = 'live' THEN
      IF NOT COALESCE((SELECT p.live_route_enabled FROM public.transcribe_channel_posting p WHERE p.singleton), false) THEN
        v_route := 'cleanup'; v_reason := 'switched_off';
      ELSIF v_job.kind <> 'room' OR v_job.place NOT IN ('session', 'end') OR public._transcribe_event_had_rounds(v_job.event_id) THEN
        v_route := 'cleanup'; v_reason := 'rounds';
      ELSIF v_posted THEN
        -- an attempt made before routes were recorded has already posted cleaned text
        v_route := 'cleanup'; v_reason := 'already_posted';
      END IF;
    END IF;
    UPDATE public.transcribe_round_clean_jobs j
       SET route = v_route, route_reason = v_reason, updated_at = now(),
           route_stats = CASE WHEN p_stats = '{}'::jsonb AND v_route = 'live' THEN j.route_stats ELSE p_stats END
     WHERE j.id = p_job_id;
  ELSE
    v_route := v_job.route; v_reason := v_job.route_reason;
  END IF;
  RETURN jsonb_build_object('route', v_route, 'reason', v_reason, 'posted', v_posted);
END;
$$;
COMMENT ON FUNCTION public.decide_clean_route(uuid, integer, text, text, jsonb) IS
  'P1861: saves which route a claimed job takes, before anything is posted, and returns the route to follow and whether '
  'text is already posted. A saved cleanup, or a route whose text is posted, never changes; a saved live route with nothing posted may '
  'still become the cleanup. Service role only.';
REVOKE ALL ON FUNCTION public.decide_clean_route(uuid, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_clean_route(uuid, integer, text, text, jsonb) TO service_role;

-- ── 6. The post, fenced on the saved route ──────────────────────────────────
-- Dropped first: the same name with one more defaulted argument would be a second function, and a five-argument call ambiguous.
DROP FUNCTION IF EXISTS public.post_clean_round(uuid, integer, jsonb, boolean, uuid[]);
CREATE FUNCTION public.post_clean_round(p_job_id uuid, p_attempt integer, p_items jsonb, p_partial boolean DEFAULT false,
  p_incomplete uuid[] DEFAULT '{}', p_route text DEFAULT 'cleanup')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job    public.transcribe_round_clean_jobs;
  v_p      uuid;
  v_i      record;
  v_n      integer := 0;
  v_thread uuid;
BEGIN
  SELECT j.* INTO v_job FROM public.transcribe_round_clean_jobs j WHERE j.id = p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status <> 'processing' OR v_job.attempts IS DISTINCT FROM p_attempt THEN
    RAISE EXCEPTION 'clean post: stale or unclaimed job' USING ERRCODE = '22023';
  END IF;
  IF NOT public._transcribe_clean_enabled() THEN
    RAISE EXCEPTION 'clean post: posting is switched off' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'clean post: items must be an array' USING ERRCODE = '22023';
  END IF;

  -- P1861: one session posts by one route. A caller that does not say which is a cleanup (a worker from before this change). It may
  -- take over a saved live route that has posted nothing: refusing would leave the session without a transcript for good.
  IF p_route IS NULL OR p_route NOT IN ('live', 'cleanup') OR (v_job.route IS NULL AND p_route = 'live')
     OR (v_job.route = 'cleanup' AND p_route = 'live')
     OR (v_job.route = 'live' AND p_route = 'cleanup'
         AND (EXISTS (SELECT 1 FROM public.transcribe_clean_texts t WHERE t.job_id = p_job_id)
              OR EXISTS (SELECT 1 FROM public.transcribe_round_clean_posts p WHERE p.job_id = p_job_id))) THEN
    RAISE EXCEPTION 'clean post: this job is saved for the other route' USING ERRCODE = '22023';
  END IF;
  IF v_job.route IS DISTINCT FROM p_route THEN
    UPDATE public.transcribe_round_clean_jobs j SET route = 'cleanup', route_reason = 'not_recorded', route_stats = '{}'::jsonb WHERE j.id = p_job_id;
  END IF;

  -- all speaker locks first, in profile-id order (see LOCK ORDER in 20261101140000)
  FOR v_p IN
    SELECT DISTINCT m.profile_id
      FROM jsonb_array_elements(p_items) it
      JOIN public.transcribe_room_members m ON m.id = (it ->> 'member_id')::uuid
     WHERE m.profile_id IS NOT NULL
     ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('p1592:speaker:' || v_p::text, 0));
  END LOOP;

  -- P1604 decision 4: named before any line is posted, so a session root made below carries the mark.
  -- A UNION with what an earlier attempt stored: a retry that names nobody must not wipe the set.
  UPDATE public.transcribe_round_clean_jobs j
     SET incomplete_member_ids = COALESCE((SELECT array_agg(DISTINCT x ORDER BY x)
                                             FROM unnest(j.incomplete_member_ids || COALESCE(p_incomplete, '{}')) x), '{}')
   WHERE j.id = p_job_id
  RETURNING j.incomplete_member_ids INTO v_job.incomplete_member_ids;

  -- P1604 Decision 7: the cleaned text is kept per job for session history, whether or not a line reaches a chat. Only
  -- speakers in the job's seat snapshot; idempotent per (job, speaker, chunk) like the posts.
  INSERT INTO public.transcribe_clean_texts (job_id, member_id, chunk_ms, text)
  SELECT p_job_id, (it ->> 'member_id')::uuid, (it ->> 'chunk_ms')::bigint, btrim(it ->> 'text')
    FROM jsonb_array_elements(p_items) it
   WHERE btrim(COALESCE(it ->> 'text', '')) <> ''
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_job.seats) s WHERE s ->> 'member_id' = it ->> 'member_id')
  ON CONFLICT (job_id, member_id, chunk_ms) DO NOTHING;

  FOR v_i IN
    SELECT (it ->> 'member_id')::uuid AS member_id, (it ->> 'chunk_ms')::bigint AS chunk_ms, it ->> 'text' AS txt
      FROM jsonb_array_elements(p_items) it
     ORDER BY (it ->> 'chunk_ms')::bigint, (it ->> 'member_id')
  LOOP
    IF public._post_clean_round_item(p_job_id, v_i.member_id, v_i.chunk_ms, v_i.txt) IS NOT NULL THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;

  -- A retry names someone the first attempt did not: the session root made then gets the mark too.
  IF cardinality(v_job.incomplete_member_ids) > 0 AND v_job.room_id IS NOT NULL THEN
    UPDATE public.chat_messages m SET body = m.body || '|i'
     WHERE m.id = (SELECT t.root_message_id FROM public.transcribe_session_threads t WHERE t.room_id = v_job.room_id)
       AND m.body LIKE 'session|%' AND m.body NOT LIKE '%|i';
  END IF;

  -- The note commits with the text. A retry that posts nothing new still lands here.
  IF p_partial AND v_job.kind = 'round' THEN
    SELECT t.id INTO v_thread FROM public.chat_round_threads t
     WHERE t.round_id = v_job.round_id AND t.table_no = v_job.table_no;
    IF v_thread IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('p1592:thread:' || v_job.round_id::text || ':' || v_job.table_no::text, 0));
      UPDATE public.chat_round_threads SET audio_missing = true WHERE id = v_thread;
      PERFORM public._transcribe_retitle_thread(v_thread);
    END IF;
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.post_clean_round(uuid, integer, jsonb, boolean, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_clean_round(uuid, integer, jsonb, boolean, uuid[], text) TO service_role;

-- ── 7. "Preparing" until the cleanup is chosen ──────────────────────────────
-- True only while the room's own job is open, the switch is on, and it can still be posted as it is. With the switch off this
-- is always false, so the screen says what it says today.
CREATE FUNCTION public._transcribe_room_preparing(p_room uuid, p_profile uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT p.live_route_enabled FROM public.transcribe_channel_posting p WHERE p.singleton), false)
     AND EXISTS (
       SELECT 1 FROM public.transcribe_round_clean_jobs j
         JOIN public.transcribe_room_members m ON m.room_id = p_room AND m.profile_id = p_profile
        WHERE j.kind = 'room' AND j.room_id = p_room AND j.place IN ('session', 'end')
          AND j.status IN ('pending', 'processing')
          AND j.route IS DISTINCT FROM 'cleanup'
          AND NOT public._transcribe_event_had_rounds(j.event_id)
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(j.seats) s WHERE s ->> 'member_id' = m.id::text));
$$;
REVOKE ALL ON FUNCTION public._transcribe_room_preparing(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A changed return type needs DROP + CREATE; the grants and comments are set again.
DROP FUNCTION IF EXISTS public.get_my_room_transcription_states(uuid[]);
CREATE FUNCTION public.get_my_room_transcription_states(p_room_ids uuid[])
RETURNS TABLE (room_id uuid, state text, chat_name text, preparing boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.room_id, s.state, s.chat_name, s.state = 'processing' AND public._transcribe_room_preparing(s.room_id, auth.uid())
    FROM (SELECT r.id AS room_id,
                 public._transcribe_room_state(r.id, auth.uid()) AS state,
                 public._transcribe_chat_name(r.conversation_id, r.event_id, auth.uid()) AS chat_name
            FROM public.transcribe_rooms r
           WHERE auth.uid() IS NOT NULL
             AND r.id = ANY (p_room_ids)
             AND EXISTS (SELECT 1 FROM public.transcribe_room_members m WHERE m.room_id = r.id AND m.profile_id = auth.uid())) s;
$$;
COMMENT ON FUNCTION public.get_my_room_transcription_states(uuid[]) IS
  'P1604: for each of the caller''s OWN rooms in the list: processing | ready | failed | none, derived from the clean and older-pass '
  'jobs and the text that exists, and the chat''s name. Rooms the caller was not in are not returned. P1861: preparing is true '
  'while a processing room''s route is not chosen yet (it may still post its live text).';
REVOKE ALL ON FUNCTION public.get_my_room_transcription_states(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_room_transcription_states(uuid[]) TO authenticated;

DROP FUNCTION IF EXISTS public.get_chat_transcription_processing(uuid);
CREATE FUNCTION public.get_chat_transcription_processing(p_conversation_id uuid)
 RETURNS TABLE(room_id uuid, state text, ended_at timestamp with time zone, preparing boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH mine AS (
    SELECT r.id AS room_id, r.ended_at, public._transcribe_room_state(r.id, auth.uid()) AS state
      FROM public.transcribe_rooms r
      JOIN public.chat_conversations c ON c.id = p_conversation_id -- P1722: the Mirror is no longer left out (the access check below limits it to its owner)
     WHERE auth.uid() IS NOT NULL
       AND public._chat_access_since(c.id, auth.uid()) IS NOT NULL
       AND (r.conversation_id = c.id OR (c.event_id IS NOT NULL AND r.event_id = c.event_id))
       AND r.ended_at IS NOT NULL AND r.ended_at > now() - interval '24 hours'
       AND EXISTS (SELECT 1 FROM public.transcribe_room_members m WHERE m.room_id = r.id AND m.profile_id = auth.uid())
  )
  SELECT s.room_id, s.state, s.ended_at, s.state = 'processing' AND public._transcribe_room_preparing(s.room_id, auth.uid())
    FROM mine s
   -- processing: always (the thread has not arrived). failed: only the NEWEST session's; an older failure behind a newer
   -- success is history, not news.
   WHERE s.state = 'processing'
      OR (s.state = 'failed' AND s.ended_at = (SELECT max(t.ended_at) FROM mine t))
   ORDER BY s.ended_at DESC;
$function$;
COMMENT ON FUNCTION public.get_chat_transcription_processing(uuid) IS
  'P1604: the caller''s own sessions in this chat, ended in the last 24 hours, whose transcript is still processing, and the newest '
  'if it failed. Nothing for a chat the caller cannot read or a room they were not in. P1861: preparing is true while a '
  'processing session''s route is not chosen yet.';
REVOKE ALL ON FUNCTION public.get_chat_transcription_processing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_transcription_processing(uuid) TO authenticated;

-- ── 8. Prove the grants ─────────────────────────────────────────────────────
DO $check$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._transcribe_event_had_rounds(uuid)', 'public._transcribe_room_preparing(uuid, uuid)',
    'public.decide_clean_route(uuid, integer, text, text, jsonb)', 'public.post_clean_round(uuid, integer, jsonb, boolean, uuid[], text)']
  LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1861: % is client-callable', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.get_my_room_transcription_states(uuid[])', 'public.get_chat_transcription_processing(uuid)']
  LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1861: client grants on % are wrong', v_fn;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.transcribe_live_pieces', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('authenticated', 'public.transcribe_live_pieces', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'P1861: transcribe_live_pieces is client-readable or writable';
  END IF;
END
$check$;
