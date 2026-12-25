-- diffed against: 20261225043625_p1915_letter_seal_row_lock.sql (seal_and_send_letter, its newest
--   definition; the body below is that one with the story filter narrowed, in both places) and
--   20260403224331_p581_clarity_letters.sql STEP 7 (the INSERT and UPDATE policies on
--   clarity_letters, unchanged since; 20260420130000 replaced the DELETE policy only)
--
-- client-safe: the client writes clarity_letters in one place, createLetter in
--   src/app/data/letters-service.ts: an insert of source_doc_id, sender_id and mode, with no
--   status (the column default is 'draft'), from a doc the compose page has already loaded for
--   that member. It never updates the table; its two deletes use the DELETE policy, which this
--   file does not touch. The seal keeps its signature, return value, grants and messages; it and
--   every server-role writer are not governed by these policies.
--
-- P1915: letters: a letter starts as a draft from a doc its sender can open, and carries another
-- account's private story only when that account is a registered agent.
--
-- 1. seal_and_send_letter. A story is copied when it is public, or the sender wrote it, or it
--    sits in the sender's own doc AND its author is a registered agent account (P1212: an
--    agent's reading placed there by a server write). The previous form trusted every link in
--    the sender's own doc.
--
-- 2. clarity_letters. A member creates a letter as a draft only, from their own doc or a public
--    one, and an edit must leave it a draft with such a source. Sealing is the seal function's
--    job. Every earlier condition of both policies is kept.
--
-- Specifics: .private/docs/security-audit-2026-12-25.md.

-- ============================================================================
-- seal_and_send_letter
-- ============================================================================
CREATE OR REPLACE FUNCTION seal_and_send_letter(
  p_letter_id      UUID,
  p_predictions    JSONB DEFAULT '[]'::jsonb,
  p_deliveries     JSONB DEFAULT '[]'::jsonb,
  p_responses_mode TEXT DEFAULT 'invite'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sender_id           UUID;
  v_sender_email        TEXT;
  v_mode                TEXT;
  v_letter_status       TEXT;
  v_source_doc_id       UUID;
  v_pred                JSONB;
  v_del                 JSONB;
  v_receiver_email      TEXT;
  v_receiver_profile_id UUID;
  v_desynced_stories    TEXT;
  v_is_admin            BOOLEAN;  -- P975 (restored from P914)
  v_delivery_id         UUID;     -- P1650
  v_post_ids            UUID[] := '{}';  -- P1650: deliveries to post a card for, after the seal
  v_post_names          TEXT[] := '{}';  -- P1650 fix: what the sender typed for each of them (NULL = picked from the list)
  v_post_id             UUID;     -- P1650
  v_post_status         TEXT;     -- P1650
  v_skipped             JSONB := '[]'::jsonb;  -- P1650
  v_i                   INTEGER;  -- P1650 fix
  v_source_owner_id     UUID;     -- P1915
BEGIN
  -- Validate p_responses_mode before any writes (don't rely on CHECK for error message)
  IF p_responses_mode NOT IN ('off', 'invite', 'push') THEN
    RAISE EXCEPTION 'Invalid responses_mode: %. Must be one of: off, invite, push', p_responses_mode;
  END IF;

  SELECT sender_id, mode, status, source_doc_id
  INTO v_sender_id, v_mode, v_letter_status, v_source_doc_id
  FROM clarity_letters
  WHERE id = p_letter_id
  FOR UPDATE;  -- P1915: hold the row, so the doc checked below is the doc that is sealed

  IF v_sender_id IS NULL THEN
    RAISE EXCEPTION 'Letter not found: %', p_letter_id;
  END IF;

  IF v_sender_id != auth.uid() THEN
    RAISE EXCEPTION 'Only the letter sender can seal this letter';
  END IF;

  IF v_letter_status != 'draft' THEN
    RAISE EXCEPTION 'Letter is already sealed or expired (status: %)', v_letter_status;
  END IF;

  -- P1915: a letter is built from a doc its sender can open: their own, or a public one.
  -- NOT FOUND, never a comparison, so a missing value cannot pass.
  SELECT d.owner_id INTO v_source_owner_id
  FROM clarity_docs d
  WHERE d.id = v_source_doc_id
    AND (d.owner_id = v_sender_id OR d.visibility = 'public'::content_visibility);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Letter source is not available to the sender';
  END IF;

  SELECT email INTO v_sender_email
  FROM auth.users
  WHERE id = v_sender_id;

  -- P975 (restored from P914): resolve admin bypass once, up front.
  SELECT COALESCE(p.is_admin, false) INTO v_is_admin
  FROM profiles p
  WHERE p.id = v_sender_id;

  -- P833: pre-flight desync check.
  SELECT string_agg(s.id::text, ', ' ORDER BY s.id)
  INTO v_desynced_stories
  FROM doc_stories ds
  JOIN stories s ON s.id = ds.story_id
  LEFT JOIN profiles ap ON ap.id = s.author_id
  LEFT JOIN story_versions sv
    ON sv.story_id = s.id AND sv.version_number = s.current_version
  WHERE ds.doc_id = v_source_doc_id
    AND (v_mode = 'one-to-one' OR s.visibility = 'public'::content_visibility)
    -- P1915: only a story the sender may read: a public one, their own, or a registered
    -- agent's story in their own doc
    AND (s.visibility = 'public'::content_visibility
         OR s.author_id = v_sender_id
         OR (v_source_owner_id = v_sender_id
             AND EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = s.author_id)))
    AND sv.id IS NULL;

  IF v_desynced_stories IS NOT NULL THEN
    RAISE EXCEPTION
      'seal_and_send_letter: story_versions desync for story_id(s): % — run backfill before sealing',
      v_desynced_stories;
  END IF;

  -- P952 AD-2: write responses_mode in-transaction, after ownership check
  UPDATE clarity_letters
  SET responses_mode = p_responses_mode
  WHERE id = p_letter_id;

  INSERT INTO letter_story_snapshots (letter_id, story_id, version_id, position, point_config, visibility)
  SELECT
    p_letter_id,
    ds.story_id,
    sv.id,
    ds.position,
    jsonb_build_object(
      'storyText', COALESCE(sv.content, ''),
      'imageUrl', COALESCE(s.image_url, ''),
      'videoUrl', COALESCE(s.video_url, ''),
      'videoQuotes', COALESCE(s.video_quotes, '{"quotes": [], "durationSeconds": null}'::jsonb),
      'storyAuthorId', s.author_id::text,
      'storyAuthorName', COALESCE(ap.name, ''),
      'points', COALESCE(
        (SELECT jsonb_agg(
          jsonb_build_object(
            'id', pt.id::text,
            'text', pt.statement,
            'authorPosition', (
              SELECT pp.position::text
              FROM point_positions pp
              WHERE pp.point_id = pt.id AND pp.user_id = v_sender_id
              LIMIT 1
            ),
            'visibility', pt.visibility::text,
            'hidden', COALESCE((ds.point_config->'hidden')::jsonb ? pt.id::text, false)
          ) ORDER BY sp.created_at
        )
        FROM story_points sp
        JOIN points pt ON pt.id = sp.point_id
        WHERE sp.story_id = ds.story_id
          AND pt.superseded_by IS NULL
          -- P1515: never copy the statement of a private point the sender does not own. Anyone
          -- may link their own story to a point id they know, so without this a letter would
          -- carry another person's private statement in its snapshot.
          AND (pt.visibility = 'public'::content_visibility OR pt.first_validator_id = v_sender_id)
          -- P1631 letter: a point that was ever published into a chat has no link; it stays out of the snapshot, so no token response can reach it
          AND NOT EXISTS (SELECT 1 FROM public.point_chat_shares pcs WHERE pcs.point_id = pt.id) -- P1631 letter
          AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts cdr WHERE cdr.point_id = pt.id) -- P1631 adversary fixes: a Clarify point (published or not) never travels through a letter
        ), '[]'::jsonb
      ),
      'order', COALESCE(ds.point_config->'order', '[]'::jsonb),
      'hidden', COALESCE(ds.point_config->'hidden', '[]'::jsonb),
      'lead_count', CASE
        WHEN jsonb_typeof(ds.point_config->'lead_count') = 'number'
          THEN to_jsonb(GREATEST(0, floor((ds.point_config->>'lead_count')::numeric)::int))
        ELSE '1'::jsonb
      END
    ),
    s.visibility::text
  FROM doc_stories ds
  JOIN stories s ON s.id = ds.story_id
  LEFT JOIN profiles ap ON ap.id = s.author_id
  JOIN story_versions sv ON sv.story_id = s.id AND sv.version_number = s.current_version
  WHERE ds.doc_id = v_source_doc_id
    AND (v_mode = 'one-to-one' OR s.visibility = 'public'::content_visibility)
    -- P1915: only a story the sender may read: a public one, their own, or a registered
    -- agent's story in their own doc
    AND (s.visibility = 'public'::content_visibility
         OR s.author_id = v_sender_id
         OR (v_source_owner_id = v_sender_id
             AND EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = s.author_id)))
  ON CONFLICT (letter_id, story_id) DO NOTHING;
  -- the snapshot's `order` and `hidden` arrays keep only ids that are in its own `points`: the id of a point left out above (a Clarify point, a chat-published point, a foreign private point) must not reach the recipient -- P1631 adversary fixes
  UPDATE letter_story_snapshots lss SET point_config = lss.point_config || jsonb_build_object( -- P1631 adversary fixes
    'order', COALESCE((SELECT jsonb_agg(o.v ORDER BY o.n) -- P1631 adversary fixes
                         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(lss.point_config->'order') = 'array' THEN lss.point_config->'order' ELSE '[]'::jsonb END) WITH ORDINALITY o(v, n) -- P1631 adversary fixes
                        WHERE o.v IN (SELECT kp->'id' FROM jsonb_array_elements(lss.point_config->'points') kp)), '[]'::jsonb), -- P1631 adversary fixes
    'hidden', COALESCE((SELECT jsonb_agg(h.v ORDER BY h.n) -- P1631 adversary fixes
                         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(lss.point_config->'hidden') = 'array' THEN lss.point_config->'hidden' ELSE '[]'::jsonb END) WITH ORDINALITY h(v, n) -- P1631 adversary fixes
                        WHERE h.v IN (SELECT kp->'id' FROM jsonb_array_elements(lss.point_config->'points') kp)), '[]'::jsonb)) -- P1631 adversary fixes
   WHERE lss.letter_id = p_letter_id; -- P1631 adversary fixes

  FOR v_pred IN SELECT * FROM jsonb_array_elements(p_predictions)
  LOOP
    INSERT INTO letter_predictions (letter_id, delivery_id, story_id, prediction)
    VALUES (
      p_letter_id,
      CASE WHEN v_pred->>'delivery_id' IS NOT NULL
        THEN (v_pred->>'delivery_id')::UUID
        ELSE NULL
      END,
      (v_pred->>'story_id')::UUID,
      (v_pred->>'prediction')::INTEGER
    )
    ON CONFLICT ON CONSTRAINT letter_predictions_unique DO NOTHING;
  END LOOP;

  FOR v_del IN SELECT * FROM jsonb_array_elements(p_deliveries)
  LOOP
    v_receiver_email := v_del->>'receiver_email';
    v_receiver_profile_id := NULLIF(v_del->>'receiver_profile_id', '')::UUID;

    IF v_receiver_email IS NULL AND v_receiver_profile_id IS NOT NULL THEN
      IF v_receiver_profile_id = v_sender_id THEN
        RAISE EXCEPTION 'Cannot send a letter to yourself (receiver matches sender)';
      END IF;
      -- P975 (restored from P914): relationship-scope gate. A non-admin sender may
      -- only resolve the email of a profile inside their relationship scope. Blocks
      -- the email-harvesting oracle that the gateless P952 4-arg overload reopened.
      -- NOT EXISTS (never NOT IN): a NULL in the scope set would make NOT IN return
      -- NULL (treated as not-true), silently failing open.
      IF NOT v_is_admin
         AND NOT EXISTS (
           SELECT 1 FROM public.p878_relationship_scope(v_sender_id) s
           WHERE s = v_receiver_profile_id
         ) THEN
        RAISE EXCEPTION 'Recipient is not in your relationship scope';
      END IF;
      SELECT email INTO v_receiver_email
      FROM profiles
      WHERE id = v_receiver_profile_id;
      IF v_receiver_email IS NULL THEN
        RAISE EXCEPTION 'Recipient profile has no resolvable email';
      END IF;
    ELSIF v_receiver_email IS NOT NULL THEN
      IF v_receiver_email = v_sender_email THEN
        RAISE EXCEPTION 'Cannot send a letter to yourself (receiver_email matches sender)';
      END IF;
      v_receiver_profile_id := NULL;
      SELECT id INTO v_receiver_profile_id
      FROM profiles
      WHERE lower(email) = lower(v_receiver_email)
      LIMIT 1;
    END IF;

    v_delivery_id := NULL; -- P1650: a conflicting insert returns no row; never carry the previous id
    INSERT INTO letter_deliveries (
      letter_id, receiver_email, receiver_name,
      receiver_profile_id, invitation_expires_at,
      created_by_sender -- P1650: the sender made this row
    )
    VALUES (
      p_letter_id,
      v_receiver_email,
      v_del->>'receiver_name',
      v_receiver_profile_id,
      now() + interval '7 days',
      true -- P1650
    )
    ON CONFLICT (letter_id, receiver_email) WHERE receiver_email IS NOT NULL DO NOTHING
    RETURNING id INTO v_delivery_id; -- P1650

    IF v_delivery_id IS NOT NULL AND v_receiver_profile_id IS NOT NULL THEN
      v_post_ids := v_post_ids || v_delivery_id; -- P1650
      -- P1650 fix: the label the sender typed. The typed name, else the typed email; NULL when the sender picked a person
      -- from the list (the email in v_receiver_email was then resolved by the server and must never be returned).
      -- P1650 review: a whitespace-only typed name or email counts as empty.
      v_post_names := v_post_names || COALESCE(NULLIF(btrim(v_del->>'receiver_name'), ''), NULLIF(btrim(v_del->>'receiver_email'), ''))::text;
    END IF;
  END LOOP;

  UPDATE clarity_letters
  SET status = 'sealed', sealed_at = now()
  WHERE id = p_letter_id;

  -- P1650: a card in each invited recipient's 1:1 (one-to-one AND one-to-many letters), after the letter is sealed.
  -- Sealing must never fail because of chat: a failure is a warning and the recipient is reported as skipped.
  FOR v_i IN 1 .. cardinality(v_post_ids)
  LOOP
    v_post_id := v_post_ids[v_i];
    BEGIN
      v_post_status := public._chat_post_letter_delivery(v_post_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'seal_and_send_letter: chat message not posted (%)', SQLERRM;
      v_post_status := 'skipped';
    END;
    IF v_post_status = 'skipped' THEN
      -- P1650 fix: exactly {delivery_id, name}; never a profile id, never a server-resolved email.
      -- P1650 review: never an empty name.
      v_skipped := v_skipped || jsonb_build_array((
        SELECT jsonb_build_object(
                 'delivery_id', d.id,
                 'name', COALESCE(v_post_names[v_i], NULLIF(btrim(pr.name), ''), 'this recipient'))
          FROM letter_deliveries d
          LEFT JOIN profiles pr ON pr.id = d.receiver_profile_id
         WHERE d.id = v_post_id));
    END IF;
  END LOOP;

  RETURN jsonb_build_object('sealed', true, 'skipped', v_skipped);
END;
$$;

REVOKE ALL ON FUNCTION seal_and_send_letter(UUID, JSONB, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION seal_and_send_letter(UUID, JSONB, JSONB, TEXT) TO authenticated;

-- ============================================================================
-- clarity_letters: a member writes drafts, from a doc they can open
-- ============================================================================
DROP POLICY IF EXISTS "Verified users can create letters" ON public.clarity_letters;
CREATE POLICY "Verified users can create letters"
  ON public.clarity_letters FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL
    AND sender_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_verified = true)
    AND status = 'draft'
    AND EXISTS (
      SELECT 1 FROM public.clarity_docs d
      WHERE d.id = source_doc_id
        AND (d.owner_id = auth.uid() OR d.visibility = 'public'::public.content_visibility)
    )
  );

DROP POLICY IF EXISTS "Sender can update draft letters" ON public.clarity_letters;
CREATE POLICY "Sender can update draft letters"
  ON public.clarity_letters FOR UPDATE
  USING (sender_id = auth.uid() AND status = 'draft')
  WITH CHECK (
    sender_id = auth.uid()
    AND status = 'draft'
    AND EXISTS (
      SELECT 1 FROM public.clarity_docs d
      WHERE d.id = source_doc_id
        AND (d.owner_id = auth.uid() OR d.visibility = 'public'::public.content_visibility)
    )
  );

DO $$
DECLARE
  v_name text;
  v_check text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['Verified users can create letters', 'Sender can update draft letters']
  LOOP
    SELECT with_check INTO v_check FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'clarity_letters' AND policyname = v_name;
    IF NOT FOUND OR v_check IS NULL
       OR v_check NOT LIKE '%draft%' OR v_check NOT LIKE '%clarity_docs%' OR v_check NOT LIKE '%sender_id%' THEN
      RAISE EXCEPTION 'P1915: policy "%" on clarity_letters is missing a condition: %', v_name, v_check;
    END IF;
  END LOOP;
END $$;
