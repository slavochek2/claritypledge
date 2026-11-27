-- P1733 fix round 8: index clarify_topic_sets.mirror_conversation_id, the one foreign key on the table without one.
-- client-safe: an index only; no function, grant or column changes.
--
-- The finding (Gemini, final branch review). The column REFERENCES chat_conversations(id) ON DELETE CASCADE. Erasure deletes the person's Mirror
-- conversation, and each such delete then scans every topic set of every person to find the ones to cascade. The other foreign keys
-- (owner_id, thread_root_id, press_draft_id) are already indexed.

CREATE INDEX IF NOT EXISTS clarify_topic_sets_mirror_conversation_idx ON public.clarify_topic_sets (mirror_conversation_id);
