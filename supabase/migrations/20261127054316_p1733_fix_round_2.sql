-- P1733 fix round 2: a topic's quote is shown only while the owner can still read a row that holds it.
-- client-safe: get_clarify_topics keeps its signature, return shape, volatility, search_path and grants; the 'quote' field is NULL in more cases.
--
-- diffed against: get_clarify_topics: 20261127052608_p1733_clarify_topics.sql (its only definition): that body, except the 'quote' value, marked P1733 r2.
--
-- The finding (automated security review of 20261127052608). A quote is a verbatim copy of another person's words, stored with the topic. get_clarify_topics
-- returned it as stored, so a quote outlived the row it came from: after that message was deleted, or after the owner left the chat (or lost the recording
-- seat), the owner still read the words. Cited lines never had this gap: get_clarify_thread re-reads them live through _clarify_cited_rows and
-- _clarify_cited_recording_rows, which check deleted_at, _chat_access_since and the seat on every read.
--
-- The fix applies the same rule to the quote: it is returned only when one of the topic's rows passes those same two functions now and its text still
-- contains the quote (a row edited since no longer vouches for it). The label is model text made from those words, like a draft's statement and suggestions,
-- which get_clarify_thread returns as stored; it is kept on the same terms (owner only, at most 80 characters, no '#'), and erasure still deletes the set.
-- The quote stays stored, so it shows again if access returns (a re-join), exactly as a cited line does.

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
     WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid), '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_clarify_topics(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clarify_topics(uuid) TO authenticated;
