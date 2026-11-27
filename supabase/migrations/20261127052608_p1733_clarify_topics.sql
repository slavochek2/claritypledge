-- P1733: Clarify drafts the best point, and "Other topics" lists the rest.
-- client-safe: additive. Two new tables, new functions, one new defaulted column on clarify_drafts (not granted to clients). _clarify_erase_person keeps its signature and grants.
--
-- new function: _clarify_draft_mark_press, _clarify_topic_rows, _clarify_topics_add, _clarify_topics_store, _clarify_topics_sweep, _clarify_begin_topic, _clarify_begin_run,
--               _clarify_complete_run, clarify_topic_pick, _clarify_more_begin, _clarify_more_complete, _clarify_more_fail, get_clarify_topics
-- diffed against: _clarify_erase_person: 20261125144241_p1722_fix_round_1.sql (its newest definition): plus the 4 lines marked P1733 before its early return.
--
-- Shape (spec Solution 1-8):
--   * A PRESS is the draft a Clarify press queues (clarify_start, clarify_start_chat, clarify_start_recording): no instruction, and either the first draft of its
--     thread or a recording draft carrying its own read set. Marked once at insert (is_press), because rec_* is later written onto follow-up drafts too.
--   * The press run asks the model for topics as well (want_topics). Its answer is stored by _clarify_complete_run in the SAME transaction as the draft, so an erasure
--     cannot fall between them: a topic set bound to the rows that run read (sent_ids, less any the edge function trimmed) and to its cutoff.
--   * A topic is a server row: a label (model text, at most 80 characters, no '#', plain text, owner only: the D6 exception the founder accepted), the read rows it rests
--     on (ids validated against the set), an optional verbatim quote (kept only if it occurs exactly in one of those rows), and for a recording the minute it starts at.
--   * Picking a topic sends its id (clarify_topic_pick). The pick's draft is linked to the topic (one draft per topic, unique) and its run reads ONLY the set's stored rows,
--     with the topic's rows marked pressed (_clarify_begin_topic). A later press in the same recording makes a new set and never changes an older one.
--   * "Show 5 more" is a run of the set itself (_clarify_more_begin/_complete/_fail), with its own spend reservation and settle, at most 3 per set.
--   * Erasure deletes every set that read the erased person's words (labels and quotes are made from them).

-- ── Storage ─────────────────────────────────────────────────────────────────

ALTER TABLE public.clarify_drafts ADD COLUMN IF NOT EXISTS is_press boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public._clarify_draft_mark_press()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- at insert a follow-up draft (Another point, a typed message, a topic pick) carries no rec_* yet; only a recording press does
  NEW.is_press := NEW.instruction IS NULL
    AND (NEW.rec_kind IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.thread_root_id = NEW.thread_root_id));
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_mark_press() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clarify_drafts_mark_press ON public.clarify_drafts;
CREATE TRIGGER clarify_drafts_mark_press BEFORE INSERT ON public.clarify_drafts
  FOR EACH ROW EXECUTE FUNCTION public._clarify_draft_mark_press();

CREATE TABLE IF NOT EXISTS public.clarify_topic_sets (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id               uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  thread_root_id         uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  press_draft_id         uuid UNIQUE REFERENCES public.clarify_drafts(id) ON DELETE SET NULL,
  mirror_conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  source_conversation_id uuid NOT NULL,
  source_message_id      uuid NOT NULL,
  scope                  text NOT NULL CHECK (scope IN ('message', 'thread', 'chat', 'recording')),
  room_id                uuid,
  rec_start              timestamptz,
  read_ids               uuid[] NOT NULL CHECK (cardinality(read_ids) > 0),
  derived_refs           text[] NOT NULL DEFAULT '{}',
  partial_minutes        integer CHECK (partial_minutes IS NULL OR partial_minutes > 0),
  partial_messages       integer CHECK (partial_messages IS NULL OR partial_messages > 0),
  more_runs              integer NOT NULL DEFAULT 0 CHECK (more_runs BETWEEN 0 AND 3),
  more_state             text NOT NULL DEFAULT 'idle' CHECK (more_state IN ('idle', 'running', 'failed', 'capped', 'exhausted')),
  more_spend_id          uuid,
  more_started_at        timestamptz,
  more_error             text CHECK (more_error IS NULL OR char_length(more_error) <= 40),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clarify_topic_sets_thread ON public.clarify_topic_sets (thread_root_id, created_at);
CREATE INDEX IF NOT EXISTS clarify_topic_sets_refs ON public.clarify_topic_sets USING gin (derived_refs);
CREATE INDEX IF NOT EXISTS clarify_topic_sets_owner ON public.clarify_topic_sets (owner_id);
ALTER TABLE public.clarify_topic_sets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clarify_topic_sets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.clarify_topic_sets TO service_role;

CREATE TABLE IF NOT EXISTS public.clarify_topics (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id        uuid NOT NULL REFERENCES public.clarify_topic_sets(id) ON DELETE CASCADE,
  position      integer NOT NULL CHECK (position > 0),
  label         text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80 AND strpos(label, '#') = 0),
  row_ids       uuid[] NOT NULL CHECK (cardinality(row_ids) BETWEEN 1 AND 20),
  quote         text CHECK (quote IS NULL OR char_length(quote) BETWEEN 1 AND 300),
  anchor_minute integer CHECK (anchor_minute IS NULL OR anchor_minute >= 0),
  run           integer NOT NULL DEFAULT 0 CHECK (run BETWEEN 0 AND 3),
  draft_id      uuid UNIQUE REFERENCES public.clarify_drafts(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (set_id, position)
);
ALTER TABLE public.clarify_topics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clarify_topics FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.clarify_topics TO service_role;

-- ── Reading a set's stored rows ─────────────────────────────────────────────

-- The rows of a set's stored read set that its owner can still read, oldest first, locked FOR SHARE SKIP LOCKED in the caller's transaction (as _clarify_begin does).
-- {status:'ok', rows:[{id,text}], ids:[locked ids], live:[readable ids, locked or not], refs:[author refs of the rows read], warn} | {status:'gone', code} | {status:'busy'}
CREATE OR REPLACE FUNCTION public._clarify_topic_rows(p_set uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s      public.clarify_topic_sets;
  v_since  timestamptz;
  v_seat   uuid;
  v_live   uuid[];
  v_locked uuid[];
  v_rows   jsonb;
  v_refs   text[];
  v_mirror boolean;
  v_warn   boolean := true;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'source_gone');
  END IF;
  v_since := public._chat_access_since(v_s.source_conversation_id, v_s.owner_id);
  IF v_since IS NULL THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
  END IF;
  IF v_s.scope = 'recording' THEN
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_s.room_id AND m.profile_id = v_s.owner_id;
    IF v_seat IS NULL THEN
      RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
    END IF;
    v_live := ARRAY(SELECT x.id FROM public.transcribe_messages x
                     WHERE x.id = ANY (v_s.read_ids) AND x.room_id = v_s.room_id AND NULLIF(btrim(x.text), '') IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT x.id FROM public.transcribe_messages x WHERE x.id = ANY (v_live) ORDER BY x.spoken_at, x.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(t.text, 4000)) ORDER BY t.spoken_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.transcribe_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(m.profile_id)), NULL) INTO v_refs
      FROM public.transcribe_room_members m
     WHERE m.id IN (SELECT t.member_id FROM public.transcribe_messages t WHERE t.id = ANY (v_locked));
  ELSE
    SELECT COALESCE((SELECT c.kind = 'mirror' AND c.owner_id = v_s.owner_id FROM public.chat_conversations c WHERE c.id = v_s.source_conversation_id), false) INTO v_mirror;
    v_live := ARRAY(SELECT m.id FROM public.chat_messages m
                     WHERE m.id = ANY (v_s.read_ids) AND m.conversation_id = v_s.source_conversation_id
                       AND m.deleted_at IS NULL AND m.created_at >= v_since AND public._clarify_row_text(m) IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_live) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.chat_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(t.author_id)), NULL) INTO v_refs
      FROM public.chat_messages t WHERE t.id = ANY (v_locked) AND t.author_id IS NOT NULL;
    -- the Public warning is skipped only as _clarify_begin skips it: the owner's own Mirror, every row read a typed message or voice note of the owner's own
    v_warn := NOT (v_mirror AND cardinality(v_locked) > 0 AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages w
       WHERE w.id = ANY (v_locked)
         AND NOT (w.kind = 'message' AND w.author_id = v_s.owner_id AND w.is_transcription = false
                  AND w.forwarded_from_message_id IS NULL AND w.attachment_id IS NULL)));
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'rows', v_rows, 'ids', to_jsonb(v_locked), 'live', to_jsonb(v_live),
                            'refs', to_jsonb(COALESCE(v_refs, '{}')), 'warn', v_warn);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topic_rows(uuid) FROM PUBLIC, anon, authenticated;

-- ── Validating and storing topics ───────────────────────────────────────────

-- Adds the valid topics of a model answer to a set, at most 5, and returns how many. Never trusts the model: the label is cut to 80 characters with '#' and runs of
-- whitespace removed; row ids must be uuids of the set's read set; a quote is kept only if it occurs exactly in one of the topic's rows; a topic whose rows and quote both
-- equal one already in the set is dropped. `p_drafted`, when given, is linked to the first topic the model marked `drafted`.
CREATE OR REPLACE FUNCTION public._clarify_topics_add(p_set uuid, p_topics jsonb, p_run integer, p_drafted uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  c_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_s      public.clarify_topic_sets;
  v_el     jsonb;
  v_label  text;
  v_ids    uuid[];
  v_quote  text;
  v_first  timestamptz;
  v_minute integer;
  v_pos    integer;
  v_link   boolean;
  v_linked boolean := false;
  v_added  integer := 0;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND OR p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(max(t.position), 0) INTO v_pos FROM public.clarify_topics t WHERE t.set_id = p_set;
  FOR v_el IN SELECT x.e FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) ORDER BY x.o LIMIT 20 LOOP
    EXIT WHEN v_added >= 5;
    CONTINUE WHEN jsonb_typeof(v_el) <> 'object';
    CONTINUE WHEN jsonb_typeof(v_el -> 'label') IS DISTINCT FROM 'string' OR jsonb_typeof(v_el -> 'row_ids') IS DISTINCT FROM 'array';
    v_label := btrim(left(btrim(regexp_replace(replace(v_el ->> 'label', '#', ''), '[[:space:]]+', ' ', 'g')), 80));
    CONTINUE WHEN v_label = '';
    -- the cast runs only inside the CASE, on text that has the shape of a uuid
    v_ids := ARRAY(
      SELECT q.u FROM (
        SELECT DISTINCT CASE WHEN jsonb_typeof(e) = 'string' AND (e #>> '{}') ~* c_uuid THEN (e #>> '{}')::uuid END AS u
          FROM jsonb_array_elements(v_el -> 'row_ids') e) q
       WHERE q.u IS NOT NULL AND q.u = ANY (v_s.read_ids)
       ORDER BY q.u LIMIT 20);
    CONTINUE WHEN cardinality(v_ids) = 0;
    v_quote := CASE WHEN jsonb_typeof(v_el -> 'quote') = 'string' THEN NULLIF(btrim(v_el ->> 'quote'), '') END;
    IF v_quote IS NOT NULL AND (char_length(v_quote) > 300 OR NOT (
         (v_s.scope <> 'recording' AND EXISTS (SELECT 1 FROM public.chat_messages m
                                                WHERE m.id = ANY (v_ids) AND strpos(COALESCE(public._clarify_row_text(m), ''), v_quote) > 0))
         OR (v_s.scope = 'recording' AND EXISTS (SELECT 1 FROM public.transcribe_messages x WHERE x.id = ANY (v_ids) AND strpos(x.text, v_quote) > 0)))) THEN
      v_quote := NULL;
    END IF;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = p_set AND t.row_ids = v_ids AND t.quote IS NOT DISTINCT FROM v_quote);
    v_minute := NULL;
    IF v_s.scope = 'recording' AND v_s.rec_start IS NOT NULL THEN
      SELECT min(x.spoken_at) INTO v_first FROM public.transcribe_messages x WHERE x.id = ANY (v_ids);
      IF v_first IS NOT NULL THEN
        v_minute := GREATEST(0, floor(extract(epoch FROM (v_first - v_s.rec_start)) / 60))::integer;
      END IF;
    END IF;
    v_link := p_drafted IS NOT NULL AND NOT v_linked AND (v_el -> 'drafted') = 'true'::jsonb;
    v_pos := v_pos + 1;
    INSERT INTO public.clarify_topics (set_id, position, label, row_ids, quote, anchor_minute, run, draft_id)
    VALUES (p_set, v_pos, v_label, v_ids, v_quote, v_minute, p_run, CASE WHEN v_link THEN p_drafted END);
    v_linked := v_linked OR v_link;
    v_added := v_added + 1;
  END LOOP;
  RETURN v_added;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_add(uuid, jsonb, integer, uuid) FROM PUBLIC, anon, authenticated;

-- The topic set of a finished press run, or NULL when there is none to make (not a press, a stale run, no valid topic, already stored).
-- `p_kept`: the row ids the edge function actually sent after its own trim (NULL: all of sent_ids).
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
  ELSIF v_scope IN ('chat', 'thread') THEN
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
                                          room_id, rec_start, read_ids, derived_refs, partial_minutes, partial_messages)
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn)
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

-- A "Show 5 more" run nobody finished within the window: charged in full (the model may have run) and failed `abandoned`, as _clarify_sweep does for drafts.
CREATE OR REPLACE FUNCTION public._clarify_topics_sweep(p_owner uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.mirror_ai_spend s
     SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now()
   WHERE s.state = 'reserved'
     AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts
                   WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes');
  UPDATE public.clarify_topic_sets ts
     SET more_state = 'failed', more_error = 'abandoned', updated_at = now()
   WHERE ts.owner_id = p_owner AND ts.more_state = 'running' AND ts.more_started_at < now() - interval '5 minutes';
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_sweep(uuid) FROM PUBLIC, anon, authenticated;

-- ── The run of a picked topic ───────────────────────────────────────────────

-- The begin of a draft made by picking a topic: the same answers as _clarify_begin, but the rows are ONLY the set's stored read set, with the topic's rows flagged
-- pressed (focus_ids) and the topic's label and quote passed as quoted data (picked_topic), never as an instruction.
CREATE OR REPLACE FUNCTION public._clarify_begin_topic(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_t       public.clarify_topics;
  v_s       public.clarify_topic_sets;
  v_r       jsonb;
  v_ids     uuid[];
  v_live    uuid[];
  v_focus   uuid[];
  v_src     jsonb;
  v_chat    jsonb;
  v_already jsonb;
  v_refs    text[];
  v_usd     numeric;
  v_spend   uuid;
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

  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.draft_id = p_draft;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_d.owner_id THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  v_r := public._clarify_topic_rows(v_s.id);
  IF v_r ->> 'status' = 'busy' THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = COALESCE(v_r ->> 'code', 'source_gone'), updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_ids  := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'ids') e);
  v_live := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'live') e);
  v_focus := ARRAY(SELECT u FROM unnest(v_t.row_ids) u WHERE u = ANY (v_ids));
  IF cardinality(v_focus) = 0 THEN
    IF v_t.row_ids && v_live THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- an erase or an edit holds the topic's rows
    END IF;
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  -- the newest of the topic's rows is the source row; every other row of the set is context, oldest first
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE (x.e ->> 'id')::uuid = ANY (v_focus) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE x.e ->> 'id' <> v_src ->> 'id';

  -- the points this presser already made from this conversation: not to be repeated; their refs are this run's refs too (as in _clarify_begin)
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done';
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT jsonb_array_elements_text(v_r -> 'refs') AS ref
    UNION
    SELECT unnest(d2.derived_refs) AS ref
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r;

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
         derived_refs = COALESCE(v_refs, '{}'), sent_ids = v_ids, updated_at = now(),
         public_warning_needed = COALESCE((v_r ->> 'warn')::boolean, true), refine_target_id = NULL
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend,
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', '[]'::jsonb,
    'latest_draft', NULL,
    'scope', 'topic',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'focus_ids', to_jsonb(v_focus),
    'picked_topic', jsonb_build_object('label', v_t.label, 'quote', v_t.quote));
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_topic(uuid) FROM PUBLIC, anon, authenticated;

-- What the edge function calls instead of _clarify_begin: a picked topic's draft runs on its set's rows; a press asks for topics too; anything else is _clarify_begin.
CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    RETURN public._clarify_begin_topic(p_draft);
  END IF;
  v_out := public._clarify_begin(p_draft);
  IF v_out ->> 'status' = 'run' AND COALESCE((SELECT d.is_press FROM public.clarify_drafts d WHERE d.id = p_draft), false) THEN
    v_out := v_out || jsonb_build_object('want_topics', true);
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_begin_run(uuid) TO service_role;

-- What the edge function calls instead of _clarify_complete: the draft is completed exactly as before, and in the same transaction a press's topics are stored.
-- Topics never fail a draft: a topic error is logged by code and the draft's answer stands.
CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
    END;
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) TO service_role;

-- ── The owner's calls ───────────────────────────────────────────────────────

-- Pick a topic by id (never by its label). A topic that has a draft opens it; otherwise one draft is queued on the topic's thread and linked to it.
-- {status:'started', draft_id} | {status:'open', draft_id, state} | {status:'busy'}. Not the caller's topic: 42501, as clarify_another answers a foreign thread.
CREATE OR REPLACE FUNCTION public.clarify_topic_pick(p_topic uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_t   public.clarify_topics;
  v_s   public.clarify_topic_sets;
  v_st  text;
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.id = p_topic FOR UPDATE;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'clarify: topic not available' USING ERRCODE = '42501';
  END IF;
  IF v_t.draft_id IS NOT NULL THEN
    SELECT d.state INTO v_st FROM public.clarify_drafts d WHERE d.id = v_t.draft_id;
    RETURN jsonb_build_object('status', 'open', 'draft_id', v_t.draft_id, 'state', v_st);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id)
    VALUES (v_uid, v_s.mirror_conversation_id, v_s.thread_root_id, v_s.source_conversation_id, v_s.source_message_id)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  UPDATE public.clarify_topics t SET draft_id = v_id WHERE t.id = v_t.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_topic_pick(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clarify_topic_pick(uuid) TO authenticated;

-- The topic sets of one Clarify thread, oldest first, each with its topics in order and the state of each topic's draft. Owner only: anyone else gets [].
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
               SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'quote', t.quote, 'anchor_minute', t.anchor_minute, 'run', t.run,
                                                   'draft_id', t.draft_id, 'draft_state', d.state) ORDER BY t.position)
                 FROM public.clarify_topics t LEFT JOIN public.clarify_drafts d ON d.id = t.draft_id
                WHERE t.set_id = s.id), '[]'::jsonb))
           ORDER BY s.created_at, s.id)
      FROM public.clarify_topic_sets s
     WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid), '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;

-- ── "Show 5 more" ───────────────────────────────────────────────────────────

-- Begins a "Show 5 more" run of a set for its owner (the edge function checked the JWT): the set's own stored rows, the topics already shown as quoted data.
-- {status:'run', ...} | busy | capped | exhausted (the last run found nothing new) | cap_reached (3 runs done) | gone
CREATE OR REPLACE FUNCTION public._clarify_more_begin(p_set uuid, p_owner uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s     public.clarify_topic_sets;
  v_r     jsonb;
  v_src   jsonb;
  v_chat  jsonb;
  v_shown jsonb;
  v_usd   numeric;
  v_spend uuid;
BEGIN
  PERFORM public._clarify_topics_sweep(p_owner);
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.owner_id IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_s.more_state = 'running' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  IF v_s.more_state = 'exhausted' THEN
    RETURN jsonb_build_object('status', 'exhausted');
  END IF;
  IF v_s.more_runs >= 3 THEN
    RETURN jsonb_build_object('status', 'cap_reached');
  END IF;
  v_r := public._clarify_topic_rows(p_set);
  IF v_r ->> 'status' = 'busy' OR (v_r ->> 'status' = 'ok' AND jsonb_array_length(v_r -> 'rows') = 0 AND jsonb_array_length(v_r -> 'live') > 0) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' OR jsonb_array_length(v_r -> 'rows') = 0 THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('label', t.label, 'row_ids', to_jsonb(t.row_ids)) ORDER BY t.position), '[]'::jsonb)
    INTO v_shown FROM public.clarify_topics t WHERE t.set_id = p_set;
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE x.e ->> 'id' <> v_src ->> 'id';

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(p_owner, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_topic_sets s SET more_state = 'capped', more_error = 'cap', updated_at = now() WHERE s.id = p_set;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = 'running', more_spend_id = v_spend, more_started_at = now(), more_error = NULL, updated_at = now()
   WHERE s.id = p_set;
  RETURN jsonb_build_object(
    'status', 'run',
    'set_id', p_set,
    'draft_id', p_set,
    'run_token', v_spend,
    'owner_id', p_owner,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', '[]'::jsonb,
    'scope', 'topics_more',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'shown_topics', v_shown);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_begin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_begin(uuid, uuid) TO service_role;

-- Stores a "Show 5 more" answer: only new valid topics are added. None new means no more topics (exhausted). Settles the run's spend whatever happens.
-- {status:'done', added} | {status:'gone'}
CREATE OR REPLACE FUNCTION public._clarify_more_complete(p_set uuid, p_run uuid, p_topics jsonb, p_usd numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s      public.clarify_topic_sets;
  v_charge numeric;
  v_added  integer;
BEGIN
  v_charge := COALESCE(p_usd, (SELECT sp.reserved_usd FROM public.mirror_ai_spend sp WHERE sp.id = p_run));
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.more_state <> 'running' OR v_s.more_spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, v_charge); -- touches the row only while still `reserved`
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_added := public._clarify_topics_add(p_set, p_topics, v_s.more_runs + 1, NULL);
  UPDATE public.clarify_topic_sets s
     SET more_runs = s.more_runs + 1, more_state = CASE WHEN v_added = 0 THEN 'exhausted' ELSE 'idle' END, more_error = NULL, updated_at = now()
   WHERE s.id = p_set;
  PERFORM public._mirror_settle(p_run, v_charge);
  RETURN jsonb_build_object('status', 'done', 'added', v_added);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_complete(uuid, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_complete(uuid, uuid, jsonb, numeric) TO service_role;

-- Records a failed "Show 5 more" run: p_usd NULL releases the reservation (the model never ran), a number charges it. `cap` reads as capped. Pressing again retries.
CREATE OR REPLACE FUNCTION public._clarify_more_fail(p_set uuid, p_run uuid, p_code text, p_usd numeric)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s public.clarify_topic_sets;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE;
  IF NOT FOUND OR v_s.more_state <> 'running' OR v_s.more_spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, p_usd);
    END IF;
    RETURN false;
  END IF;
  UPDATE public.clarify_topic_sets s
     SET more_state = CASE WHEN p_code = 'cap' THEN 'capped' ELSE 'failed' END,
         more_error = left(COALESCE(NULLIF(btrim(p_code), ''), 'error'), 40), updated_at = now()
   WHERE s.id = p_set;
  PERFORM public._mirror_settle(p_run, p_usd);
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_more_fail(uuid, uuid, text, numeric) TO service_role;

-- ── Erasure ─────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public._clarify_erase_person(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref    text := public._chat_author_ref(p_uid);
  v_points uuid[];
BEGIN
  -- P1733: a topic set that read the erased person's words goes whole (its labels and quotes are made from them), and so do the erased person's own sets;
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1733: an in-flight "Show 5 more" is charged in full
   WHERE s.state = 'reserved' AND s.id IN (SELECT ts.more_spend_id FROM public.clarify_topic_sets ts WHERE (ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid) AND ts.more_state = 'running'); -- P1733
  DELETE FROM public.clarify_topic_sets ts WHERE ts.derived_refs @> ARRAY[v_ref] OR ts.owner_id = p_uid; -- P1733
  PERFORM 1 FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] ORDER BY d.id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- a refused draft's suggestions are model text made from the erased person's words: cleared on every draft that is not in flight (an in-flight draft is failed and cleared below) -- P1631 erase scoped
  UPDATE public.clarify_drafts d SET suggestions = NULL -- P1631 erase scoped
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.suggestions IS NOT NULL AND d.state NOT IN ('queued', 'running'); -- P1631 erase scoped
  -- a draft that read the erased person's words keeps its state and point (the point is its author's sentence): only the ref leaves it, so the statements below see only drafts whose run is in flight -- P1631 erase keeps held points
  -- P1722 S7: except a draft behind a PUBLIC point. That point stays readable (public-point erasure rule), but anyone can read it, so the draft shows as erased and the ref stays for the statements below
  UPDATE public.clarify_drafts d SET derived_refs = array_remove(d.derived_refs, v_ref) -- P1631 erase keeps held points
   WHERE d.derived_refs @> ARRAY[v_ref] AND d.state NOT IN ('queued', 'running') -- P1631 erase keeps held points
     AND NOT EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility); -- P1722 S7
  SELECT COALESCE(array_agg(d.point_id), '{}') INTO v_points
    FROM public.clarify_drafts d WHERE d.derived_refs @> ARRAY[v_ref] AND d.point_id IS NOT NULL;
  -- a run in flight is dead: its reservation is charged in full (the model may have been called), as the sweep does; the run's late completion settles nothing twice -- P1631
  UPDATE public.mirror_ai_spend s SET actual_usd = s.reserved_usd, state = 'settled', settled_at = now() -- P1631
   WHERE s.state = 'reserved' AND s.id IN (SELECT d.spend_id FROM public.clarify_drafts d -- P1631
                                           WHERE d.derived_refs @> ARRAY[v_ref] AND d.state = 'running' AND d.spend_id IS NOT NULL); -- P1631
  UPDATE public.clarify_drafts d
     SET state = 'failed', error_code = 'erased',
         point_id = CASE WHEN EXISTS (SELECT 1 FROM public.points pu WHERE pu.id = d.point_id AND pu.visibility = 'public'::public.content_visibility) THEN d.point_id END, -- P1722 S7: the pointer to a public point stays (the letter guards read it)
         suggestions = NULL, cited = NULL,
         derived_refs = '{}', sent_ids = '{}', updated_at = now()
   WHERE d.derived_refs @> ARRAY[v_ref];
  DELETE FROM public.points p WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility; -- P1631 r2: whoever holds a position on it, it is derived from the erased words; positions go with it
END;
$$;
REVOKE ALL ON FUNCTION public._clarify_erase_person(uuid) FROM PUBLIC, anon, authenticated;
