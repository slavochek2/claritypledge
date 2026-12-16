-- client-safe: one new column with a default (no rewrite of existing rows' meaning: every existing set reads false), and three function bodies; no argument or grant changes.
--   get_clarify_topics gains one key, press_hidden.
-- diffed against: the live self-hosted TEST definitions (pg_get_functiondef, 2026-12-07), whose latest migrations are 20261203170908_p1632_r1_review_fixes.sql
--   (_clarify_topics_store) and 20261203163133_p1632_c_existing_functions.sql (clarify_topic_pick, get_clarify_topics). Only the lines marked "decision 34" differ.
-- existing function redefined: _clarify_topics_store, clarify_topic_pick, get_clarify_topics
-- Tests: supabase/tests/p1632_choose_first.sql (A to D), src/tests/p1632-client-choose-first.test.tsx
-- P1632 decision 34 (founder, 2026-12-07): a press that finds two or more points asks "Which one do you mean?" first and drafts only the one tapped.
-- The press call already drafts one point and lists the topics in the same answer, so nothing extra is spent: the press's own draft is kept but
-- hidden (press_hidden) until its topic is tapped, which shows it with no model call; another topic is drafted by the shipped pick.
-- The three functions below are the live TEST definitions with only the marked lines added.

ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS press_hidden boolean NOT NULL DEFAULT false;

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
  IF EXISTS (SELECT 1 FROM public.clarify_sources fs WHERE fs.id = v_d.source_file_id AND fs.kind = 'file') THEN -- P1632
    v_scope := 'file'; -- P1632
  END IF; -- P1632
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
                                          press_created_at, press_id, -- P1733 r13
                                          source_id) -- P1632: the set goes when the file or pasted conversation it was made from goes
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn,
          v_d.created_at, v_d.id, -- P1632
          (SELECT fs.id FROM public.clarify_source_lines l JOIN public.clarify_sources fs ON fs.id = l.source_id WHERE l.id = ANY (v_read) ORDER BY fs.expires_at, fs.id LIMIT 1)) -- P1632; P1733 r13: the press's place in the thread, kept when its card is deleted
  RETURNING id INTO v_set;
  UPDATE public.clarify_topic_sets ts SET has_reasons = EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) e WHERE jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'reason_row_ids') = 'array') WHERE ts.id = v_set; -- P1632 r1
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
  -- P1632 decision 34: a press that found two or more points shows them as choices first, and its own draft waits until the owner taps its topic.
  -- A message press counts the points in the pressed message (it reads the chat around it too); any other press counts them all. A thread opened
  -- by a story or point button has its partner already, so it never waits.
  UPDATE public.clarify_topic_sets ts SET press_hidden = true
   WHERE ts.id = v_set AND v_d.state = 'done' AND v_d.kind = 'point'
     AND EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = v_set AND t.draft_id = v_d.id)
     AND NOT EXISTS (SELECT 1 FROM public.clarify_thread_starts st WHERE st.root_id = v_d.thread_root_id)
     AND (SELECT count(*) FROM public.clarify_topics t WHERE t.set_id = v_set AND (v_scope <> 'message' OR v_d.source_message_id = ANY (t.row_ids))) >= 2;
  RETURN v_set;
END;
$function$;

CREATE OR REPLACE FUNCTION public.clarify_topic_pick(p_topic uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_t    public.clarify_topics;
  v_s    public.clarify_topic_sets;
  v_st   text;
  v_id   uuid;
  v_conv uuid;
  v_root uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  -- P1733 r9: the rows the new draft will reference, before the sweep or the topic is locked (no lock on the read; owner checked below)
  SELECT s.mirror_conversation_id, s.thread_root_id INTO v_conv, v_root
    FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id WHERE t.id = p_topic AND s.owner_id = v_uid;
  IF v_conv IS NOT NULL THEN
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9
  END IF;
  PERFORM public._clarify_sweep(v_uid);
  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.id = p_topic FOR UPDATE;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'clarify: topic not available' USING ERRCODE = '42501';
  END IF;
  IF v_t.draft_id IS NOT NULL THEN
    IF v_s.press_hidden AND v_t.draft_id = v_s.press_draft_id THEN -- P1632 decision 34: the owner chose the press's own point: it shows now, with no model call
      UPDATE public.clarify_topic_sets ts SET press_hidden = false WHERE ts.id = v_s.id;
    END IF;
    SELECT d.state INTO v_st FROM public.clarify_drafts d WHERE d.id = v_t.draft_id;
    RETURN jsonb_build_object('status', 'open', 'draft_id', v_t.draft_id, 'state', v_st);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, topic_pick, source_file_id) -- P1733 r4; P1632
    VALUES (v_uid, v_s.mirror_conversation_id, v_s.thread_root_id, v_s.source_conversation_id, v_s.source_message_id, true, v_s.source_id) -- P1733 r4; P1632: the file or pasted conversation it reads
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  UPDATE public.clarify_topics t SET draft_id = v_id WHERE t.id = v_t.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_clarify_topics(p_thread_root uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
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
             'press_hidden', s.press_hidden, -- P1632 decision 34: the press's own draft waits for the owner's choice
             'more_state', CASE WHEN s.more_state = 'running' AND s.more_started_at < now() - interval '5 minutes' THEN 'failed' ELSE s.more_state END,
             'topics', COALESCE((
               SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label,
                                                   'quote', CASE WHEN t.quote IS NOT NULL AND EXISTS ( -- P1733 r2: only while a row the owner can read now holds it
                                                              SELECT 1 FROM jsonb_array_elements(public._clarify_cited_rows(to_jsonb(t.row_ids), v_uid) -- P1733 r2
                                                                                               || public._clarify_cited_recording_rows(to_jsonb(t.row_ids), v_uid) || public._clarify_cited_file_lines(to_jsonb(t.row_ids), v_uid)) AS r(e) -- P1733 r2; P1632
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
