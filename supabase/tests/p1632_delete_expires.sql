-- P1632 test: deleting a file's thread, or a pasted message, ends the stored text; an ordinary delete and an edit touch nothing. Needs p1632_helpers.sql first.
DO $t$
DECLARE
  u uuid := pg_temp.u(); r jsonb; d uuid; src uuid; src2 uuid; root uuid; other uuid; n integer;
  talk text := E'Testa Ownerman: alpha mine\n\nPat Kim: beta theirs\n\nTesta Ownerman: gamma mine\n\nPat Kim: delta theirs';
BEGIN
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'talk.txt', talk));
  d := (r ->> 'draft_id')::uuid; src := (r ->> 'source_id')::uuid; root := (pg_temp.d(d)).thread_root_id;
  UPDATE public.clarify_drafts SET state = 'failed' WHERE id = d;
  other := pg_temp.msg(u, 'P1632 an ordinary message');
  PERFORM pg_temp.rpc(u, format('public.delete_chat_message(%L)', other));
  UPDATE public.chat_messages SET edited_at = now() WHERE id = root;
  PERFORM public._canvas_draft_material_expire();
  PERFORM pg_temp.chk('CONTROL: another message deleted, the root edited: the text stays', (SELECT expires_at > now() FROM public.clarify_sources WHERE id = src));

  PERFORM pg_temp.rpc(u, format('public.delete_chat_message(%L)', root));
  PERFORM pg_temp.chk('thread deleted: unreadable at once', (SELECT expires_at < now() FROM public.clarify_sources WHERE id = src));
  PERFORM public._canvas_draft_material_expire();
  SELECT count(*) INTO n FROM public.clarify_source_lines WHERE source_id = src;
  PERFORM pg_temp.chk('thread deleted: the next hourly run removes the text', n = 0 AND NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = src), n::text);
  PERFORM pg_temp.chk('and no draft holds its words', NOT EXISTS (SELECT 1 FROM public.clarify_drafts WHERE id = d), (SELECT jsonb_strip_nulls(to_jsonb(x))::text FROM public.clarify_drafts x WHERE x.id = d));
  PERFORM pg_temp.chk('the deleted line shows no words', (SELECT body IS NULL AND deleted_at IS NOT NULL FROM public.chat_messages WHERE id = root));

  r := pg_temp.rpc(u, 'public.clarify_start_story(''story'')');
  root := (r ->> 'thread_root_id')::uuid;
  r := pg_temp.rpc(u, format('public.clarify_message(%L, %L)', root, talk));
  SELECT s.id, s.message_id INTO src2, other FROM public.clarify_sources s WHERE s.thread_root_id = root AND s.kind = 'paste';
  PERFORM pg_temp.chk('a paste is kept as a source and as a message', src2 IS NOT NULL AND (SELECT body LIKE '%beta theirs%' FROM public.chat_messages WHERE id = other), r::text);
  PERFORM pg_temp.rpc(u, format('public.delete_chat_message(%L)', other));
  PERFORM public._canvas_draft_material_expire();
  PERFORM pg_temp.chk('pasted message deleted: the text goes too', NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id = src2) AND (SELECT body IS NULL FROM public.chat_messages WHERE id = other));
  PERFORM pg_temp.chk('nobody may call the trigger function', NOT has_function_privilege('authenticated', 'public._clarify_source_expire_on_delete()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._clarify_source_expire_on_delete()', 'EXECUTE'));
END $t$;
-- a file whose thread was deleted never stops the job for anybody else
DO $t$
DECLARE u uuid := pg_temp.u(); o uuid := pg_temp.o(); r jsonb; a uuid; b uuid;
BEGIN
  UPDATE public.clarify_drafts SET state = 'failed' WHERE owner_id IN (u, o) AND state IN ('queued', 'running');
  r := pg_temp.rpc(u, format('public.clarify_start_file(%L, %L)', 'a.txt', E'My own words, line one.\n\nLine two of mine.')); a := (r ->> 'source_id')::uuid;
  r := pg_temp.rpc(o, format('public.clarify_start_file(%L, %L)', 'b.txt', E'Other words, line one.\n\nLine two of theirs.')); b := (r ->> 'source_id')::uuid;
  PERFORM pg_temp.chk('two people, two files', a IS NOT NULL AND b IS NOT NULL);
  PERFORM pg_temp.rpc(u, format('public.delete_chat_message(%L)', (SELECT thread_root_id FROM public.clarify_sources WHERE id = a)));
  UPDATE public.clarify_sources SET expires_at = now() - interval '1 second' WHERE id = b;
  PERFORM public._canvas_draft_material_expire();
  PERFORM pg_temp.chk('both are gone', NOT EXISTS (SELECT 1 FROM public.clarify_sources WHERE id IN (a, b)));
  PERFORM pg_temp.chk('the live thread says the file expired', (SELECT count(*) = 1 FROM public.chat_messages m WHERE m.author_id = o AND m.kind = 'clarify' AND m.deleted_at IS NULL AND m.created_at > now() - interval '1 minute' AND (m.forward_snapshot ->> 'file_expired')::boolean));
END $t$;
