-- P1555: behaviour test for ClarityPledge Support's database rules. ONE transaction, ROLLS BACK: no fixture and no
-- settings change survives. TEST DB only: scripts/test-p1555-support-db.sh
-- Prints {"result":"P1555 ALL PASS"} or raises on the first failed assertion. Every refusal sits next to the same
-- call succeeding, so a rule that refuses everyone cannot pass.
BEGIN;
SET LOCAL lock_timeout = '5s'; -- never stall TEST behind another session

CREATE FUNCTION pg_temp.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', 'authenticated')::text END, true);
$$;

DO $t$
DECLARE
  a uuid := gen_random_uuid(); -- member, the listed tester
  b uuid := gen_random_uuid(); -- member, not listed
  g uuid := gen_random_uuid(); -- meeting guest (anonymous account)
  d uuid := gen_random_uuid(); -- shared demo account
  k uuid;                      -- TEST's one admin (a unique index allows no second)
  q uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  r jsonb; n integer; v boolean; txt text; sp uuid; chat uuid;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, is_anonymous, created_at, updated_at)
  SELECT u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'p1555t-' || left(u::text, 8) || '@example.invalid', now(), u = g, now(), now()
    FROM unnest(ARRAY[a, b, g, d]) u;
  INSERT INTO public.profiles (id, name, email, slug)
  SELECT u, 'P1555 ' || left(u::text, 4), 'p1555t-' || left(u::text, 8) || '@example.invalid', 'p1555t-' || left(u::text, 8)
    FROM unnest(ARRAY[a, b, g, d]) u
  ON CONFLICT (id) DO NOTHING;
  SELECT id INTO k FROM public.profiles WHERE is_admin;
  IF k IS NULL THEN RAISE EXCEPTION 'CANNOT RUN 5: TEST has no admin'; END IF;
  INSERT INTO public.demo_accounts (user_id, pw_hash) VALUES (d, repeat('0', 64));
  INSERT INTO public.support_testers (profile_id) VALUES (a);

  -- 1. Who sees Support: off, testers, everyone
  UPDATE public.support_settings SET visibility = 'off', ai_enabled = true;
  IF public._support_visible(a) THEN RAISE EXCEPTION 'FAIL 1a: visible while off'; END IF;
  UPDATE public.support_settings SET visibility = 'testers';
  IF NOT public._support_visible(a) THEN RAISE EXCEPTION 'FAIL 1b: the tester cannot see it'; END IF;
  IF public._support_visible(b) THEN RAISE EXCEPTION 'FAIL 1c: an unlisted member sees it'; END IF;
  IF public._support_begin(b, q, 'Hi') ->> 'status' IS DISTINCT FROM 'hidden' THEN RAISE EXCEPTION 'FAIL 1d: an unlisted member can ask'; END IF;
  IF public._support_send_begin(b, q) IS DISTINCT FROM 'hidden' THEN RAISE EXCEPTION 'FAIL 1e: an unlisted member can send'; END IF;
  IF EXISTS (SELECT 1 FROM public.support_chats WHERE owner_id = b) THEN RAISE EXCEPTION 'FAIL 1f: a refused member got a chat'; END IF;
  PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;
  SELECT visible INTO v FROM public.support_my_access(); IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAIL 1g'; END IF;
  RESET ROLE; PERFORM pg_temp.as_user(b); SET LOCAL ROLE authenticated;
  SELECT visible INTO v FROM public.support_my_access(); IF v IS NOT FALSE THEN RAISE EXCEPTION 'FAIL 1h'; END IF;
  RESET ROLE;
  UPDATE public.support_settings SET visibility = 'everyone';
  IF NOT public._support_visible(b) THEN RAISE EXCEPTION 'FAIL 1i: everyone does not include a member'; END IF;
  IF public._support_visible(g) THEN RAISE EXCEPTION 'FAIL 1j: a meeting guest sees it'; END IF;
  IF public._support_visible(d) THEN RAISE EXCEPTION 'FAIL 1k: a demo account sees it'; END IF;
  IF public._support_begin(d, q, 'Hi') ->> 'status' IS DISTINCT FROM 'hidden' THEN RAISE EXCEPTION 'FAIL 1l: a demo account can ask'; END IF;

  -- 2. One question, one answer; with the AI off asking stops and sending does not
  r := public._support_begin(a, q, 'Where do I start?');
  IF r ->> 'status' IS DISTINCT FROM 'run' THEN RAISE EXCEPTION 'FAIL 2a: %', r; END IF;
  IF public._support_begin(a, q, 'Where do I start?') ->> 'status' IS DISTINCT FROM 'running' THEN RAISE EXCEPTION 'FAIL 2b: a double tap runs twice'; END IF;
  IF NOT public._support_finish((r ->> 'message_id')::uuid, (r ->> 'attempt')::integer, 'Prepare first.', '{}', false, 0.01) THEN RAISE EXCEPTION 'FAIL 2c'; END IF;
  IF public._support_begin(a, q, 'Where do I start?') ->> 'status' IS DISTINCT FROM 'done' THEN RAISE EXCEPTION 'FAIL 2d'; END IF;
  UPDATE public.support_settings SET ai_enabled = false;
  IF public._support_begin(a, gen_random_uuid(), 'Again') ->> 'status' IS DISTINCT FROM 'disabled' THEN RAISE EXCEPTION 'FAIL 2e: answers while the AI is off'; END IF;
  IF public._support_send_begin(a, s1) IS DISTINCT FROM 'send' THEN RAISE EXCEPTION 'FAIL 2f: cannot send while the AI is off'; END IF;
  UPDATE public.support_settings SET ai_enabled = true;

  -- 3. "Ask the team": a double tap sends once, then the daily limit
  IF public._support_send_begin(a, s1) IS DISTINCT FROM 'sending' THEN RAISE EXCEPTION 'FAIL 3a: a double tap sends twice'; END IF;
  PERFORM public._support_send_finish(a, s1, true);
  IF public._support_send_begin(a, s1) IS DISTINCT FROM 'already' THEN RAISE EXCEPTION 'FAIL 3b'; END IF;
  SELECT count(*) INTO n FROM public.support_messages x JOIN public.support_chats c ON c.id = x.chat_id WHERE c.owner_id = a AND x.role = 'sent';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL 3c: % receipts', n; END IF;
  IF public._support_send_begin(a, s2) IS DISTINCT FROM 'send' OR public._support_send_begin(a, s3) IS DISTINCT FROM 'send' THEN RAISE EXCEPTION 'FAIL 3d'; END IF;
  IF public._support_send_begin(a, gen_random_uuid()) IS DISTINCT FROM 'capped' THEN RAISE EXCEPTION 'FAIL 3e: a fourth send is allowed'; END IF;

  -- 4. Members read their own chat only and write nothing
  SELECT id INTO chat FROM public.support_chats WHERE owner_id = a;
  PERFORM pg_temp.as_user(a); SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.support_messages; IF n < 3 THEN RAISE EXCEPTION 'FAIL 4a: the owner sees % rows', n; END IF;
  BEGIN INSERT INTO public.support_messages (chat_id, role, body) VALUES (chat, 'agent', 'x'); RAISE EXCEPTION 'FAIL 4b: a member can insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.support_messages SET body = 'x'; RAISE EXCEPTION 'FAIL 4c: a member can update';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.support_chats (owner_id) VALUES (a); RAISE EXCEPTION 'FAIL 4e: a member can open a chat directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.support_reads; RAISE EXCEPTION 'FAIL 4f: a member reads the log';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM pg_temp.as_user(b); SET LOCAL ROLE authenticated;
  SELECT (SELECT count(*) FROM public.support_messages) + (SELECT count(*) FROM public.support_chats) INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL 4g: another member sees % rows', n; END IF;
  BEGIN PERFORM public._support_begin(a, gen_random_uuid(), 'x'); RAISE EXCEPTION 'FAIL 4h: a member can start a reply in another chat';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM pg_temp.as_user(NULL); SET LOCAL ROLE anon;
  BEGIN PERFORM 1 FROM public.support_messages; RAISE EXCEPTION 'FAIL 4i: a signed-out visitor reads messages';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.support_my_access(); RAISE EXCEPTION 'FAIL 4j: a signed-out visitor can call Support';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  SELECT string_agg(ro || ' on ' || t, ', ') INTO txt
    FROM unnest(ARRAY['authenticated', 'anon']) ro,
         unnest(ARRAY['support_settings', 'support_testers', 'support_chats', 'support_messages', 'support_spend', 'support_sends', 'support_reads']) t
   WHERE has_table_privilege(ro, 'public.' || t, 'INSERT, UPDATE, DELETE, TRUNCATE') OR has_any_column_privilege(ro, 'public.' || t, 'INSERT, UPDATE');
  IF txt IS NOT NULL THEN RAISE EXCEPTION 'FAIL 4d: a browser role can write: %', txt; END IF;

  -- 5. The team: admins only, and every opening is logged or returns nothing
  PERFORM pg_temp.as_user(b); SET LOCAL ROLE authenticated;
  BEGIN PERFORM * FROM public.admin_support_chats(); RAISE EXCEPTION 'FAIL 5a: a non-admin gets the list';
  EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'not found' THEN RAISE; END IF; END;
  BEGIN PERFORM * FROM public.admin_support_chat(a); RAISE EXCEPTION 'FAIL 5b: a non-admin opens a chat';
  EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'not found' THEN RAISE; END IF; END;
  RESET ROLE;
  PERFORM pg_temp.as_user(k); SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.admin_support_chats() x WHERE x.owner_id = a; IF n <> 1 THEN RAISE EXCEPTION 'FAIL 5d: the list misses the chat'; END IF;
  SELECT count(*) INTO n FROM public.admin_support_chat(a); IF n < 3 THEN RAISE EXCEPTION 'FAIL 5e: the admin got % rows', n; END IF;
  RESET ROLE;
  SELECT count(*) INTO n FROM public.support_reads WHERE owner_id = a AND reader_id = k; IF n <> 1 THEN RAISE EXCEPTION 'FAIL 5f: % log rows', n; END IF;
  BEGIN -- the error undoes this whole block, the temporary rule included
    ALTER TABLE public.support_reads ADD CONSTRAINT p1555t_no_log CHECK (false) NOT VALID;
    PERFORM pg_temp.as_user(k); SET LOCAL ROLE authenticated;
    PERFORM * FROM public.admin_support_chat(a);
    RAISE EXCEPTION 'FAIL 5g: a chat opened without a log row';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;

  -- 6. Only Support's own functions name its tables
  SELECT string_agg(p.proname, ', ') FILTER (WHERE p.proname !~ '^(_support_|support_|admin_support_)'), count(*) INTO txt, n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema') AND ns.nspname !~ '^pg_temp'
     AND p.prosrc ~ 'support_(settings|testers|chats|messages|spend|sends|reads)\M';
  IF txt IS NOT NULL THEN RAISE EXCEPTION 'FAIL 6a: outside functions touch the tables: %', txt; END IF;
  IF n < 8 THEN RAISE EXCEPTION 'FAIL 6b: the search finds only % functions', n; END IF;

  -- 7. Support's budget and the mirror's are separate, both ways
  IF public._mirror_reserve(a, 'reply', 0.0001) IS NULL THEN RAISE EXCEPTION 'CANNOT RUN 7: the mirror''s limit on TEST is already used up today'; END IF;
  INSERT INTO public.support_spend (owner_id, reserved_usd) VALUES (NULL, 3.00) RETURNING id INTO sp;
  IF public._support_reserve(a) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 7a: Support passes its own daily total'; END IF;
  IF public._support_begin(a, gen_random_uuid(), 'x') ->> 'status' IS DISTINCT FROM 'capped' THEN RAISE EXCEPTION 'FAIL 7b'; END IF;
  IF public._support_send_begin(b, gen_random_uuid()) IS DISTINCT FROM 'send' THEN RAISE EXCEPTION 'FAIL 7f: cannot ask the team once the AI limit is reached'; END IF;
  IF public._mirror_reserve(a, 'reply', 0.0001) IS NULL THEN RAISE EXCEPTION 'FAIL 7c: the mirror stops with Support''s limit'; END IF;
  UPDATE public.support_spend SET state = 'released' WHERE id = sp;
  INSERT INTO public.mirror_ai_spend (owner_id, bucket, reserved_usd) VALUES (a, 'reply', 9999);
  IF public._mirror_reserve(a, 'reply', 0.0001) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 7d: the mirror passes its own limit'; END IF;
  IF public._support_reserve(a) IS NULL THEN RAISE EXCEPTION 'FAIL 7e: Support stops with the mirror''s limit'; END IF;

  -- 8. Deleting the account: the database's own rules delete the chat and its messages (a question carries its job's
  -- state), and take the member off the spending, send and log rows, which stay. Read from the catalog, nothing is deleted here.
  SELECT string_agg(con.conrelid::regclass::text || '>' || con.confrelid::regclass::text || ':' || con.confdeltype::text, ' ' ORDER BY con.conrelid::regclass::text) INTO txt
    FROM pg_constraint con
   WHERE con.contype = 'f' AND con.conrelid IN ('public.support_chats'::regclass, 'public.support_messages'::regclass,
     'public.support_spend'::regclass, 'public.support_sends'::regclass, 'public.support_reads'::regclass, 'public.profiles'::regclass);
  IF replace(txt, 'public.', '') IS DISTINCT FROM 'profiles>auth.users:c support_chats>profiles:c support_messages>support_chats:c support_reads>profiles:n support_sends>profiles:n support_spend>profiles:n' THEN
    RAISE EXCEPTION 'FAIL 8: %', txt; END IF;
END $t$;

SELECT 'P1555 ALL PASS' AS result;
ROLLBACK;
