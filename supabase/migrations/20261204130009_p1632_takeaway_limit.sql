-- client-safe: no column, name, argument or grant changes; only the body of an internal function changes. The client already reads `message_limit` from get_clarify_thread and shows the too-long toast.
-- depends on 20261203163122_p1632_b2_story_runs_and_publish.sql.
-- diffed against: 20261203163122_p1632_b2_story_runs_and_publish.sql (_clarify_message_limit).
-- existing function redefined: _clarify_message_limit
-- Migration: P1632 round 21. The answer to the takeaway question ("What did you take from it?", thread mode ask_takeaway) becomes a point draft's instruction, and the point run keeps only 500
--   characters of it (_clarify_instruction), so the limit shown to the client is 500 for that mode too, as for a point. The server-side 10,000-character check in clarify_message is left as it is:
--   a client that ignores the limit loses only the tail, as before. Changed line carries "P1632 r21".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- The longest message the thread's state accepts: 500 characters for a point and for the takeaway answer (both become a point's instruction), 10,000 for an answer or a story correction.
CREATE OR REPLACE FUNCTION public._clarify_message_limit(p_root uuid, p_owner uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT CASE WHEN public._clarify_thread_mode(p_root, p_owner) IN ('point', 'ask_takeaway') THEN 500 ELSE 10000 END; -- P1632 r21
$function$;
REVOKE ALL ON FUNCTION public._clarify_message_limit(uuid, uuid) FROM PUBLIC, anon, authenticated;
