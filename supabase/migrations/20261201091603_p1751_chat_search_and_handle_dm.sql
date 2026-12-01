-- Migration: P1751 — unified chat search and direct messaging by exact handle (plus admin)
-- Created: 2026-12-01
-- Spec: features/p1751_chat_search_and_message_by_handle.md
-- Guaranteed by: e2e/integration/p1556-contact-code.spec.ts, src/tests/sd-guard-completeness.test.ts
--
-- diffed against:
--   * 20261019203000_p1512_clarity_chat.sql (search_chat_people, start_dm, block_user, unblock_user)
--   * 20261106100000_p1556_contact_codes.sql (can_message_profile, find_profile_by_handle)
--   * 20261106100100_p1556_review_fixes.sql (redeem_contact_code)
--   * 20261109100000_p1650_sharing_reaches_people.sql (_chat_dm_for_share)
--
-- client-safe: additive RPCs (start_dm_by_handle, can_message_by_handle, _normalize_chat_handle) plus
--   CREATE OR REPLACE bodies keeping identical signatures, return shapes, SECURITY DEFINER, search_path,
--   and grants. Legacy can_message_profile and find_profile_by_handle.can_message stay tied to UUID-path
--   start_dm eligibility so already-loaded clients never render a Message button that start_dm refuses.

BEGIN;

-- ============================================================================
-- 1. Shared handle normalizer (internal only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._normalize_chat_handle(p_input text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_handle text;
BEGIN
  IF p_input IS NULL THEN
    RETURN NULL;
  END IF;
  -- Strip leading/trailing whitespace (including tabs/newlines), leading @ signs, then whitespace again.
  v_handle := regexp_replace(p_input, '^\s+|\s+$', '', 'g');
  v_handle := regexp_replace(v_handle, '^@+', '');
  v_handle := regexp_replace(v_handle, '^\s+|\s+$', '', 'g');
  IF v_handle = '' OR char_length(v_handle) > 100 THEN
    RETURN NULL;
  END IF;
  RETURN v_handle;
END;
$$;
REVOKE ALL ON FUNCTION public._normalize_chat_handle(text) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Block / unblock serialized on the unordered pair lock (Lock 1)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.block_user(p_other uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_a   uuid;
  v_b   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_other IS NULL OR p_other = v_uid THEN
    RAISE EXCEPTION 'chat: choose another person' USING ERRCODE = '22023';
  END IF;
  v_a := LEAST(v_uid, p_other);
  v_b := GREATEST(v_uid, p_other);
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_other) THEN
    RAISE EXCEPTION 'chat: person not found' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.chat_blocks (blocker_id, blocked_id) VALUES (v_uid, p_other)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.unblock_user(p_other uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_a   uuid;
  v_b   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_other IS NOT NULL AND p_other <> v_uid THEN
    v_a := LEAST(v_uid, p_other);
    v_b := GREATEST(v_uid, p_other);
    PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));
  END IF;
  DELETE FROM public.chat_blocks b WHERE b.blocker_id = v_uid AND b.blocked_id = p_other;
END;
$$;
REVOKE ALL ON FUNCTION public.unblock_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unblock_user(uuid) TO authenticated;

-- ============================================================================
-- 3. Eligibility & exact-handle lookup
-- ============================================================================
-- Legacy UUID-path eligibility (client-safe): existing DM, shared connection, or single admin; non-agent, non-blocked.
CREATE OR REPLACE FUNCTION public.can_message_profile(p_other uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
     AND p_other IS NOT NULL
     AND p_other <> auth.uid()
     AND NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (auth.uid(), p_other))
     AND NOT public._chat_blocked_either(auth.uid(), p_other)
     AND EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = p_other
          AND (
            EXISTS (SELECT 1 FROM public.chat_conversations c
                     WHERE c.kind = 'dm'
                       AND c.dm_user_a = LEAST(auth.uid(), p_other)
                       AND c.dm_user_b = GREATEST(auth.uid(), p_other))
            OR public._chat_shared_reason(auth.uid(), p_other) IS NOT NULL
            OR p.is_admin = true
          )
     );
$$;
REVOKE ALL ON FUNCTION public.can_message_profile(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_message_profile(uuid) TO authenticated;

-- Handle-path eligibility (P1751): unambiguous exact handle bound to expected UUID, non-agent, non-blocked.
CREATE OR REPLACE FUNCTION public.can_message_by_handle(p_handle text, p_expected uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_handle text := public._normalize_chat_handle(p_handle);
  v_count  integer;
  v_other  uuid;
BEGIN
  IF v_uid IS NULL OR v_handle IS NULL OR p_expected IS NULL OR p_expected = v_uid THEN
    RETURN false;
  END IF;
  -- Resolve unambiguously before eligibility filters so case-variant collisions fail closed.
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);
  IF v_count <> 1 OR v_other IS DISTINCT FROM p_expected THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other)) THEN
    RETURN false;
  END IF;
  IF public._chat_blocked_either(v_uid, v_other) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.can_message_by_handle(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_message_by_handle(text, uuid) TO authenticated;

-- Exact-handle lookup for main chat search and New message.
-- Resolves unambiguously before eligibility filters, excludes self, agents (caller/target), and blocks.
-- Keeps can_message = can_message_profile(p.id) for already-loaded client compatibility.
CREATE OR REPLACE FUNCTION public.find_profile_by_handle(p_handle text)
RETURNS TABLE (id uuid, name text, slug text, avatar_url text, avatar_color text, can_message boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_handle text := public._normalize_chat_handle(p_handle);
  v_count  integer;
  v_other  uuid;
BEGIN
  IF v_uid IS NULL OR v_handle IS NULL THEN
    RETURN;
  END IF;
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);
  IF v_count <> 1 OR v_other IS NULL OR v_other = v_uid THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other)) THEN
    RETURN;
  END IF;
  IF public._chat_blocked_either(v_uid, v_other) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.slug, p.avatar_url, p.avatar_color, public.can_message_profile(p.id)
    FROM public.profiles p
   WHERE p.id = v_other;
END;
$$;
REVOKE ALL ON FUNCTION public.find_profile_by_handle(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_profile_by_handle(text) TO authenticated;

-- ============================================================================
-- 4. People search (adds 6th UNION ALL arm for single admin, agent exclusion,
--    deterministic tie-breaker, and reserved admin slot under LIMIT 20)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.search_chat_people(p_query text)
RETURNS TABLE (
  profile_id   uuid,
  name         text,
  slug         text,
  avatar_url   text,
  avatar_color text,
  shared       text,
  has_dm       uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid     uuid := auth.uid();
  v_pattern text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = v_uid) THEN
    RETURN;
  END IF;
  v_pattern := '%' || replace(replace(replace(btrim(COALESCE(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  WITH cand AS (
    -- 1 partner, 2 group, 3 event (3 arms), 4 single admin (6th arm): lowest pr wins
    SELECT CASE WHEN ca.creator_profile_id = v_uid THEN ca.partner_profile_id ELSE ca.creator_profile_id END AS pid,
           'Clarity Partner'::text AS label, 1 AS pr
      FROM public.clarity_agreements ca
     WHERE ca.status = 'active' AND (ca.creator_profile_id = v_uid OR ca.partner_profile_id = v_uid)
    UNION ALL
    SELECT m2.user_id, o.name, 2
      FROM public.membership m1
      JOIN public.membership m2 ON m2.org_id = m1.org_id AND m2.user_id <> v_uid
      JOIN public.organization o ON o.id = m1.org_id
     WHERE m1.user_id = v_uid
    UNION ALL
    SELECT r2.profile_id, e.title, 3
      FROM public.events e
      JOIN public.event_rsvps r1 ON r1.event_id = e.id
      JOIN public.event_rsvps r2 ON r2.event_id = e.id AND r2.profile_id <> v_uid
     WHERE r1.profile_id = v_uid
       AND r1.rsvped_at <= e.datetime + public.event_grace_interval()
       AND r2.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT e.host_id, e.title, 3
      FROM public.event_rsvps r1
      JOIN public.events e ON e.id = r1.event_id
     WHERE r1.profile_id = v_uid AND e.host_id IS NOT NULL AND e.host_id <> v_uid
       AND r1.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT r.profile_id, e.title, 3
      FROM public.events e
      JOIN public.event_rsvps r ON r.event_id = e.id
     WHERE e.host_id = v_uid AND r.profile_id <> v_uid
       AND r.rsvped_at <= e.datetime + public.event_grace_interval()
    UNION ALL
    SELECT p.id, 'Clarity Pledge'::text, 4
      FROM public.profiles p
     WHERE p.is_admin = true AND p.id <> v_uid
  ), best AS (
    SELECT DISTINCT ON (cand.pid) cand.pid, cand.label
      FROM cand
     WHERE cand.pid IS NOT NULL
     ORDER BY cand.pid, cand.pr, cand.label
  ), eligible AS (
    SELECT p.id AS profile_id, p.name, p.slug, p.avatar_url, p.avatar_color, b.label AS shared,
           p.is_admin,
           (SELECT c.id FROM public.chat_conversations c
             WHERE c.kind = 'dm'
               AND c.dm_user_a = LEAST(v_uid, p.id) AND c.dm_user_b = GREATEST(v_uid, p.id)) AS has_dm
      FROM best b
      JOIN public.profiles p ON p.id = b.pid
     WHERE p.name ILIKE v_pattern ESCAPE '\'
       AND NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = p.id)
       AND NOT public._chat_blocked_either(v_uid, p.id)
  ), picked AS (
    -- Reserve a slot for an eligible matching admin so LIMIT 20 never hides the admin among >20 matches.
    SELECT e.*
      FROM eligible e
     ORDER BY (CASE WHEN e.is_admin THEN 0 ELSE 1 END), e.name, e.profile_id
     LIMIT 20
  )
  SELECT k.profile_id, k.name, k.slug, k.avatar_url, k.avatar_color, k.shared, k.has_dm
    FROM picked k
   ORDER BY k.name, k.profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.search_chat_people(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_chat_people(text) TO authenticated;

-- ============================================================================
-- 5. DM creation RPCs (common lock order: Lock 1 pair -> Lock 2 caller cap)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.start_dm(p_other uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_a   uuid;
  v_b   uuid;
  v_id  uuid;
  v_new integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_other IS NULL OR p_other = v_uid THEN
    RAISE EXCEPTION 'chat: choose another person' USING ERRCODE = '22023';
  END IF;

  v_a := LEAST(v_uid, p_other);
  v_b := GREATEST(v_uid, p_other);
  -- Lock 1: serialize with block_user/unblock_user and concurrent DM starts for this pair.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_other) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, p_other)) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  IF public._chat_blocked_either(v_uid, p_other) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;

  -- An existing conversation stays usable after the shared connection ends (checked inside Lock 1).
  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  IF public._chat_shared_reason(v_uid, p_other) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_other AND p.is_admin = true) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;

  -- Lock 2 (D2): at most 20 NEW conversations per person per rolling 24 h.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
  SELECT count(*)::integer INTO v_new FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RAISE EXCEPTION 'chat: too many new conversations today' USING ERRCODE = '54000';
  END IF;

  BEGIN
    INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by)
    VALUES ('dm', v_a, v_b, v_uid)
    ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' DO NOTHING
    RETURNING id INTO v_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_dm(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_dm(uuid) TO authenticated;

-- New P1751 RPC: start (or reopen) a 1:1 by exact handle bound to the expected profile UUID.
CREATE OR REPLACE FUNCTION public.start_dm_by_handle(p_handle text, p_expected uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_handle text := public._normalize_chat_handle(p_handle);
  v_count  integer;
  v_other  uuid;
  v_a      uuid;
  v_b      uuid;
  v_id     uuid;
  v_new    integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_handle IS NULL OR p_expected IS NULL THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;

  -- Resolve unambiguously before eligibility filters so case-variant collisions fail closed.
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);

  IF v_count <> 1 OR v_other IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  IF v_other = v_uid THEN
    RAISE EXCEPTION 'chat: choose another person' USING ERRCODE = '22023';
  END IF;

  v_a := LEAST(v_uid, v_other);
  v_b := GREATEST(v_uid, v_other);
  -- Lock 1: unordered pair lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));

  -- Re-verify handle-to-UUID binding, non-agent, and non-blocked inside Lock 1.
  SELECT count(*)::integer, min(p.id::text)::uuid
    INTO v_count, v_other
    FROM public.profiles p
   WHERE lower(btrim(p.slug)) = lower(v_handle);
  IF v_count <> 1 OR v_other IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_other)) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;
  IF public._chat_blocked_either(v_uid, v_other) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;

  -- Existing DM checked inside Lock 1 before the daily cap.
  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  -- Lock 2: shared caller daily cap (20 new DMs per rolling 24 h across all DM paths).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
  SELECT count(*)::integer INTO v_new FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RAISE EXCEPTION 'chat: too many new conversations today' USING ERRCODE = '54000';
  END IF;

  BEGIN
    INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by)
    VALUES ('dm', v_a, v_b, v_uid)
    ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' DO NOTHING
    RETURNING id INTO v_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_dm_by_handle(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_dm_by_handle(text, uuid) TO authenticated;

-- Sync contact-code redemption with Lock 1 (after FOR UPDATE) and agent-caller exclusion.
CREATE OR REPLACE FUNCTION public.redeem_contact_code(p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_a     uuid;
  v_b     uuid;
  v_id    uuid;
  v_new   integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'contact code: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END IF;

  -- FOR UPDATE: the same row reset_my_contact_code writes, so the two cannot interleave.
  SELECT c.profile_id INTO v_owner FROM public.contact_codes c WHERE c.token = p_token FOR UPDATE;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END IF;
  IF v_owner = v_uid THEN
    RAISE EXCEPTION 'contact code: own code' USING ERRCODE = '22023';
  END IF;

  v_a := LEAST(v_uid, v_owner);
  v_b := GREATEST(v_uid, v_owner);
  -- Lock 1: unordered pair lock (always after contact_codes FOR UPDATE, before Lock 2).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));

  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (v_uid, v_owner)) THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END IF;
  IF public._chat_blocked_either(v_uid, v_owner) THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END IF;

  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  -- Lock 2: starter's daily limit (P1512 D2).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
  SELECT count(*)::integer INTO v_new FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RAISE EXCEPTION 'chat: too many new conversations today' USING ERRCODE = '54000';
  END IF;

  -- Owner's limit: 20 new chats a day from one person's code, across resets.
  SELECT count(*)::integer INTO v_new FROM public.contact_code_redemptions r
   WHERE r.owner_id = v_owner AND r.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RAISE EXCEPTION 'contact code: paused' USING ERRCODE = '54000';
  END IF;

  BEGIN
    INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by)
    VALUES ('dm', v_a, v_b, v_uid)
    ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' DO NOTHING
    RETURNING id INTO v_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
    RETURN v_id;
  END IF;
  INSERT INTO public.contact_code_redemptions (owner_id, redeemer_id, conversation_id) VALUES (v_owner, v_uid, v_id);
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.redeem_contact_code(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_contact_code(text) TO authenticated;

-- Sync P1650 share DM helper with Lock 1 and agent exclusion (internal only).
CREATE OR REPLACE FUNCTION public._chat_dm_for_share(p_from uuid, p_to uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_a   uuid;
  v_b   uuid;
  v_id  uuid;
  v_new integer;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
    RETURN NULL;
  END IF;
  v_a := LEAST(p_from, p_to);
  v_b := GREATEST(p_from, p_to);
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_to) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id IN (p_from, p_to)) THEN
    RETURN NULL;
  END IF;
  IF public._chat_blocked_either(p_from, p_to) THEN
    RETURN NULL;
  END IF;
  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  -- P1650: the shared-connection check that stood here is gone for this path only.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || p_from::text, 0));
  SELECT count(*)::integer INTO v_new FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.created_by = p_from AND c.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, created_by)
    VALUES ('dm', v_a, v_b, p_from)
    ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' DO NOTHING
    RETURNING id INTO v_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RETURN NULL;
  END;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.chat_conversations c
     WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public._chat_dm_for_share(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 6. Post-conditions: ACLs and grants verified inside migration transaction
-- ============================================================================
DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.block_user(uuid)',
    'public.unblock_user(uuid)',
    'public.can_message_profile(uuid)',
    'public.can_message_by_handle(text, uuid)',
    'public.find_profile_by_handle(text)',
    'public.search_chat_people(text)',
    'public.start_dm(uuid)',
    'public.start_dm_by_handle(text, uuid)',
    'public.redeem_contact_code(text)'
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1751: % must be executable by authenticated only', v_fn;
    END IF;
  END LOOP;

  FOREACH v_fn IN ARRAY ARRAY[
    'public._normalize_chat_handle(text)',
    'public._chat_dm_for_share(uuid, uuid)'
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1751: internal helper % must not be executable by clients', v_fn;
    END IF;
  END LOOP;
END;
$$;

COMMIT;
