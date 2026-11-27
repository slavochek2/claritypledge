-- P1733 fix round 9: three lock-order cycles found in review (Opus F1-F3, Codex #4). Lock order only: no table, column, grant or return value changes.
-- client-safe: signatures, return values, security, search_path and grants unchanged.
--
-- diffed against:
--   _clarify_more_begin:  20261127053428_p1733_fix_round_1.sql (the lines marked P1733 r9 changed)
--   _clarify_complete_run: 20261127060504_p1733_fix_round_4.sql
--   clarify_topic_pick:    20261127060504_p1733_fix_round_4.sql
--
-- 1. _clarify_more_begin ran the owner's sweep BEFORE locking its own set. The sweep keeps the stale sets it marks failed locked until commit, so the
--    begin then waited for its own set while holding others: with an erasure holding that set and waiting for a swept one (erasure locks sets in id
--    order), or with a second "Show 5 more" of the same owner on a swept set, that is a cycle and PostgreSQL aborts one of them. Now the begin locks its
--    own set first and sweeps after; the sweep's SKIP LOCKED then never waits, so the begin waits only before it holds anything. The set is read again
--    after the sweep, which may have failed this very set (a row this transaction holds is not skipped).
-- 2. _clarify_complete_run locked the press draft (_clarify_complete) and then inserted the topic set, whose foreign keys take FOR KEY SHARE on the Mirror
--    conversation and the thread root. Erasure deletes the Mirror conversation first and its cascade then needs the draft: the reverse order. Now the
--    run takes the conversation and the root first, before the draft.
-- 3. clarify_topic_pick locked the topic (and, in the P1631 sweep, drafts) and then inserted a draft referencing the same two rows. Same fix: the
--    conversation and the root are taken right after the owner lock, before the sweep and the topic.
-- The rule all three follow: a transaction that inserts a row referencing a Mirror conversation takes that conversation (then the thread root) before
-- any draft, topic set or topic.

CREATE OR REPLACE FUNCTION public._clarify_hold_mirror(p_conv uuid, p_root uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- the two rows a Clarify insert references by foreign key, in the order erasure reaches them (the conversation, then its messages)
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conv FOR KEY SHARE;
  PERFORM 1 FROM public.chat_messages m WHERE m.id = p_root FOR KEY SHARE;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_hold_mirror(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set FOR UPDATE; -- P1733 r9: own set first, before the sweep holds any other
  IF NOT FOUND OR v_s.owner_id IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  PERFORM public._clarify_topics_sweep(p_owner); -- P1733 r9: after the own lock; SKIP LOCKED, so it never waits
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set; -- P1733 r9: the sweep may have failed this set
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
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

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

CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out  jsonb;
  v_conv uuid;
  v_root uuid;
BEGIN
  IF p_topics IS NOT NULL THEN -- P1733 r9: only a run that may store a set inserts rows referencing the Mirror conversation
    SELECT d.mirror_conversation_id, d.thread_root_id INTO v_conv, v_root FROM public.clarify_drafts d WHERE d.id = p_draft; -- no lock: read only to name the rows
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9: before _clarify_complete locks the draft
  END IF;
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
      v_out := v_out || jsonb_build_object('topics_error', SQLSTATE); -- P1733 r4: the edge function logs this code; the draft is unaffected
    END;
  END IF;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_complete_run(uuid, jsonb, numeric, uuid, jsonb, uuid[]) TO service_role;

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
    SELECT d.state INTO v_st FROM public.clarify_drafts d WHERE d.id = v_t.draft_id;
    RETURN jsonb_build_object('status', 'open', 'draft_id', v_t.draft_id, 'state', v_st);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, topic_pick) -- P1733 r4
    VALUES (v_uid, v_s.mirror_conversation_id, v_s.thread_root_id, v_s.source_conversation_id, v_s.source_message_id, true) -- P1733 r4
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
