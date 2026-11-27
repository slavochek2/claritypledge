-- P1733 fix round 12: get_clarify_topics also hides a set when a newer set of the same owner and thread exists (Codex r14 #2, Gemini r14 #1).
-- client-safe: signature, return shape, security, search_path and grants unchanged; only the WHERE clause changes.
--
-- diffed against: get_clarify_topics: 20261127083218_p1733_fix_round_11.sql (the lines marked P1733 r12 changed).
--
-- Rounds 10 and 11 compared a set only with the press drafts that still exist. clarify_draft_delete hard-deletes a draft, so with both press cards deleted
-- (set A's, then set B's) nothing newer than A survived and the read returned A and B together. Sets are stored at their press's completion and presses of
-- one owner run one at a time (clarify_drafts_one_active), so a newer set always means a newer press: hiding the older set follows the round 10 rule and
-- needs no surviving draft. The press drafts compared are now also limited to the set's owner.
--
-- Still open (recorded in P1733 Known limitations): a newer press that stored no set (it found no topics, or failed) hides the older set only while its
-- card exists; once that card is deleted, the newest surviving set is shown again.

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
                        WHERE n.thread_root_id = s.thread_root_id AND n.owner_id = s.owner_id AND n.is_press -- P1733 r12: the set's owner only
                          AND CASE WHEN p.id IS NULL THEN n.created_at > s.created_at -- P1733 r11
                                   ELSE (n.created_at, n.id) > (p.created_at, p.id) END) -- P1733 r11
       -- P1733 r12: a newer set means a newer press, also after that press's card was deleted
       AND NOT EXISTS (SELECT 1 FROM public.clarify_topic_sets o -- P1733 r12
                        WHERE o.thread_root_id = s.thread_root_id AND o.owner_id = s.owner_id -- P1733 r12
                          AND (o.created_at, o.id) > (s.created_at, s.id))), '[]'::jsonb); -- P1733 r12
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;
