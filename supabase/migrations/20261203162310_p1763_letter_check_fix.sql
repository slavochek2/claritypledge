-- P1763: the letter check no longer calls _letter_audience_admits, which exists only on TEST (P1181, parked).
-- diffed against: 20261203153300_p1763_report_letters.sql
-- client-safe: same signature and replies.
CREATE OR REPLACE FUNCTION public.submit_report(p_kind text, p_item_id uuid, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_orig  uuid;
  v_body  text;
  v_ref   text;
  v_no    jsonb := jsonb_build_object('ok', false, 'reference', NULL, 'code', 'not_available');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = '42501';
  END IF;
  -- One report at a time per person, so the cap and the repeat check cannot race.
  PERFORM pg_advisory_xact_lock(hashtextextended('report:' || v_uid::text, 0));
  DELETE FROM public.report_attempts a WHERE a.user_id = v_uid AND a.at < now() - interval '1 day';
  IF (SELECT count(*) FROM public.report_attempts a WHERE a.user_id = v_uid) >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reference', NULL, 'code', 'daily_limit');
  END IF;
  PERFORM 1 FROM public.profiles p WHERE p.id = v_uid FOR KEY SHARE;
  IF NOT FOUND THEN RETURN v_no; END IF; -- signed in, but the account was just deleted
  INSERT INTO public.report_attempts (user_id) VALUES (v_uid);

  -- From here every refusal returns, never raises, so the attempt stays counted.
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'hate', 'sexual', 'illegal', 'other')
     OR char_length(p_note) > 1000 THEN
    RETURN v_no;
  END IF;
  IF p_kind = 'letter' THEN
    -- A sent letter, for whoever may read it: its receiver, or anyone when it is sent to many (the same rule as
    -- get_letter_for_public_reading). The copy is the text as sent,
    -- and only the sender's own: another person's story or point in the letter could not be erased with them.
    SELECT l.sender_id, (
        SELECT string_agg(concat_ws(E'\n\n',
            CASE WHEN st.author_id = l.sender_id THEN COALESCE(n.point_config->>'storyText', v.content) END,
            (SELECT string_agg(p.value->>'text', E'\n\n' ORDER BY p.ordinality)
               FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.point_config->'points') = 'array' THEN n.point_config->'points' END) WITH ORDINALITY p
               JOIN public.points o ON o.id::text = p.value->>'id' AND o.first_validator_id = l.sender_id
              WHERE p.value->>'hidden' IS DISTINCT FROM 'true')), E'\n\n' ORDER BY n.position)
          FROM public.letter_story_snapshots n
          JOIN public.stories st ON st.id = n.story_id
          LEFT JOIN public.story_versions v ON v.id = n.version_id
         WHERE n.letter_id = l.id)
      INTO v_owner, v_body
      FROM public.clarity_letters l
     WHERE l.id = p_item_id AND l.status = 'sealed'
       AND (public._is_letter_receiver(l.id, v_uid) OR l.mode = 'one-to-many');
  ELSE
    SELECT r.owner_id, r.origin_id, r.body INTO v_owner, v_orig, v_body FROM public._report_read(p_kind, p_item_id) r;
  END IF;
  -- Only a point may have no owner (it stays public after its writer leaves). Any other text with no owner,
  -- such as an AI reply, could not be erased with anyone's account.
  IF NOT FOUND OR v_owner = v_uid OR (v_owner IS NULL AND p_kind <> 'point') THEN
    RETURN v_no;
  END IF;
  SELECT r.reference INTO v_ref FROM public.reports r
   WHERE r.reporter_id = v_uid AND r.kind = p_kind AND r.item_id = p_item_id AND r.status = 'open';
  IF v_ref IS NULL THEN
    -- Holds the rows of the people involved, so a deletion under way cannot leave a copy behind.
    IF v_owner IS NOT NULL THEN
      PERFORM 1 FROM public.profiles p WHERE p.id = v_owner FOR KEY SHARE;
      IF NOT FOUND THEN RETURN v_no; END IF;
    END IF;
    IF v_orig IS NOT NULL THEN
      PERFORM 1 FROM public.profiles p WHERE p.id = v_orig FOR KEY SHARE;
      IF NOT FOUND THEN RETURN v_no; END IF;
    END IF;
    INSERT INTO public.reports (reporter_id, reported_id, origin_id, kind, item_id, reason, note, copy, copy_cut)
    VALUES (v_uid, v_owner, v_orig, p_kind, p_item_id, p_reason, CASE WHEN v_owner IS NOT NULL THEN NULLIF(btrim(p_note), '') END, 
            CASE WHEN v_owner IS NOT NULL THEN left(v_body, 5000) END, v_owner IS NOT NULL AND char_length(COALESCE(v_body, '')) > 5000)
    RETURNING reference INTO v_ref;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reference', v_ref, 'code', 'sent');
END $$;
