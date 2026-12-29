-- P1972: the daily limits of the topics page also hold for calls sent at the same moment.
-- diffed against: 20261002170000_p1347_topic_author.sql (add_topic), 20261001180000_p1347_topic_voting.sql (suggest_topic)
-- Both functions keep their body, signature and grants; each gains one line that takes a lock per person before counting.

CREATE OR REPLACE FUNCTION public.add_topic(p_title text, p_note text DEFAULT NULL, p_link text DEFAULT NULL, p_anonymous boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_title text := btrim(COALESCE(p_title, ''));
  v_note  text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_link  text := NULLIF(btrim(COALESCE(p_link, '')), '');
  v_id    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 140 THEN
    RAISE EXCEPTION 'invalid topic' USING ERRCODE = '22023';
  END IF;
  IF v_link IS NOT NULL AND (v_link !~ '^https://' OR char_length(v_link) > 500) THEN
    RAISE EXCEPTION 'invalid link' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 240 THEN  -- now the public description (why ≤ 240)
    RAISE EXCEPTION 'invalid note' USING ERRCODE = '22023';
  END IF;
  -- P1972: one at a time per person, so the count below sees the rows of calls sent at the same moment.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1972:add_topic:' || v_uid::text, 0));
  IF (SELECT count(*) FROM public.topic_candidates
      WHERE created_by = v_uid AND created_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION 'rate limit' USING ERRCODE = '54000';
  END IF;

  -- The comment is the topic's public description; the name shows unless anonymous.
  INSERT INTO public.topic_candidates (title, why, source, created_by, author_public, is_published)
  VALUES (v_title, v_note, 'community', v_uid, NOT COALESCE(p_anonymous, false), true)
  RETURNING id INTO v_id;

  -- The host also gets the comment and the link (the link is not shown publicly).
  IF v_note IS NOT NULL OR v_link IS NOT NULL THEN
    INSERT INTO public.topic_suggestions (user_id, topic_id, body, link)
    VALUES (v_uid, v_id, COALESCE(v_note, '(link only)'), v_link);
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.suggest_topic(p_topic_id uuid, p_body text, p_link text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_link text := NULLIF(btrim(COALESCE(p_link, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in required' USING ERRCODE = '42501';
  END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'invalid suggestion' USING ERRCODE = '22023';
  END IF;
  IF v_link IS NOT NULL AND (v_link !~ '^https://' OR char_length(v_link) > 500) THEN
    RAISE EXCEPTION 'invalid link' USING ERRCODE = '22023';
  END IF;
  IF p_topic_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.topic_candidates WHERE id = p_topic_id AND is_published) THEN
    RAISE EXCEPTION 'topic not open' USING ERRCODE = 'P0002';
  END IF;
  -- P1972: one at a time per person, so the count below sees the rows of calls sent at the same moment.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1972:suggest_topic:' || v_uid::text, 0));
  IF (SELECT count(*) FROM public.topic_suggestions
      WHERE user_id = v_uid AND created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION 'rate limit' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.topic_suggestions (user_id, topic_id, body, link)
  VALUES (v_uid, p_topic_id, btrim(p_body), v_link);
END;
$$;
