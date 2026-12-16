-- client-safe: one new internal function for the service role; no column, name or grant that a client reads changes.
-- depends on 20261127052608_p1733_clarify_topics.sql (clarify_topic_sets).
-- new function: _clarify_topics_no_more
-- Migration: P1632 round 17, decision 28. The model says whether more topics exist. When it says none, the edge function marks the topic set exhausted so
--   "Show 5 more" is not offered (the client already reads more_state 'exhausted'). p_id is the press draft's id or the set's own id. Only an idle set
--   changes: a running or capped set is never touched, and a repeat does nothing.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

CREATE OR REPLACE FUNCTION public._clarify_topics_no_more(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  UPDATE public.clarify_topic_sets s
     SET more_state = 'exhausted', updated_at = now()
   WHERE (s.press_draft_id = p_id OR s.id = p_id) AND s.more_state = 'idle';
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_no_more(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_topics_no_more(uuid) TO service_role;
