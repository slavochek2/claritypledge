-- client-safe: no column, name, argument or grant changes; only a server body changes (the jsonb it builds gains point.owner_position).
-- depends on 20261204130003_p1632_guess_erase_guard.sql.
-- diffed against: 20261204130003_p1632_guess_erase_guard.sql (_clarify_guess_context)
-- existing function redefined: _clarify_guess_context
-- Migration: P1632 round 18. A guess is the owner's voice about the owner's own stance. The guess context carries the owner's vote on the point
--   (point.owner_position: agree, disagree or unsure, null when none), and the owner's own lines get 60 of the 100 places in `rows`, others' lines 40, so a long
--   pasted conversation of someone else cannot crowd the owner's words out. A round or session marker row (system_kind set) is never a row of the context. A changed line carries "P1632 r18".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

CREATE OR REPLACE FUNCTION public._clarify_guess_context(p_d public.clarify_drafts)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_t      public.clarify_thread_starts;
  v_basis  public.clarify_drafts;
  v_place  text := p_d.guess_place;
  v_pid    uuid;
  v_sid    uuid;
  v_ids    uuid[] := '{}';
  v_point  jsonb;
  v_story  jsonb;
  v_doc    jsonb;
  v_rows   jsonb := '[]'::jsonb;
  v_own    jsonb := '[]'::jsonb;
  v_chars  integer := 0;
  v_e      record;
BEGIN
  SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_d.thread_root_id AND t.owner_id = p_d.owner_id;
  IF p_d.basis_draft_id IS NOT NULL THEN
    SELECT b.* INTO v_basis FROM public.clarify_drafts b WHERE b.id = p_d.basis_draft_id AND b.owner_id = p_d.owner_id;
  END IF;
  -- the point and the story
  v_pid := COALESCE(CASE WHEN v_place = 'B' THEN v_t.partner_point_id END, p_d.link_point_id, v_basis.point_id, p_d.point_id);
  v_sid := COALESCE(CASE WHEN v_place = 'D' THEN v_t.partner_story_id END, p_d.link_story_id, v_basis.published_story_id);
  IF v_pid IS NOT NULL AND public._clarify_can_read_point(v_pid, p_d.owner_id) THEN
    SELECT jsonb_build_object('id', p.id, 'text', p.statement, -- P1632 r18: the owner's own vote on the point, so a guess explains the owner's stance and never the other side's
             'owner_position', (SELECT CASE WHEN pp.position::text LIKE '%disagree' THEN 'disagree' WHEN pp.position::text LIKE '%agree' THEN 'agree' ELSE 'unsure' END
                                  FROM public.point_positions pp WHERE pp.point_id = p.id AND pp.user_id = p_d.owner_id))
      INTO v_point FROM public.points p WHERE p.id = v_pid;
  END IF;
  IF v_sid IS NOT NULL THEN
    SELECT jsonb_build_object('id', s.id, 'text', left(s.content, 10000)) INTO v_story FROM public.stories s WHERE s.id = v_sid AND s.author_id = p_d.owner_id;
  END IF;
  IF COALESCE(v_t.doc_id, p_d.doc_id) IS NOT NULL THEN
    SELECT jsonb_build_object('id', c.id, 'title', c.title, 'stories', COALESCE((SELECT jsonb_agg(left(s.content, 4000) ORDER BY ds.position)
                                FROM public.doc_stories ds JOIN public.stories s ON s.id = ds.story_id AND s.author_id = p_d.owner_id WHERE ds.doc_id = c.id), '[]'::jsonb))
      INTO v_doc FROM public.clarity_docs c WHERE c.id = COALESCE(v_t.doc_id, p_d.doc_id) AND c.owner_id = p_d.owner_id;
  END IF;
  -- the rows the point came from: what the owner's press read (its sent_ids), for the press behind this question or behind the partner point
  IF v_basis.id IS NOT NULL THEN
    v_ids := COALESCE(v_basis.sent_ids, '{}');
  ELSIF v_pid IS NOT NULL THEN
    SELECT COALESCE(x.sent_ids, '{}') INTO v_ids FROM public.clarify_drafts x WHERE x.owner_id = p_d.owner_id AND x.point_id = v_pid AND x.kind = 'point' ORDER BY x.created_at DESC LIMIT 1;
  END IF;
  FOR v_e IN
    SELECT r.id, r.txt, r.at FROM (SELECT q.*, row_number() OVER (PARTITION BY q.own ORDER BY q.at DESC, q.id) AS rn FROM ( -- P1632 r18: the owner's own lines get 60 of the 100 places, everyone else's 40, so a long pasted conversation cannot crowd the owner out
      SELECT m.id, public._clarify_row_text(m) AS txt, m.created_at AS at, (m.author_id = p_d.owner_id) AS own FROM public.chat_messages m
       WHERE m.id = ANY (COALESCE(v_ids, '{}')) AND m.deleted_at IS NULL AND m.system_kind IS NULL -- P1632 r18: a round or session marker row ("session|...") is no line of anyone
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, p_d.owner_id), 'infinity'::timestamptz)
      UNION ALL
      SELECT l.id, l.text, s.created_at, false FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
       WHERE l.id = ANY (COALESCE(v_ids, '{}')) AND s.owner_id = p_d.owner_id AND s.expires_at > now()) q
     WHERE q.txt IS NOT NULL) r WHERE r.rn <= CASE WHEN r.own THEN 60 ELSE 40 END ORDER BY r.at DESC, r.id LIMIT 100
  LOOP
    EXIT WHEN v_chars + char_length(v_e.txt) > 40000;
    v_chars := v_chars + char_length(v_e.txt);
    v_rows := jsonb_build_array(jsonb_build_object('id', v_e.id, 'text', v_e.txt,
                'who', CASE WHEN public._clarify_line_text(v_e.id::text, p_d.owner_id, p_d) IS NOT NULL THEN 'owner' ELSE 'other' END)) || v_rows; -- oldest first
  END LOOP;
  -- the owner's own earlier replies in this thread
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(m.body, 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_own
    FROM public.chat_messages m WHERE m.thread_root_id = p_d.thread_root_id AND m.author_id = p_d.owner_id AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL;
  RETURN jsonb_build_object('point', v_point, 'story', v_story, 'doc', v_doc, 'rows', v_rows, 'owner_lines', v_own,
    'usable', (v_point IS NOT NULL OR v_story IS NOT NULL OR jsonb_array_length(v_rows) > 0 OR jsonb_array_length(v_own) > 0
               OR jsonb_array_length(COALESCE(v_doc -> 'stories', '[]'::jsonb)) > 0)
              AND CASE v_place WHEN 'A' THEN v_point IS NOT NULL WHEN 'B' THEN v_point IS NOT NULL -- P1632 r16: the thing the question is about must still be there
                               WHEN 'C' THEN v_doc IS NOT NULL WHEN 'D' THEN v_story IS NOT NULL WHEN 'E' THEN v_story IS NOT NULL ELSE true END); -- P1632 r16
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_guess_context(public.clarify_drafts) FROM PUBLIC, anon, authenticated;
