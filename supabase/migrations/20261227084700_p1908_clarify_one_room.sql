-- P1908: Clarify pressed in a breakout room reads only that room's words, and pressed in the main call only the main call's.
-- Before, a live press in a meeting or an organisation call read every line of the recording (rec_kind 'room'), so words of
-- another room got in. The place is decided at the press, kept on the draft, and comes on top of today's rules: it only takes
-- lines away. A recording during which no breakout room was open is read exactly as before (_clarify_has_places is false).
-- Where a line was SPOKEN decides, not when it was stored: a live line is stored seconds later, which can be after a move. Only
-- the device knows it exactly, so each live piece now says the place it was recorded in, when that was one place from its first
-- word to its last (transcribe_live_pieces.place), and the server's own stays must agree. A piece that says nothing (one that
-- spans a move, an older page) is judged by time alone, with every doubt against it.
-- Diffed against: 20261209070940 (clarify_start_recording), 20261113190000 (_clarify_begin_recording),
-- 20261207120000 (_clarify_topics_store). Changed lines carry "P1908".
-- existing function redefined: clarify_start_recording, _clarify_begin_recording, _clarify_topics_store
-- Rollback: re-run those three definitions; the columns and the new functions can stay.
-- client-safe: no argument, answer or grant changes; new nullable columns no client reads. Apply before deploying transcribe-slice.

ALTER TABLE public.clarify_drafts ADD COLUMN rec_breakout_id uuid;
COMMENT ON COLUMN public.clarify_drafts.rec_breakout_id IS
  'P1908: the breakout room a recording press was made in; NULL: the main call. No foreign key on purpose: a room that is gone must read as no words, never as the main call.';

ALTER TABLE public.clarify_topic_sets ADD COLUMN rec_breakout_id uuid, ADD COLUMN rec_until timestamptz;
COMMENT ON COLUMN public.clarify_topic_sets.rec_breakout_id IS
  'P1908: the place of the press that found these topics, kept when its card is deleted. NULL with rec_until set: the main call; both NULL: not a recording press.';

-- Could words of more than one place be in this recording up to p_until? False: nothing of P1908 applies.
CREATE FUNCTION public._clarify_has_places(p_room uuid, p_place uuid, p_until timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_place IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.transcribe_rooms t, LATERAL public._chat_breakout_spans(t.conversation_id) s
     WHERE t.id = p_room AND s.b > t.created_at - interval '1 minute' AND s.a < p_until);
$$;
REVOKE ALL ON FUNCTION public._clarify_has_places(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.transcribe_live_pieces ADD COLUMN IF NOT EXISTS place uuid;
COMMENT ON COLUMN public.transcribe_live_pieces.place IS
  'P1908: where the device recorded the whole piece: the breakout room''s id, or the call''s id for its main room. NULL: not said, or more than one place. Checked against chat_breakout_stays where it is read.';

-- The recording's lines whose speaker was in p_place (NULL: the main call) while they said them.
-- Said by the device: that place, and a stay there (for the main call: some time out of every room) that the piece can belong to.
-- Not said: in that place for the whole time the words can have been spoken. The audio ended at received_at at the latest and at
-- most 15 seconds earlier (the client gives an upload up then), and began its own length before that. No ledger row: any time in
-- the 5 minutes before the line was stored (150 s of waiting, validate.ts MAX_AGE_MS, plus the piece, its upload and its text).
-- Not said and no stay is the main call only for someone who had been in no room since the rooms opened: the record can have a
-- gap (one missed listing ends a stay), and a page can linger in its room for two minutes after they closed.
CREATE FUNCTION public._clarify_lines_in_place(p_room uuid, p_place uuid, p_until timestamptz)
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH spans AS MATERIALIZED (
    SELECT s.user_id, s.room_id, s.a, s.b FROM public.transcribe_rooms t, LATERAL public._chat_breakout_spans(t.conversation_id) s WHERE t.id = p_room
  ), roomed AS MATERIALIZED (
    -- per person and opening: from their first stay until the rooms closed
    SELECT s.user_id, min(s.a) AS a, max(COALESCE(LEAST(x.closed_at, public._chat_breakout_deadline(x)), 'infinity')) + interval '2 minutes' AS b
      FROM spans s JOIN public.chat_breakout_rooms r ON r.id = s.room_id JOIN public.chat_breakout_sessions x ON x.id = r.session_id
     GROUP BY s.user_id, x.id
  ), mains AS MATERIALIZED (
    SELECT c.id FROM public.chat_calls c JOIN public.transcribe_rooms t ON t.conversation_id = c.conversation_id WHERE t.id = p_room
  ), lines AS (
    SELECT x.id, m.profile_id, p.place,
           COALESCE(p.received_at - p.audio_ms * interval '1 millisecond' - interval '15 seconds', x.spoken_at - interval '5 minutes') AS a,
           COALESCE(p.received_at, x.spoken_at) AS b
      FROM public.transcribe_messages x
      JOIN public.transcribe_room_members m ON m.id = x.member_id
      LEFT JOIN public.transcribe_live_pieces p ON p.message_id = x.id
     WHERE x.room_id = p_room AND x.spoken_at <= p_until
  )
  SELECT l.id FROM lines l
   WHERE l.profile_id IS NOT NULL
     AND CASE
           WHEN l.place IS NOT NULL AND p_place IS NOT NULL
             THEN l.place = p_place AND EXISTS (SELECT 1 FROM spans s WHERE s.user_id = l.profile_id AND s.room_id = p_place AND s.a < l.b AND s.b > l.a)
           WHEN l.place IS NOT NULL
             THEN l.place IN (SELECT k.id FROM mains k) AND NOT EXISTS (SELECT 1 FROM spans s WHERE s.user_id = l.profile_id AND s.a <= l.a AND s.b >= l.b)
           WHEN p_place IS NOT NULL
             THEN EXISTS (SELECT 1 FROM spans s WHERE s.user_id = l.profile_id AND s.room_id = p_place AND s.a <= l.a AND s.b >= l.b)
           ELSE NOT EXISTS (SELECT 1 FROM roomed s WHERE s.user_id = l.profile_id AND s.a < l.b AND s.b > l.a)
         END;
$$;
REVOKE ALL ON FUNCTION public._clarify_lines_in_place(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- The place whose words a draft was made from, and the cutoff: its own, or those of the press whose topic it was picked from.
-- No row: not known.
CREATE FUNCTION public._clarify_place_of(p_draft uuid)
RETURNS TABLE (place uuid, until timestamptz)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT q.rec_breakout_id, q.rec_until FROM (
    SELECT f.rec_breakout_id, f.rec_until, 1 AS o FROM public.clarify_drafts f WHERE f.id = p_draft AND f.rec_kind IS NOT NULL AND f.rec_until IS NOT NULL
    UNION ALL
    SELECT s.rec_breakout_id, s.rec_until, 2 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
     WHERE t.draft_id = p_draft AND s.rec_until IS NOT NULL) q
   ORDER BY q.o LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._clarify_place_of(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_start_recording(p_room uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_room    public.transcribe_rooms;
  v_seat    uuid;
  v_conv    public.chat_conversations;
  v_since   timestamptz;
  v_kind    text;
  v_round   uuid;
  v_table   integer;
  v_until   timestamptz := clock_timestamp();
  v_newest  uuid;
  v_thread  public.clarify_threads;
  v_root    public.chat_messages;
  v_mirror  uuid;
  v_title   text;
  v_ref     text;
  v_snap    jsonb;
  v_row     public.chat_messages;
  v_id      uuid;
  v_place   uuid;     -- P1908: the breakout room the presser is in; NULL: the main call
  v_rooms   boolean;  -- P1908
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  -- the presser holds a seat in this room, and the room belongs to a chat they can read (never a Mirror)
  SELECT r.* INTO v_room FROM public.transcribe_rooms r WHERE r.id = p_room;
  SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = p_room AND m.profile_id = v_uid;
  IF v_room.id IS NULL OR v_seat IS NULL OR v_room.conversation_id IS NULL THEN
    RAISE EXCEPTION 'clarify: not available' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO v_conv FROM public.chat_conversations c WHERE c.id = v_room.conversation_id;
  v_since := public._chat_access_since(v_room.conversation_id, v_uid);
  IF v_conv.id IS NULL OR v_since IS NULL THEN -- P1722: a Mirror room is allowed (its access check already limits it to its owner)
    RAISE EXCEPTION 'clarify: not available' USING ERRCODE = '42501';
  END IF;
  -- the read set, decided now
  IF v_conv.kind = 'event' THEN
    SELECT d.o_round_id, d.o_table_no INTO v_round, v_table
      FROM public._transcribe_decide_destination(p_room, v_seat) d WHERE d.o_kind = 'round';
    IF v_round IS NOT NULL AND v_table IS NOT NULL THEN
      v_kind := 'round';
    ELSE
      v_kind := 'own';
      v_round := NULL;
      v_table := NULL;
    END IF;
  ELSE
    v_kind := 'room';
  END IF;
  -- P1908: and only the words of the place it is pressed in
  -- (their recorded room, which stays theirs through a dropped connection; a stay would have a gap there)
  v_place := (SELECT p.current_room FROM public.chat_breakout_people p
                JOIN public.chat_breakout_sessions s ON s.id = p.session_id AND s.closed_at IS NULL AND public._chat_breakout_deadline(s) > v_until
                JOIN public.chat_calls c ON c.id = s.call_id AND c.ended_at IS NULL AND c.conversation_id = v_room.conversation_id
               WHERE p.user_id = v_uid);
  v_rooms := public._clarify_has_places(p_room, v_place, v_until);
  SELECT x.id INTO v_newest FROM public.transcribe_messages x
   WHERE x.room_id = p_room AND x.spoken_at <= v_until AND NULLIF(btrim(x.text), '') IS NOT NULL
     AND ((v_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_round AND x.dest_table_no = v_table)
          OR (v_kind = 'own' AND x.member_id = v_seat)
          OR v_kind = 'room')
     AND (NOT v_rooms OR x.id IN (SELECT l.id FROM public._clarify_lines_in_place(p_room, v_place, v_until) l(id))) -- P1908
   ORDER BY x.spoken_at DESC, x.id DESC LIMIT 1;
  IF v_newest IS NULL THEN
    RETURN jsonb_build_object('status', 'empty');
  END IF;
  -- the same person's thread for this recording, when it is still there
  SELECT t.* INTO v_thread FROM public.clarify_threads t
   WHERE t.owner_id = v_uid AND t.scope = 'recording' AND t.recording_room_id = p_room;
  IF FOUND THEN
    SELECT m.* INTO v_root FROM public.chat_messages m WHERE m.id = v_thread.root_id AND m.deleted_at IS NULL;
    IF FOUND THEN
      BEGIN
        INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, rec_kind, rec_round_id, rec_table_no, rec_until, rec_breakout_id)
        VALUES (v_uid, v_root.conversation_id, v_root.id, v_room.conversation_id, v_newest, v_kind, v_round, v_table, v_until, v_place)
        RETURNING id INTO v_id;
      EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 'busy');
      END;
      UPDATE public.chat_messages m SET forward_snapshot = jsonb_set(m.forward_snapshot, '{recording_until}', to_jsonb(v_until)) WHERE m.id = v_root.id; -- P1631 recording fixes: the root shows this press's cutoff, not the first press's
      RETURN jsonb_build_object('status', 'started', 'reused', true, 'draft_id', v_id, 'thread_root_id', v_root.id,
                                'mirror_conversation_id', v_root.conversation_id, 'scope', 'recording');
    END IF;
    -- its root was deleted: the thread row stays but no longer names the room, so a fresh one can
    UPDATE public.clarify_threads t SET recording_room_id = NULL WHERE t.root_id = v_thread.root_id;
  END IF;
  -- the title as the presser sees the chat (the same reading as clarify_chat_message)
  IF v_conv.kind = 'dm' THEN
    SELECT COALESCE(p.name, 'Deleted user'),
           public._chat_author_ref(CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END)
      INTO v_title, v_ref
      FROM (SELECT 1) one
      LEFT JOIN public.profiles p ON p.id = CASE WHEN v_conv.dm_user_a = v_uid THEN v_conv.dm_user_b ELSE v_conv.dm_user_a END;
  ELSIF v_conv.kind = 'group' THEN
    SELECT o.name || ' · General' INTO v_title FROM public.organization o WHERE o.id = v_conv.org_id;
  ELSIF v_conv.kind = 'event' THEN
    SELECT e.title INTO v_title FROM public.events e WHERE e.id = v_conv.event_id;
  ELSIF v_conv.kind = 'circle' THEN -- P1748
    v_title := COALESCE(NULLIF(btrim(v_conv.title), ''), 'Meeting'); -- P1748 review: a kept copy never holds members' names
  ELSE
    v_title := COALESCE(v_conv.title, 'Mirror');
  END IF;
  v_snap := jsonb_build_object('scope', 'recording', 'conversation_kind', v_conv.kind, 'conversation_title', v_title,
                               'recording_started_at', v_room.created_at, 'recording_until', v_until, 'created_at', clock_timestamp());
  IF v_ref IS NOT NULL THEN
    v_snap := v_snap || jsonb_build_object('conversation_title_ref', v_ref);
  END IF;
  BEGIN
    v_mirror := public._chat_ensure_mirror(v_uid);
    -- no body, author, thread or attachment, and no original: the copy shows the recording, not anybody's words
    INSERT INTO public.chat_messages (conversation_id, author_id, body, kind, forward_snapshot, forward_author_id, forwarded_from_message_id, created_at)
    VALUES (v_mirror, v_uid, NULL, 'clarify', v_snap, NULL, NULL, clock_timestamp())
    RETURNING * INTO v_row;
    UPDATE public.chat_conversations c SET last_message_at = v_row.created_at WHERE c.id = v_mirror;
    INSERT INTO public.clarify_threads (root_id, owner_id, scope, recording_room_id) VALUES (v_row.id, v_uid, 'recording', p_room);
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, rec_kind, rec_round_id, rec_table_no, rec_until, rec_breakout_id)
    VALUES (v_uid, v_mirror, v_row.id, v_room.conversation_id, v_newest, v_kind, v_round, v_table, v_until, v_place)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    -- the copy above is rolled back with this block
    RETURN jsonb_build_object('status', 'busy');
  END;
  RETURN jsonb_build_object('status', 'started', 'reused', false, 'draft_id', v_id, 'thread_root_id', v_row.id,
                            'mirror_conversation_id', v_mirror, 'scope', 'recording');
END;
$function$
 ;
REVOKE ALL ON FUNCTION public.clarify_start_recording(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clarify_start_recording(uuid) TO authenticated;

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
  v_rooms := public._clarify_has_places(v_room, v_place, v_until); -- P1908
  -- P1908: with breakout rooms, a follow-up reads the place and up to the cutoff of the draft it is about (the one below: named, or the newest)
  IF v_rooms AND v_d.rec_kind IS NULL THEN
    SELECT about.id, q.place, q.until INTO v_about, v_place, v_at FROM (
      SELECT d3.id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id
       WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id
       ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1) about
      LEFT JOIN LATERAL public._clarify_place_of(about.id) q ON true;
    IF v_about IS NULL THEN
      v_place := v_f.rec_breakout_id; -- nothing drafted yet: the newest press's
    ELSE
      v_until := v_at; -- the cutoff of the same press; NULL when its place is not known, which is refused below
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
                 OR v_d.rec_kind = 'room')
            AND (NOT public._clarify_has_places(v_room, v_d.rec_breakout_id, v_d.rec_until)
                 OR x.id IN (SELECT l.id FROM public._clarify_lines_in_place(v_room, v_d.rec_breakout_id, v_d.rec_until) l(id)))) THEN -- P1908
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
                                          rec_breakout_id, rec_until, -- P1908
                                          source_id) -- P1632: the set goes when the file or pasted conversation it was made from goes
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn,
          v_d.created_at, v_d.id, -- P1632
          v_d.rec_breakout_id, v_d.rec_until, -- P1908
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
REVOKE ALL ON FUNCTION public._clarify_topics_store(uuid, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
