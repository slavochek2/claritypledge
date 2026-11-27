-- P1733 fix round 11: get_clarify_topics also hides a set whose press card was deleted once a newer press exists (Opus r12 #1).
-- client-safe: signature, return shape, security, search_path and grants unchanged; only the WHERE clause changes.
--
-- diffed against: get_clarify_topics: 20261127075747_p1733_fix_round_10.sql (the lines marked P1733 r11 changed).
--
-- press_draft_id is REFERENCES clarify_drafts ON DELETE SET NULL, and clarify_draft_delete hard-deletes a draft. Round 10 joined from the set's press,
-- so a set whose press was deleted matched nothing and was returned again under a newer press, where "Show 5 more" ran a charged call on the old window.
-- Such a set is now compared by its own created_at: it is stored when its press completes, and only one draft per owner runs at a time, so any press
-- created after it is newer than its press was.
--
-- Correction to round 9's header: its lock-order rule holds for the three functions that migration changes. The P1631/P1722 RPCs that sweep before they
-- insert a draft (clarify_start, clarify_start_chat, clarify_refine, clarify_another, the recording start, clarify_retry) still take the sweep's draft locks
-- before the Mirror conversation; against the person's own erasure that can abort one side (data stays correct). Recorded as a known limitation in P1733.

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
       -- P1733 r10: only the thread's newest press may show its set; a newer press, whatever its outcome, hides the older list
       -- P1733 r11: a set whose press card was deleted (press_draft_id set NULL by the foreign key) is compared by its own creation time
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts n LEFT JOIN public.clarify_drafts p ON p.id = s.press_draft_id -- P1733 r11
                        WHERE n.thread_root_id = s.thread_root_id AND n.is_press -- P1733 r11
                          AND CASE WHEN p.id IS NULL THEN n.created_at > s.created_at -- P1733 r11
                                   ELSE (n.created_at, n.id) > (p.created_at, p.id) END)), '[]'::jsonb); -- P1733 r11
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;
