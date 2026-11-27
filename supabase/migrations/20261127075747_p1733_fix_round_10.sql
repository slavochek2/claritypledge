-- P1733 fix round 10: get_clarify_topics returns a set only while its press is the thread's newest press (Codex r9 #5).
-- client-safe: signature, return shape, security, search_path and grants unchanged; only the WHERE clause narrows.
--
-- diffed against: get_clarify_topics: 20261127054316_p1733_fix_round_2.sql (the lines marked P1733 r10 changed).
--
-- A press is the first draft of a thread or a recording press (_clarify_draft_mark_press, fix round 4), so a recording thread can hold several. The client
-- draws the newest set, so when a later recording press found no topics (or is still running), the earlier press's list was drawn under the later card, and
-- its "Show 5 more" ran on the earlier window. The spec already says an older press's list is not shown once a newer press exists; now that holds when the
-- newer press has no set too. The press-ordering index clarify_drafts_thread (thread_root_id, created_at) serves the lookup.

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
           ORDER BY s.created_at, s.id)
      FROM public.clarify_topic_sets s
     WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid
       -- P1733 r10: only the thread's newest press may show its set; a newer press that found no topics (or has not finished) hides the older list
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts p JOIN public.clarify_drafts n ON n.thread_root_id = p.thread_root_id AND n.is_press -- P1733 r10
                        WHERE p.id = s.press_draft_id AND (n.created_at, n.id) > (p.created_at, p.id))), '[]'::jsonb); -- P1733 r10
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;
