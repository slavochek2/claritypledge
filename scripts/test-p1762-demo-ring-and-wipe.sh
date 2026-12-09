#!/usr/bin/env bash
# P1762: on TEST, inside one transaction that is always rolled back:
#   - a demo account may call only the other demo account; nobody else may call a demo account;
#     two ordinary accounts still may (positive control);
#   - the daily wipe removes what the demo accounts wrote between themselves, and nothing else:
#     their fake profiles stay, and a chat between two ordinary accounts is untouched.
# The DO block ends by raising P1762_TEST_PASS, so nothing it wrote survives. Any other error is a failure.
#
#   scripts/test-p1762-demo-ring-and-wipe.sh            (run from the main checkout's tooling: TEST only)
#   scripts/test-p1762-demo-ring-and-wipe.sh --mutate   (control: drops the ring rule inside the same
#                                                        transaction and must FAIL, proving the test can fail)
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
RUN="$ROOT/scripts/selfhosted/run-test-sql.sh"
[ -x "$RUN" ] || RUN="$(git rev-parse --path-format=absolute --git-common-dir)/../scripts/selfhosted/run-test-sql.sh"

MUTATE=""
case "${1:-}" in ""|--mutate) ;; *) echo "FAIL: unknown argument: $1 (only --mutate)"; exit 2 ;; esac
if [ "${1:-}" = "--mutate" ]; then
  # Restores the pre-P1762 body (no demo check) for this transaction only.
  MUTATE="CREATE OR REPLACE FUNCTION public.chat_call_check_join(p_uid uuid, p_conversation uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS \$f\$ BEGIN
      PERFORM public._chat_assert_can_post(p_conversation, p_uid);
      IF NOT COALESCE((SELECT c.calls_enabled FROM public.chat_conversations c WHERE c.id = p_conversation), false) THEN
        RAISE EXCEPTION 'chat: calls are not available' USING ERRCODE = '55000'; END IF; END \$f\$;"
fi

SQL=$(cat <<EOF
$MUTATE
DO \$t\$
DECLARE
  d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
  c_dd uuid; c_do uuid; c_oo uuid;
  ok boolean;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at)
  SELECT u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'p1762t-' || left(u::text, 8) || '@demo.claritypledge.com', now(), now(), now()
    FROM unnest(ARRAY[d1, d2, o1, o2]) u;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT u, 'P1762 Test', 'p1762t-' || left(u::text, 8) || '@demo.claritypledge.com', 'p1762t-' || left(u::text, 8)
    FROM unnest(ARRAY[d1, d2, o1, o2]) u;
  INSERT INTO public.demo_accounts (user_id, pw_hash) VALUES (d1, repeat('a', 64)), (d2, repeat('b', 64));

  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, calls_enabled)
    VALUES ('dm', LEAST(d1, d2), GREATEST(d1, d2), true) RETURNING id INTO c_dd;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, calls_enabled)
    VALUES ('dm', LEAST(d1, o1), GREATEST(d1, o1), true) RETURNING id INTO c_do;
  INSERT INTO public.chat_conversations (kind, dm_user_a, dm_user_b, calls_enabled)
    VALUES ('dm', LEAST(o1, o2), GREATEST(o1, o2), true) RETURNING id INTO c_oo;

  -- Ring rule.
  PERFORM public.chat_call_check_join(d1, c_dd);   -- demo rings demo: allowed
  PERFORM public.chat_call_check_join(d2, c_dd);
  PERFORM public.chat_call_check_join(o1, c_oo);   -- control: two ordinary accounts still may
  BEGIN PERFORM public.chat_call_check_join(d1, c_do); ok := false;
  EXCEPTION WHEN SQLSTATE '55000' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: a demo account could call an ordinary account'; END IF;
  BEGIN PERFORM public.chat_call_check_join(o1, c_do); ok := false;
  EXCEPTION WHEN SQLSTATE '55000' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: an ordinary account could call a demo account'; END IF;
  IF NOT public._chat_call_may(d1, c_dd) OR public._chat_call_may(o1, c_do) THEN
    RAISE EXCEPTION 'FAIL: _chat_call_may disagrees with the ring rule';
  END IF;

  -- Database refusals the REST tests cannot reach: a linked Google identity, and listing an admin.
  BEGIN
    INSERT INTO auth.identities (id, user_id, provider, provider_id, identity_data, created_at, updated_at)
      VALUES (gen_random_uuid(), d1, 'google', 'p1762-' || d1::text, '{}'::jsonb, now(), now());
    ok := false;
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: a Google identity could be linked to a demo account'; END IF;
  -- One admin exists (unique_admin); list it.
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE is_admin) THEN RAISE EXCEPTION 'FAIL: no admin on TEST to try'; END IF;
  BEGIN INSERT INTO public.demo_accounts (user_id, pw_hash)
          SELECT id, repeat('c', 64) FROM public.profiles WHERE is_admin; ok := false;
  EXCEPTION WHEN SQLSTATE '42501' THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: an admin could be put on the demo list'; END IF;

  -- Daily wipe.
  INSERT INTO public.chat_messages (conversation_id, author_id, body) VALUES
    (c_dd, d1, 'demo to demo'), (c_dd, d2, 'demo reply'), (c_oo, o1, 'ordinary to ordinary');
  PERFORM public._demo_daily_wipe();
  IF EXISTS (SELECT 1 FROM public.chat_messages WHERE conversation_id = c_dd) THEN
    RAISE EXCEPTION 'FAIL: the wipe left a message between the demo accounts';
  END IF;
  IF (SELECT count(*) FROM public.chat_messages WHERE conversation_id = c_oo) <> 1 THEN
    RAISE EXCEPTION 'FAIL: the wipe touched a chat between ordinary accounts';
  END IF;
  IF (SELECT count(*) FROM public.profiles WHERE id IN (d1, d2) AND name = 'P1762 Test') <> 2 THEN
    RAISE EXCEPTION 'FAIL: the wipe removed the demo accounts'' fake profiles';
  END IF;

  RAISE EXCEPTION 'P1762_TEST_PASS';
END \$t\$;
EOF
)

OUT=$(printf '%s\n' "$SQL" | "$RUN" 2>&1); rc=$?
if grep -q 'P1762_TEST_PASS' <<<"$OUT"; then
  echo "PASS: ring rule and daily wipe (rolled back)"; exit 0
fi
echo "FAIL (exit $rc):"; tail -5 <<<"$OUT"; exit 1
