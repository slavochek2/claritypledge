-- Migration: P1809 D13 (founder, 2026-12-16) — signing up after the call keeps the meeting; the door has a line, not a tick box
-- Spec: features/p1809_meeting_placeholder_guests.md
-- diffed against: 20261211104730_p1800_review_fixes.sql (circle_remove), 20261214163515_p1809_guests_held_accounts.sql
--   (_held_account_claimed, guest_enter). Every changed line carries "P1809 D13".
--
-- Why: a guest who presses Leave, or whose call ends, is taken out of the meeting (D10). Signing up then gave them an account with
-- no meeting in it, and the host a member list without them, although D3 says signing up keeps everything.
--
-- The seat comes back when the account gains its login, in the database: every way to sign up passes there (the mailed link, opened in
-- any browser, and Google). Not when the host removed them, or refused them after they left; not in a closed meeting, a full one, or
-- one with someone they have a block with; and not for a restricted account.
--
-- A removal and a leave both only set left_at. The removal was told apart by its chat line alone, so it now has its own column.
--
-- client-safe: the column is on a table no client reads; every function keeps its signature and its answers.
-- Rollback: re-apply the three functions from the files above; DROP FUNCTION public._held_restore_seats(uuid);
--   ALTER TABLE public.chat_circle_members DROP COLUMN removed_at;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.chat_circle_members ADD COLUMN IF NOT EXISTS removed_at timestamptz;
COMMENT ON COLUMN public.chat_circle_members.removed_at IS
  'P1809 D13: when a host last took them out. Out by removal while removed_at >= joined_at; a later admission moves joined_at past it.';

-- People removed before today, from the line each removal wrote.
UPDATE public.chat_circle_members m SET removed_at = e.at
  FROM (SELECT y.conversation_id, y.line ->> 'target' AS target, max(y.created_at) AS at
          FROM (SELECT x.conversation_id, x.created_at, -- CASE: a person's own text is never parsed, whatever order the planner picks
                       CASE WHEN x.system_kind = 'circle_event' AND x.body LIKE '{%' THEN x.body::jsonb END AS line
                  FROM public.chat_messages x WHERE x.system_kind = 'circle_event') y
         WHERE y.line ->> 'e' = 'removed'
         GROUP BY 1, 2) e
 WHERE m.conversation_id = e.conversation_id AND m.profile_id::text = e.target
   AND m.left_at IS NOT NULL AND m.removed_at IS NULL AND e.at >= m.joined_at;

CREATE OR REPLACE FUNCTION public.circle_remove(p_conversation uuid, p_profile uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid OR public._circle_barred(v_uid) THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  IF p_profile IS NULL OR p_profile = v_uid THEN
    RETURN 'self';
  END IF;
  IF NOT public._circle_is_member(p_conversation, p_profile) THEN
    RETURN 'not_member';
  END IF;
  PERFORM public._lg_end_user_rounds_in_conv(p_conversation, p_profile, 'left');
  UPDATE public.chat_listening_optins
     SET opted_in = false, updated_at = now()
   WHERE conversation_id = p_conversation AND user_id = p_profile AND opted_in;
  UPDATE public.chat_circle_members m SET left_at = now(), removed_at = now() -- P1809 D13
   WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile;
  PERFORM public._circle_event(p_conversation, v_uid, 'removed', p_profile, NULL);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.circle_remove(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_remove(uuid, uuid) TO authenticated;

-- Puts a person who just stopped being a guest back into the meetings they left by themselves or with the call's end. One meeting that
-- cannot be done (busy, or a deadlock) is skipped with a warning: it never costs them the sign-up or the other meetings.
-- _circle_add gives them a new joined_at, as any return does, so nobody loses the host's place to them.
CREATE OR REPLACE FUNCTION public._held_restore_seats(p_uid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s'
AS $$
DECLARE v_conv uuid;
BEGIN
  IF public._circle_barred(p_uid) THEN RETURN; END IF;
  FOR v_conv IN
    SELECT m.conversation_id FROM public.chat_circle_members m WHERE m.profile_id = p_uid AND m.left_at IS NOT NULL ORDER BY 1
  LOOP
    BEGIN
      -- The same order of locks as circle_let_in: the chat, then the pairs.
      PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv AND c.kind = 'circle' AND c.closed_at IS NULL FOR UPDATE;
      CONTINUE WHEN NOT FOUND;
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.chat_circle_members m
                                 WHERE m.conversation_id = v_conv AND m.profile_id = p_uid AND m.left_at IS NOT NULL
                                   AND (m.removed_at IS NULL OR m.removed_at < m.joined_at));
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.chat_circle_requests r
                             WHERE r.conversation_id = v_conv AND r.profile_id = p_uid AND r.status = 'declined');
      PERFORM public._circle_lock_pairs(v_conv, p_uid);
      CONTINUE WHEN public._circle_blocked_with_member(v_conv, p_uid);
      CONTINUE WHEN public._circle_count(v_conv) >= public._circle_cap();
      PERFORM public._circle_add(v_conv, p_uid, 'link');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'P1809: seat in % not restored for %: %', v_conv, p_uid, SQLERRM;
    END;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._held_restore_seats(uuid) FROM PUBLIC, anon, authenticated;

-- P1809 D13: plus the seats. Only for a profile without an email, which only a guest's has: an ordinary account confirming its
-- address also comes through here, and must not be put back into a meeting it left.
CREATE OR REPLACE FUNCTION public._held_account_claimed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.id AND p.email IS NULL) THEN RETURN NEW; END IF; -- P1809 D13
  BEGIN
    UPDATE public.profiles p SET email = NEW.email, is_verified = true
     WHERE p.id = NEW.id AND p.email IS NULL;
  EXCEPTION WHEN unique_violation THEN
    -- Another profile still carries this address: the login is kept, and the return page reports the clash.
    NULL;
  END;
  BEGIN -- P1809 D13
    PERFORM public._held_restore_seats(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'P1809: seats not restored for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._held_account_claimed() FROM PUBLIC, anon, authenticated;

-- P1809 D13: the door shows the terms in a line, and pressing "Ask to join" accepts them. Recorded as 'notice', as sign-up's own line is
-- (P1781); 'explicit' is a tick or an "Agree" button.
CREATE OR REPLACE FUNCTION public.guest_enter(p_name text, p_terms_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  -- Invisible and direction-changing characters go: a name made of them shows as nothing, or as another name, in the host's list.
  v_name text := btrim(regexp_replace(regexp_replace(COALESCE(p_name, ''), '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
                                      '[[:cntrl:][:space:]]+', ' ', 'g'));
BEGIN
  IF v_uid IS NULL OR NOT public._is_held_caller() OR NOT public._is_held_account(v_uid) THEN
    RAISE EXCEPTION 'guest: not a guest account' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 60 OR public.is_reserved_agent_name(v_name) THEN
    RAISE EXCEPTION 'guest: bad name' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_terms_version, '') !~ '^v[0-9]{1,3}\.[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'guest: bad terms version' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.profiles (id, email, name, slug, has_pledged, is_verified, accepted_terms_version)
  VALUES (v_uid, NULL, v_name, 'guest-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), false, false, p_terms_version)
  -- The host let in the name they saw: once seated in a meeting it stays.
  ON CONFLICT (id) DO UPDATE SET name = CASE WHEN public._held_in_meeting(v_uid) THEN public.profiles.name ELSE EXCLUDED.name END,
                                 accepted_terms_version = EXCLUDED.accepted_terms_version;
  INSERT INTO public.terms_acceptances (user_id, terms_version, acceptance_mode)
  VALUES (v_uid, p_terms_version, 'notice') -- P1809 D13
  ON CONFLICT (user_id, terms_version) DO NOTHING;
  RETURN jsonb_build_object('id', v_uid);
END;
$$;
REVOKE ALL ON FUNCTION public.guest_enter(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guest_enter(text, text) TO authenticated;
