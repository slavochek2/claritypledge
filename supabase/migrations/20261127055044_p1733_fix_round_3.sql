-- P1733 fix round 3: a topic with no `drafted` key no longer stops a later `drafted: true` topic from taking the press draft.
-- client-safe: _clarify_topics_add keeps its signature, return type, security, search_path and grants (service role only); only which topic is linked changes.
--
-- diffed against: _clarify_topics_add: 20261127052608_p1733_clarify_topics.sql (its only definition): that body, except the one line marked P1733 r3.
--
-- The finding (integration test, src/tests/integration/p1733-clarify-topics.test.ts). `(v_el -> 'drafted') = 'true'::jsonb` is NULL when the key is absent, so
-- v_link became NULL and `v_linked := v_linked OR v_link` made v_linked NULL; every later `NOT v_linked` was NULL too, so the topic the model marked drafted was
-- never linked and _clarify_topics_store fell back to the topic sharing most rows with the cited lines, which can be a different topic. The edge function always
-- sends the key (clarify-parse.ts topicsOf), so the live path did not hit it; the server no longer depends on that.

CREATE OR REPLACE FUNCTION public._clarify_topics_add(p_set uuid, p_topics jsonb, p_run integer, p_drafted uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  c_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_s      public.clarify_topic_sets;
  v_el     jsonb;
  v_label  text;
  v_ids    uuid[];
  v_quote  text;
  v_first  timestamptz;
  v_minute integer;
  v_pos    integer;
  v_link   boolean;
  v_linked boolean := false;
  v_added  integer := 0;
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND OR p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' THEN
    RETURN 0;
  END IF;
  SELECT COALESCE(max(t.position), 0) INTO v_pos FROM public.clarify_topics t WHERE t.set_id = p_set;
  FOR v_el IN SELECT x.e FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) ORDER BY x.o LIMIT 20 LOOP
    EXIT WHEN v_added >= 5;
    CONTINUE WHEN jsonb_typeof(v_el) <> 'object';
    CONTINUE WHEN jsonb_typeof(v_el -> 'label') IS DISTINCT FROM 'string' OR jsonb_typeof(v_el -> 'row_ids') IS DISTINCT FROM 'array';
    v_label := btrim(left(btrim(regexp_replace(replace(v_el ->> 'label', '#', ''), '[[:space:]]+', ' ', 'g')), 80));
    CONTINUE WHEN v_label = '';
    -- the cast runs only inside the CASE, on text that has the shape of a uuid
    v_ids := ARRAY(
      SELECT q.u FROM (
        SELECT DISTINCT CASE WHEN jsonb_typeof(e) = 'string' AND (e #>> '{}') ~* c_uuid THEN (e #>> '{}')::uuid END AS u
          FROM jsonb_array_elements(v_el -> 'row_ids') e) q
       WHERE q.u IS NOT NULL AND q.u = ANY (v_s.read_ids)
       ORDER BY q.u LIMIT 20);
    CONTINUE WHEN cardinality(v_ids) = 0;
    v_quote := CASE WHEN jsonb_typeof(v_el -> 'quote') = 'string' THEN NULLIF(btrim(v_el ->> 'quote'), '') END;
    IF v_quote IS NOT NULL AND (char_length(v_quote) > 300 OR NOT (
         (v_s.scope <> 'recording' AND EXISTS (SELECT 1 FROM public.chat_messages m
                                                WHERE m.id = ANY (v_ids) AND strpos(COALESCE(public._clarify_row_text(m), ''), v_quote) > 0))
         OR (v_s.scope = 'recording' AND EXISTS (SELECT 1 FROM public.transcribe_messages x WHERE x.id = ANY (v_ids) AND strpos(x.text, v_quote) > 0)))) THEN
      v_quote := NULL;
    END IF;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = p_set AND t.row_ids = v_ids AND t.quote IS NOT DISTINCT FROM v_quote);
    v_minute := NULL;
    IF v_s.scope = 'recording' AND v_s.rec_start IS NOT NULL THEN
      SELECT min(x.spoken_at) INTO v_first FROM public.transcribe_messages x WHERE x.id = ANY (v_ids);
      IF v_first IS NOT NULL THEN
        v_minute := GREATEST(0, floor(extract(epoch FROM (v_first - v_s.rec_start)) / 60))::integer;
      END IF;
    END IF;
    v_link := p_drafted IS NOT NULL AND NOT v_linked AND COALESCE((v_el -> 'drafted') = 'true'::jsonb, false); -- P1733 r3
    v_pos := v_pos + 1;
    INSERT INTO public.clarify_topics (set_id, position, label, row_ids, quote, anchor_minute, run, draft_id)
    VALUES (p_set, v_pos, v_label, v_ids, v_quote, v_minute, p_run, CASE WHEN v_link THEN p_drafted END);
    v_linked := v_linked OR v_link;
    v_added := v_added + 1;
  END LOOP;
  RETURN v_added;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_topics_add(uuid, jsonb, integer, uuid) FROM PUBLIC, anon, authenticated;
