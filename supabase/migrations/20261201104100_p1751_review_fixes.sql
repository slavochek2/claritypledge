-- Migration: P1751 review fixes — deadlock-free global lock order + expression index on lower(btrim(slug))
-- Created: 2026-12-01
-- Spec: features/p1751_chat_search_and_message_by_handle.md
-- Guaranteed by: e2e/integration/p1556-contact-code.spec.ts, src/tests/sd-guard-completeness.test.ts
--
-- diffed against: 20261201091603_p1751_chat_search_and_handle_dm.sql (applied on TEST; NOT edited).
--   * Global strict lock order across all DM-creation paths (prevents deadlock when a multi-recipient
--     letter transaction holds caller-cap lock across recipients while a concurrent DM start runs):
--       (1) contact_codes FOR UPDATE (redeem_contact_code only)
--       (2) caller-cap lock: hashtextextended('chat_start_dm:' || v_uid::text, 0)
--       (3) unordered pair lock: hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0)
--     block_user/unblock_user take only (3); reset_my_contact_code takes only (1). No cycle exists.
--   * Adds non-unique expression index idx_profiles_slug_lower_btrim on public.profiles (lower(btrim(slug)))
--     so find_profile_by_handle, can_message_by_handle, and start_dm_by_handle avoid sequential scans.
--
-- client-safe: index addition + CREATE OR REPLACE function bodies with identical signatures and grants.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_profiles_slug_lower_btrim
  ON public.profiles (lower(btrim(slug)));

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
  -- Global lock order: (2) caller cap lock -> (3) unordered pair lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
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

  -- Existing DM checked inside both locks before evaluating the 20/24h cap.
  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  IF public._chat_shared_reason(v_uid, p_other) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_other AND p.is_admin = true) THEN
    RAISE EXCEPTION 'chat: cannot start a conversation with this person' USING ERRCODE = '42501';
  END IF;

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
  -- Global lock order: (2) caller cap lock -> (3) unordered pair lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_pair:' || v_a::text || ':' || v_b::text, 0));

  -- Re-verify handle-to-UUID binding, non-agent, and non-blocked after acquiring locks.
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

  -- Existing DM checked inside both locks before evaluating the 20/24h cap.
  SELECT c.id INTO v_id FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.dm_user_a = v_a AND c.dm_user_b = v_b;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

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

  -- Global lock order: (1) contact_codes FOR UPDATE -> (2) caller cap lock -> (3) pair lock.
  SELECT c.profile_id INTO v_owner FROM public.contact_codes c WHERE c.token = p_token FOR UPDATE;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'contact code: not available' USING ERRCODE = '42501';
  END IF;
  IF v_owner = v_uid THEN
    RAISE EXCEPTION 'contact code: own code' USING ERRCODE = '22023';
  END IF;

  v_a := LEAST(v_uid, v_owner);
  v_b := GREATEST(v_uid, v_owner);
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || v_uid::text, 0));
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

  SELECT count(*)::integer INTO v_new FROM public.chat_conversations c
   WHERE c.kind = 'dm' AND c.created_by = v_uid AND c.created_at > now() - interval '24 hours';
  IF v_new >= 20 THEN
    RAISE EXCEPTION 'chat: too many new conversations today' USING ERRCODE = '54000';
  END IF;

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
  -- Global lock order: (2) caller cap lock -> (3) unordered pair lock (safe across multi-recipient letters).
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_start_dm:' || p_from::text, 0));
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

DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.start_dm(uuid)',
    'public.start_dm_by_handle(text, uuid)',
    'public.redeem_contact_code(text)'
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1751 review fix: % must be executable by authenticated only', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public._chat_dm_for_share(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._chat_dm_for_share(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1751 review fix: internal helper _chat_dm_for_share must not be executable by clients';
  END IF;
END;
$$;

COMMIT;
