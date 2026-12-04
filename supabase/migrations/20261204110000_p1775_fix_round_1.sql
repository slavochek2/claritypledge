-- P1775 review round 1: an anchor-less New point thread stays anchor-less when its root is deleted.
-- diffed against: 20261204100000_p1775_new_point_without_anchor.sql (_clarify_newpoint_source)
-- client-safe: an internal helper no client calls; same signature and grants
-- The helper used to require a live root in the owner's Mirror. Deleting the root then made it return NULL, and _clarify_begin read the source chat
-- as an anchored whole-chat run (review F1). The recorded source chat now comes from the thread row alone; clarify_start_chat is its only writer,
-- and it writes the column only for a root it made in the owner's Mirror.
CREATE OR REPLACE FUNCTION public._clarify_newpoint_source(p_root uuid, p_uid uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT t.source_conversation_id FROM public.clarify_threads t
   WHERE t.root_id = p_root AND t.owner_id = p_uid AND t.scope = 'chat' AND t.source_conversation_id IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public._clarify_newpoint_source(uuid, uuid) FROM PUBLIC, anon, authenticated;

