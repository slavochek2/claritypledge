-- P1733 fix round 13: a topic set remembers its press's place in the thread, and get_clarify_topics orders sets by it (Opus r14 F1).
-- client-safe: get_clarify_topics keeps its signature, return shape, security, search_path and grants; _clarify_topics_store likewise. Two columns are
-- added to clarify_topic_sets (service-only table: no client grant) and backfilled.
--
-- diffed against:
--   _clarify_topics_store: 20261127060504_p1733_fix_round_4.sql (only the INSERT, marked P1733 r13)
--   get_clarify_topics:    20261127085554_p1733_fix_round_12.sql (the WHERE clause and the ORDER BY, marked P1733 r13)
--
-- Rounds 11 and 12 used the set's own created_at when its press card was gone, and to compare two sets. That is the time the press COMPLETED. A retried
-- press keeps its row and its created_at (clarify_retry re-queues the same draft), so an older press retried after a newer press stores a set later than
-- the newer press's set: round 12 then hid the newer set behind it, and with the older card deleted round 11 showed the older list as the newest.
-- The press's created_at and id are now copied onto the set, and both the press check and the set check compare by them. Presses of one owner cannot be
-- created out of order: a press waits for the owner's lock and refuses while another draft is queued or running (clarify_drafts_one_active).
--
-- Still open (P1733 Known limitations): a newer press that stored no set hides the older list only while its card exists.

ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS press_created_at timestamptz;
ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS press_id uuid;
-- existing sets: from the press while it exists; a set whose press is gone falls back to its own row (the best value left)
UPDATE public.clarify_topic_sets s
   SET press_created_at = COALESCE((SELECT d.created_at FROM public.clarify_drafts d WHERE d.id = s.press_draft_id), s.created_at),
       press_id         = COALESCE(s.press_draft_id, s.id)
 WHERE s.press_created_at IS NULL OR s.press_id IS NULL;
ALTER TABLE public.clarify_topic_sets ALTER COLUMN press_created_at SET NOT NULL;
ALTER TABLE public.clarify_topic_sets ALTER COLUMN press_id SET NOT NULL;
COMMENT ON COLUMN public.clarify_topic_sets.press_created_at IS 'P1733: created_at of the press that stored this set, copied (not a foreign key) so it survives the press card being deleted.';
COMMENT ON COLUMN public.clarify_topic_sets.press_id IS 'P1733: id of the press that stored this set, copied (not a foreign key); the tiebreak after press_created_at.';

CREATE OR REPLACE FUNCTION public._clarify_topics_store(p_draft uuid, p_run uuid, p_topics jsonb, p_kept uuid[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_scope  text;
  v_room   uuid;
  v_read   uuid[];
  v_start  timestamptz;
  v_oldest timestamptz;
  v_newest timestamptz;
  v_seat   uuid;
  v_since  timestamptz;
  v_pm     integer;
  v_pn     integer;
  v_set    uuid;
  v_cited  uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR NOT v_d.is_press OR v_d.spend_id IS DISTINCT FROM p_run OR v_d.state NOT IN ('done', 'refused') THEN
    RETURN NULL;
  END IF;
  IF p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' OR jsonb_array_length(p_topics) = 0 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_topic_sets s WHERE s.press_draft_id = p_draft) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(t.scope, 'message'), t.recording_room_id INTO v_scope, v_room FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id;
  v_scope := COALESCE(v_scope, 'message');
  v_read := CASE WHEN p_kept IS NULL THEN v_d.sent_ids ELSE ARRAY(SELECT u FROM unnest(v_d.sent_ids) u WHERE u = ANY (p_kept)) END;
  IF COALESCE(cardinality(v_read), 0) = 0 THEN
    RETURN NULL;
  END IF;

  -- the partial-read line (spec Solution 6): only where older lines existed and were not read. It may over-report (an older line the press would not have read
  -- anyway), never under-report; the sentence stays true either way ("Read the last ~N minutes." / "Read the latest N messages.").
  IF v_scope = 'recording' THEN
    IF v_room IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT min(x.spoken_at) INTO v_start FROM public.transcribe_messages x WHERE x.room_id = v_room;
    SELECT min(x.spoken_at), max(x.spoken_at) INTO v_oldest, v_newest FROM public.transcribe_messages x WHERE x.id = ANY (v_read);
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_room AND m.profile_id = v_d.owner_id;
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.transcribe_messages x
          WHERE x.room_id = v_room AND x.spoken_at < v_oldest AND NULLIF(btrim(x.text), '') IS NOT NULL
            AND ((v_d.rec_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_d.rec_round_id AND x.dest_table_no = v_d.rec_table_no)
                 OR (v_d.rec_kind = 'own' AND x.member_id = v_seat)
                 OR v_d.rec_kind = 'room')) THEN
      v_pm := GREATEST(1, ceil(extract(epoch FROM (v_newest - v_oldest)) / 60))::integer;
    END IF;
  ELSIF v_scope IN ('chat', 'thread', 'message') THEN -- P1733 r4: a message press reads its surrounding chat too, and the trim can drop it
    SELECT min(m.created_at) INTO v_oldest FROM public.chat_messages m WHERE m.id = ANY (v_read);
    v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.chat_messages x
          WHERE x.conversation_id = v_d.source_conversation_id AND x.kind = 'message' AND x.deleted_at IS NULL
            AND x.created_at < v_oldest AND (v_since IS NULL OR x.created_at >= v_since)) THEN
      v_pn := cardinality(v_read);
    END IF;
  END IF;

  INSERT INTO public.clarify_topic_sets (owner_id, thread_root_id, press_draft_id, mirror_conversation_id, source_conversation_id, source_message_id, scope,
                                          room_id, rec_start, read_ids, derived_refs, partial_minutes, partial_messages,
                                          press_created_at, press_id) -- P1733 r13
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn,
          v_d.created_at, v_d.id) -- P1733 r13: the press's place in the thread, kept when its card is deleted
  RETURNING id INTO v_set;
  PERFORM public._clarify_topics_add(v_set, p_topics, 0, CASE WHEN v_d.state = 'done' THEN v_d.id END);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = v_set) THEN
    DELETE FROM public.clarify_topic_sets s WHERE s.id = v_set; -- the set this call just made, empty
    RETURN NULL;
  END IF;
  -- the drafted point is one of the topics: when the model marked none, it is the topic that shares the most rows with the draft's cited lines
  IF v_d.state = 'done' AND NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.draft_id = v_d.id) THEN
    v_cited := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_d.cited -> 'a', '[]'::jsonb) || COALESCE(v_d.cited -> 'b', '[]'::jsonb)) e);
    UPDATE public.clarify_topics t SET draft_id = v_d.id
     WHERE t.id = (SELECT c.id FROM public.clarify_topics c
                    WHERE c.set_id = v_set AND c.row_ids && v_cited
                    ORDER BY (SELECT count(*) FROM unnest(c.row_ids) u WHERE u = ANY (v_cited)) DESC, c.position
                    LIMIT 1);
  END IF;
  RETURN v_set;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_store(uuid, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_clarify_topics(p_thread_root uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', s.id,
             'press_draft_id', s.press_draft_id,
             'scope', s.scope,
             'created_at', s.created_at,
             'partial_minutes', s.partial_minutes,
             'partial_messages', s.partial_messages,
             'more_runs', s.more_runs,
             -- a run nobody finished within the window reads as failed; the next press settles it (_clarify_topics_sweep)
             'more_state', CASE WHEN s.more_state = 'running' AND s.more_started_at < now() - interval '5 minutes' THEN 'failed' ELSE s.more_state END,
             'topics', COALESCE((
               SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label,
                                                   'quote', CASE WHEN t.quote IS NOT NULL AND EXISTS ( -- P1733 r2: only while a row the owner can read now holds it
                                                              SELECT 1 FROM jsonb_array_elements(public._clarify_cited_rows(to_jsonb(t.row_ids), v_uid) -- P1733 r2
                                                                                               || public._clarify_cited_recording_rows(to_jsonb(t.row_ids), v_uid)) AS r(e) -- P1733 r2
                                                               WHERE strpos(r.e ->> 'text', t.quote) > 0) THEN t.quote END, -- P1733 r2
                                                   'anchor_minute', t.anchor_minute, 'run', t.run,
                                                   'draft_id', t.draft_id, 'draft_state', d.state) ORDER BY t.position)
                 FROM public.clarify_topics t LEFT JOIN public.clarify_drafts d ON d.id = t.draft_id
                WHERE t.set_id = s.id), '[]'::jsonb))
           ORDER BY s.press_created_at, s.press_id) -- P1733 r13
      FROM public.clarify_topic_sets s
     WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid
       -- P1733 r10: only the thread's newest press may show its set; a newer press, whatever its outcome, hides the older list.
       -- P1733 r13: compared by the press's own place (press_created_at, press_id), copied onto the set when it was stored, so a deleted press card or a
       -- retried press (same row, same created_at, a later set) does not change which list is the newest
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts n -- P1733 r13
                        WHERE n.thread_root_id = s.thread_root_id AND n.owner_id = s.owner_id AND n.is_press -- P1733 r13
                          AND (n.created_at, n.id) > (s.press_created_at, s.press_id)) -- P1733 r13
       AND NOT EXISTS (SELECT 1 FROM public.clarify_topic_sets o -- P1733 r13: a newer press's set, also after that press's card was deleted
                        WHERE o.thread_root_id = s.thread_root_id AND o.owner_id = s.owner_id -- P1733 r13
                          AND (o.press_created_at, o.press_id) > (s.press_created_at, s.press_id))), '[]'::jsonb); -- P1733 r12
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;
