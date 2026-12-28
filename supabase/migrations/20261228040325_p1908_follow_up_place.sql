-- P1908: Clarify's follow-up reads the room of the draft it is about, also after the card of its press is deleted.
-- Before, whether rooms matter was decided from the newest press left. With the room's press deleted that can be one from
-- before the rooms opened: a follow-up on a topic picked in the room then read the main call's words. With no press left it
-- was refused, though the topic set still knew the place.
-- Also: a recording started up to 2 minutes after the rooms closed (was 1) still counts as one with rooms, the time a page
-- can linger in its room (_clarify_lines_in_place uses the same).
-- Diffed against: 20261227084700 (both functions).
-- existing function redefined: _clarify_begin_recording, _clarify_has_places
-- Rollback: re-run both definitions from that file.
-- client-safe: same signatures, answers and grants.

CREATE OR REPLACE FUNCTION public._clarify_has_places(p_room uuid, p_place uuid, p_until timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_place IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.transcribe_rooms t, LATERAL public._chat_breakout_spans(t.conversation_id) s
     WHERE t.id = p_room AND s.b > t.created_at - interval '2 minutes' AND s.a < p_until);
$$;
REVOKE ALL ON FUNCTION public._clarify_has_places(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_begin_recording(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- the same budget as _clarify_begin: 100,000 characters of conversation, 2,000 rows
  c_chars       constant integer := 100000;
  c_rows        constant integer := 2000;
  v_d           public.clarify_drafts;
  v_f           public.clarify_drafts;
  v_room        uuid;
  v_kind        text;
  v_round       uuid;
  v_table       integer;
  v_until       timestamptz;
  v_since       timestamptz;
  v_seat        uuid;
  v_event       boolean;
  v_ids         uuid[];
  v_locked      uuid[];
  v_src_id      uuid;
  v_src_text    text;
  v_refs        text[];
  v_spend       uuid;
  v_usd         numeric;
  v_source      jsonb;
  v_chat        jsonb;
  v_already     jsonb;
  v_owner_msgs  jsonb;
  v_latest      text;
  v_latest_id   uuid;
  v_place       uuid;     -- P1908: the breakout room whose words are read; NULL: the main call
  v_rooms       boolean;  -- P1908
  v_about       uuid;     -- P1908: the draft a follow-up is about
  v_ap          uuid;     -- P1908: where that draft's words were spoken; NULL: the main call
  v_at          timestamptz;  -- P1908
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  -- the recording and its read set: this draft's own, else the thread's oldest draft that has one (a follow-up draft is inserted without them)
  SELECT t.recording_room_id INTO v_room FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id AND t.scope = 'recording';
  v_kind := v_d.rec_kind; v_round := v_d.rec_round_id; v_table := v_d.rec_table_no; v_until := v_d.rec_until; v_place := v_d.rec_breakout_id;
  IF v_kind IS NULL THEN
    SELECT f.* INTO v_f FROM public.clarify_drafts f
     WHERE f.thread_root_id = v_d.thread_root_id AND f.owner_id = v_d.owner_id AND f.rec_kind IS NOT NULL AND f.rec_until IS NOT NULL
     ORDER BY f.created_at DESC, f.id DESC LIMIT 1; -- P1631 recording fixes: the NEWEST press's read set, not the first press's
    IF FOUND THEN
      v_kind := v_f.rec_kind; v_round := v_f.rec_round_id; v_table := v_f.rec_table_no; v_until := v_f.rec_until; v_place := v_f.rec_breakout_id;
    END IF;
  END IF;
  -- P1908: a follow-up reads the place and up to the cutoff of the draft it is about (named, or the newest). That draft is looked up first: the card
  -- of its press may be deleted, and the newest press left may be of another place, or from before the rooms.
  IF v_d.rec_kind IS NULL THEN
    SELECT about.id, q.place, q.until INTO v_about, v_ap, v_at FROM (
      SELECT d3.id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id
       WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id
       ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1) about
      LEFT JOIN LATERAL public._clarify_place_of(about.id) q ON true;
  END IF;
  v_rooms := public._clarify_has_places(v_room, v_place, v_until) OR (v_at IS NOT NULL AND public._clarify_has_places(v_room, v_ap, v_at)); -- P1908
  IF v_rooms AND v_d.rec_kind IS NULL THEN
    IF v_about IS NULL THEN
      v_place := v_f.rec_breakout_id; -- nothing drafted yet: the newest press's
    ELSE
      v_place := v_ap;
      v_until := v_at; -- the cutoff of the same press; NULL when its place is not known, which is refused below
      -- no press is left to say how the recording is read: outside an event it is always read whole
      IF v_kind IS NULL AND NOT EXISTS (SELECT 1 FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id AND c.kind = 'event') THEN
        v_kind := 'room';
      END IF;
    END IF;
  END IF;
  IF v_room IS NULL OR v_kind IS NULL OR v_until IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  -- the owner still holds the seat and still reads the chat
  v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
  SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_room AND m.profile_id = v_d.owner_id;
  IF v_since IS NULL OR v_seat IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'no_access', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE((SELECT c.kind = 'event' FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id), false) INTO v_event;

  -- the lines: newest first within the budget; round: that table of that round; own: this seat's lines; room: every line of the room
  v_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(least(char_length(x.text), 4000)) OVER (ORDER BY x.spoken_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.transcribe_messages x
         WHERE x.room_id = v_room AND x.spoken_at <= v_until AND NULLIF(btrim(x.text), '') IS NOT NULL
           AND ((v_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_round AND x.dest_table_no = v_table)
                OR (v_kind = 'own' AND x.member_id = v_seat)
                OR v_kind = 'room')
           AND (NOT v_rooms OR x.id IN (SELECT l.id FROM public._clarify_lines_in_place(v_room, v_place, v_until) l(id))) -- P1908
         ORDER BY x.spoken_at DESC, x.id DESC LIMIT c_rows) s
       WHERE COALESCE(s.before, 0) < c_chars);

  -- one lock pass, FOR SHARE SKIP LOCKED (see _clarify_begin): a row an erase holds is never read, never sent, and absent from derived_refs
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
    SELECT m.id FROM public.transcribe_messages m
     WHERE m.id = ANY (v_ids)
     ORDER BY m.spoken_at, m.id FOR SHARE SKIP LOCKED) q;
  IF COALESCE(array_length(v_ids, 1), 0) = 0 THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF COALESCE(array_length(v_locked, 1), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;

  -- the newest line is the pressed row; the rest is the surrounding chat, oldest first. No names anywhere.
  SELECT x.id, x.text INTO v_src_id, v_src_text FROM public.transcribe_messages x
   WHERE x.id = ANY (v_locked) ORDER BY x.spoken_at DESC, x.id DESC LIMIT 1;
  v_source := jsonb_build_object('id', v_src_id, 'text', left(v_src_text, 4000), 'is_pressed', true);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(t.text, 4000)) ORDER BY t.spoken_at, t.id), '[]'::jsonb)
    INTO v_chat FROM public.transcribe_messages t WHERE t.id = ANY (v_locked) AND t.id <> v_src_id;

  -- whose words are in it: every distinct speaker of the rows read
  SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(m.profile_id)), NULL) INTO v_refs
    FROM public.transcribe_room_members m
   WHERE m.id IN (SELECT t.member_id FROM public.transcribe_messages t WHERE t.id = ANY (v_locked));

  -- the owner's newest draft, or the one a Mention in chat named: the statement a refine starts from
  SELECT p.statement, d3.id INTO v_latest, v_latest_id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id
   WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id
     -- P1908: with breakout rooms, never a statement made from another place's words
     AND (NOT v_rooms OR EXISTS (SELECT 1 FROM public._clarify_place_of(d3.id) q WHERE q.place IS NOT DISTINCT FROM v_place))
   ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1;

  -- the points this presser already made from this conversation: not to be repeated
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done';
  -- points already published into this chat that the presser can read are not to be repeated either (the event-only filters of _clarify_begin)
  SELECT v_already || COALESCE(jsonb_agg(q.statement ORDER BY q.created_at, q.point_id), '[]'::jsonb) INTO v_already FROM (
    SELECT p.statement, s.created_at, s.point_id FROM public.point_chat_shares s
      JOIN public.chat_messages m ON m.id = s.message_id JOIN public.points p ON p.id = s.point_id
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL
       AND m.created_at <= v_until -- P1631 recording fixes: nothing published after the run's cutoff
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id))))
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d4 WHERE d4.owner_id = v_d.owner_id AND d4.source_conversation_id = v_d.source_conversation_id
                        AND d4.state = 'done' AND d4.point_id = s.point_id)) q;

  -- what the owner typed in this thread (their own directions, newest 20, oldest first)
  SELECT COALESCE(jsonb_agg(left(o.body, 500) ORDER BY o.created_at, o.id), '[]'::jsonb) INTO v_owner_msgs FROM (
    SELECT m.body, m.created_at, m.id FROM public.chat_messages m
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message'
       AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL
       AND m.created_at <= v_d.created_at
     ORDER BY m.created_at DESC, m.id DESC LIMIT 20) o;

  -- the words behind the statements already made are in this run too: their authors' refs are this draft's refs
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref
    UNION
    SELECT unnest(d2.derived_refs) AS ref
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r;
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref
    UNION
    SELECT unnest(d5.derived_refs) AS ref FROM public.clarify_drafts d5
     WHERE d5.state = 'done' AND d5.point_id IN (
       SELECT s.point_id FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
        WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL
          AND m.created_at <= v_until -- P1631 recording fixes: the same set as already_drafted
          AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id
                AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id))))
          AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since)) r;
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref
    UNION
    SELECT public._chat_author_ref(s.shared_by) AS ref FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL
       AND m.created_at <= v_until -- P1631 recording fixes: the same set as already_drafted
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id))))
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since) r;

  -- the draft row, and its state again: another start may have run while this one waited
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;

  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), sent_ids = v_locked, updated_at = now(),
         rec_kind = v_kind, rec_round_id = v_round, rec_table_no = v_table, rec_until = v_until, rec_breakout_id = v_place, -- P1908
        
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id ELSE NULL END
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend,
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', v_d.instruction,
    'source_message', v_source,
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', v_owner_msgs,
    'latest_draft', v_latest,
    'scope', 'recording');
END;
$$;
REVOKE ALL ON FUNCTION public._clarify_begin_recording(uuid) FROM PUBLIC, anon, authenticated;
