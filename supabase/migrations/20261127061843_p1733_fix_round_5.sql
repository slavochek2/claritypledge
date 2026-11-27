-- P1733 fix round 5: _clarify_begin_run settles an abandoned "Show 5 more" after the begin, not before it.
-- client-safe: signature, return value, security, search_path and grants unchanged; only the order of two calls inside it changes.
--
-- diffed against: _clarify_begin_run: 20261127060504_p1733_fix_round_4.sql (that body, the lines marked P1733 r5 changed).
--
-- The finding (self-review of round 4, before any re-review). Round 4 added the sweep at the top of _clarify_begin_run. The sweep locks the owner's stale
-- sets and then their spend rows, and the begin that follows locks the draft, so a begin took set -> draft while erasure takes draft -> set. With a stale
-- "Show 5 more" on a set that erasure also matched, the two could deadlock and PostgreSQL would abort one. The sweep now runs after the begin, which keeps
-- one order everywhere: drafts, then sets, then spend rows. The begin's answer is unchanged, since the sweep only touches "Show 5 more" state.

CREATE OR REPLACE FUNCTION public._clarify_begin_run(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  -- P1733 r4: a pick is routed by the draft's own mark, not by its topic still existing: _clarify_begin_topic fails it source_gone when the topic is gone
  -- (erasure deleted the set), so a pick never falls through to an ordinary draft on the current window
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_draft AND d.topic_pick) -- P1733 r4
     OR EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets s ON s.id = t.set_id
              WHERE t.draft_id = p_draft AND s.press_draft_id IS DISTINCT FROM p_draft) THEN
    v_out := public._clarify_begin_topic(p_draft); -- P1733 r5
  ELSE -- P1733 r5
    v_out := public._clarify_begin(p_draft);
    IF v_out ->> 'status' = 'run' AND COALESCE((SELECT d.is_press FROM public.clarify_drafts d WHERE d.id = p_draft), false) THEN
      v_out := v_out || jsonb_build_object('want_topics', true);
    END IF;
  END IF; -- P1733 r5
  -- P1733 r4: an abandoned "Show 5 more" of this owner is settled at their next press too, not only at their next "Show 5 more".
  -- P1733 r5: after the begin, which holds the draft: drafts, then sets, then spend rows, the order erasure takes them in
  PERFORM public._clarify_topics_sweep(d.owner_id) FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1733 r5
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_begin_run(uuid) TO service_role;
