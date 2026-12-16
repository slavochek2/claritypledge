-- client-safe: no column, argument or grant changes; only the body of one internal function. The run's begin result (read by the edge function only) gains one key, `picked`, true for a draft made
--   from a tapped guess.
-- depends on 20261204130002_p1632_guesses.sql (guess_picked) and 20261204130007_p1632_picked_intention.sql (clarify_guess_pick sets it on the draft it makes).
-- diffed against: 20261204130002_p1632_guesses.sql (_clarify_begin_run, the latest definition: no later migration redefines it).
-- existing function redefined: _clarify_begin_run
-- Migration: P1632 round 15 (decision 29). The point run of a picked point guess (places D and E) must know it was tapped, so the edge function can retry a refusal once and then fail it with Retry,
--   never showing the owner "No clear disagreement here" to the Mirror's own suggestion. Changed lines carry "P1632 r26".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
  v_rd  public.clarify_drafts; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632
  IF v_rd.run_kind = 'guess' THEN -- P1632 r15
    RETURN public._clarify_guess_begin(p_draft); -- P1632 r15
  END IF; -- P1632 r15
  -- P1733 r4: a pick is routed by the draft's own mark, not by its topic still existing: _clarify_begin_topic fails it source_gone when the topic is gone
  -- (erasure deleted the set), so a pick never falls through to an ordinary draft on the current window
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_draft AND d.topic_pick) -- P1733 r4
     OR EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    v_out := public._clarify_begin_topic(p_draft); -- P1733 r5
  ELSE -- P1733 r5
    IF v_rd.kind = 'story' THEN -- P1632
      v_out := public._clarify_story_begin(p_draft); -- P1632
    ELSIF EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = v_rd.source_file_id AND s.kind = 'file') -- P1632: a paste is split inside _clarify_begin
       OR (v_rd.source_file_id IS NULL AND v_rd.is_press AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = v_rd.thread_root_id AND r.forward_snapshot ? 'file_expired')) THEN -- P1632: an expired file's press never reads anything else
      v_out := public._clarify_begin_file(p_draft); -- P1632
    ELSE -- P1632
      v_out := public._clarify_begin(p_draft);
    END IF; -- P1632
    IF v_out ->> 'status' = 'run' AND COALESCE(v_rd.is_press, false) THEN -- P1632: read once, above
      v_out := v_out || jsonb_build_object('want_topics', true);
      IF public._clarify_verified(v_rd.owner_id) THEN -- P1632: an unverified account is offered no story
        v_out := v_out || jsonb_build_object('want_reasons', true); -- P1632
      END IF; -- P1632
    END IF;
  END IF; -- P1733 r5
  -- P1733 r4: an abandoned "Show 5 more" of this owner is settled at their next press too, not only at their next "Show 5 more".
  -- P1733 r5: after the begin, which holds the draft: drafts, then sets, then spend rows, the order erasure takes them in
  PERFORM public._clarify_topics_sweep(d.owner_id) FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1733 r5
  IF v_out ->> 'status' = 'run' AND v_rd.guess_picked IS NOT NULL THEN -- P1632 r26 (decision 29): a draft made from a tapped guess says so; its run is never allowed to end as a refusal
    v_out := v_out || jsonb_build_object('picked', true); -- P1632 r26
  END IF; -- P1632 r26
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_run(uuid) FROM PUBLIC, anon, authenticated;
