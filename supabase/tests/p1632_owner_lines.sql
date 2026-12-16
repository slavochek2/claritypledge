-- P1632 test: every path to the owner's lines proves the line is the owner's (spec section 4). Runs inside the caller's transaction (the vitest wrapper rolls it back).
-- Prints NOTICE 'PASS <name>' per check and raises on a failure. The last block is the seen-to-fail CONTROL: it swaps in a function with the proof removed and must LEAK.
DO $t$
DECLARE
  U uuid; O uuid; root public.chat_messages; src uuid; d uuid; res jsonb; txts text[]; conv uuid;
  m_own uuid; m_oth uuid; m_tr uuid; l_two uuid; ids uuid[];
BEGIN
  SELECT c.owner_id, c.id INTO U, conv FROM public.chat_conversations c JOIN public.profiles p ON p.id = c.owner_id WHERE c.kind = 'mirror' AND p.is_verified LIMIT 1;
  SELECT p.id INTO O FROM public.profiles p WHERE p.id <> U LIMIT 1;
  root := public._clarify_new_root(U, '{}');
  src := public._clarify_source_make(U, root.id, 'file', 't.txt', E'Sam Lee: one\n\nPat Kim: two\n\nSam Lee: three\n\nPat Kim: four', false, NULL);
  UPDATE public.clarify_sources SET mode = 'owner_named', owner_label = 'sam lee' WHERE id = src;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (conv, U, 'owner typed') RETURNING id INTO m_own;
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES (conv, O, 'someone else typed') RETURNING id INTO m_oth;
  INSERT INTO public.chat_messages (conversation_id, author_id, body, is_transcription) VALUES (conv, U, 'transcribed line', true) RETURNING id INTO m_tr;
  SELECT l.id INTO l_two FROM public.clarify_source_lines l WHERE l.source_id = src AND l.text = 'two';
  ids := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = src ORDER BY l.n) || ARRAY[m_own, m_oth, m_tr];
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, source_file_id, owner_line_ids)
  VALUES (U, conv, root.id, conv, root.id, 'story', 'queued', src, ids) RETURNING id INTO d;

  -- 1. a source, whatever its mode or label: no line without a tick; the owner's typed chat message
  res := public._clarify_story_begin(d);
  IF res ->> 'status' <> 'run' THEN RAISE EXCEPTION 'FAIL begin did not run: %', res; END IF;
  SELECT array_agg(e ->> 'text' ORDER BY e ->> 'text') INTO txts FROM jsonb_array_elements(res -> 'owner_lines') e;
  IF txts IS DISTINCT FROM ARRAY['owner typed'] THEN RAISE EXCEPTION 'FAIL owner lines were %', txts; END IF;
  RAISE NOTICE 'PASS the typed message only, no line of the source, drops other speaker, someone else chat message, transcribed line';

  -- 2. the same in mode tick
  UPDATE public.clarify_drafts SET state = 'queued', spend_id = NULL, updated_at = now() WHERE id = d;
  UPDATE public.clarify_sources SET mode = 'tick' WHERE id = src;
  res := public._clarify_story_begin(d);
  SELECT array_agg(e ->> 'text' ORDER BY e ->> 'text') INTO txts FROM jsonb_array_elements(res -> 'owner_lines') e;
  IF txts IS DISTINCT FROM ARRAY['owner typed'] THEN RAISE EXCEPTION 'FAIL mode tick lines were %', txts; END IF;
  RAISE NOTICE 'PASS mode tick: source lines are dropped';

  -- 3. a ticked line counts, on this draft
  UPDATE public.clarify_drafts SET state = 'queued', spend_id = NULL, updated_at = now(), ticked_line_ids = ARRAY[l_two] WHERE id = d;
  res := public._clarify_story_begin(d);
  SELECT array_agg(e ->> 'text' ORDER BY e ->> 'text') INTO txts FROM jsonb_array_elements(res -> 'owner_lines') e;
  IF txts IS DISTINCT FROM ARRAY['owner typed', 'two'] THEN RAISE EXCEPTION 'FAIL ticked lines were %', txts; END IF;
  RAISE NOTICE 'PASS a ticked line counts';

  -- 4. CONTROL: the proof removed. The other speaker's line must now reach the run (the test would have failed to catch it).
  CREATE OR REPLACE FUNCTION public._clarify_line_text(p_id text, p_owner uuid, p_d public.clarify_drafts) RETURNS text LANGUAGE sql STABLE SET search_path TO '' AS
    $f$ SELECT l.text FROM public.clarify_source_lines l WHERE l.id::text = p_id AND l.owner_id = p_owner UNION ALL SELECT m.body FROM public.chat_messages m WHERE m.id::text = p_id LIMIT 1 $f$;
  UPDATE public.clarify_drafts SET state = 'queued', spend_id = NULL, updated_at = now(), ticked_line_ids = '{}' WHERE id = d;
  UPDATE public.clarify_sources SET mode = 'owner_named' WHERE id = src;
  res := public._clarify_story_begin(d);
  SELECT array_agg(e ->> 'text' ORDER BY e ->> 'text') INTO txts FROM jsonb_array_elements(res -> 'owner_lines') e;
  IF txts @> ARRAY['four', 'someone else typed', 'transcribed line'] THEN
    RAISE NOTICE 'PASS control: without the proof the other speaker, another person and the transcribed line all LEAK (%)', txts;
  ELSE
    RAISE EXCEPTION 'FAIL control did not leak, so the test above proves nothing: %', txts;
  END IF;
END
$t$;
