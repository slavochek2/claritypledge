-- P1865 server test body; run by scripts/test-p1865-host-controls.sh (one transaction, always ROLLBACK).
BEGIN;
CREATE TEMP TABLE r(k text, v text) ON COMMIT DROP;
GRANT ALL ON r TO authenticated;
-- Six real accounts: host, two members, an outsider, a guest, a second host candidate.
CREATE TEMP TABLE ppl ON COMMIT DROP AS
  SELECT p.id, row_number() OVER (ORDER BY p.id) AS n
    FROM public.profiles p
   WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id AND NOT COALESCE(u.is_anonymous, false))
     AND NOT EXISTS (SELECT 1 FROM public.agent_accounts a WHERE a.profile_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.account_restrictions x WHERE x.profile_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p.id)
   ORDER BY p.id LIMIT 6;
INSERT INTO r SELECT 'people_found', (SELECT count(*) FROM ppl)::text;
CREATE TEMP TABLE ctx(h uuid, a uuid, b uuid, o uuid, g uuid, h2 uuid, conv uuid, call uuid, lease uuid,
                      sh uuid, sa uuid, sb uuid, sg uuid, so uuid) ON COMMIT DROP;
INSERT INTO ctx
  SELECT (SELECT id FROM ppl WHERE n = 1), (SELECT id FROM ppl WHERE n = 2), (SELECT id FROM ppl WHERE n = 3),
         (SELECT id FROM ppl WHERE n = 4), (SELECT id FROM ppl WHERE n = 5), (SELECT id FROM ppl WHERE n = 6),
         gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
         gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid();
-- The fifth account is a guest for this transaction only (P1809: a held account is an anonymous one).
UPDATE auth.users u SET is_anonymous = true FROM ctx WHERE u.id = ctx.g;

UPDATE public.chat_call_settings SET founder_only = false;
UPDATE public.plan_settings SET enforce = false;
UPDATE public.chat_call_sweep_state SET lease_id = (SELECT lease FROM ctx), lease_until = now() + interval '1 hour',
       last_run_at = now(), last_ok_at = now();

-- A meeting (circle): host H, members A, B, guest G, and H2 who joined later. A call running for 5 minutes.
INSERT INTO public.chat_conversations (id, kind, created_by, title, calls_enabled)
  SELECT conv, 'circle', h, 'p1865 host controls test', true FROM ctx;
INSERT INTO public.chat_circle_members (conversation_id, profile_id, way, joined_at)
  SELECT conv, x, w, now() - t FROM ctx,
         LATERAL (VALUES (h, 'host', interval '1 hour'), (a, 'link', interval '50 minutes'), (b, 'link', interval '40 minutes'),
                         (g, 'link', interval '30 minutes'), (h2, 'link', interval '20 minutes')) v(x, w, t);
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, started_by)
  SELECT call, conv, now() - interval '5 minutes', now() + interval '55 minutes', h FROM ctx;
INSERT INTO public.chat_call_watch (call_id) SELECT call FROM ctx;
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
  SELECT sh, h, now(), now() FROM ctx UNION ALL SELECT sa, a, now(), now() FROM ctx
  UNION ALL SELECT sb, b, now(), now() FROM ctx UNION ALL SELECT sg, g, now(), now() FROM ctx
  UNION ALL SELECT so, o, now(), now() FROM ctx;

INSERT INTO r SELECT 'host_of_call', (public._chat_call_host_of(call) = h)::text FROM ctx;

-- 1. Refusals. Every action by: member A, outsider O, guest G. Counted: calls and passes stay as they were.
CREATE TEMP TABLE before_counts ON COMMIT DROP AS
  SELECT (SELECT count(*) FROM public.chat_calls x, ctx WHERE x.conversation_id = ctx.conv) AS calls,
         (SELECT count(*) FROM public.chat_call_passes p, ctx WHERE p.call_id = ctx.call) AS passes;
DO $$
DECLARE c record; who text; actor uuid; act text; st text; agg text := '';
BEGIN
  SELECT * INTO c FROM ctx;
  FOREACH who IN ARRAY ARRAY['member', 'outsider', 'guest'] LOOP
    actor := CASE who WHEN 'member' THEN c.a WHEN 'outsider' THEN c.o ELSE c.g END;
    FOREACH act IN ARRAY ARRAY['mute', 'mute_all', 'remove', 'let_in'] LOOP
      st := 'no_error';
      BEGIN
        PERFORM public.chat_call_host_act(actor, c.call, act, c.b);
      EXCEPTION WHEN OTHERS THEN st := SQLSTATE;
      END;
      agg := agg || who || ':' || act || ':' || st || ' ';
    END LOOP;
  END LOOP;
  INSERT INTO r VALUES ('refused_non_hosts', btrim(agg));
END $$;
INSERT INTO r SELECT 'refused_no_removal_rows', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call;
INSERT INTO r SELECT 'refused_starts_no_call', ((SELECT count(*) FROM public.chat_calls x, ctx WHERE x.conversation_id = ctx.conv) = b.calls)::text FROM before_counts b;
INSERT INTO r SELECT 'refused_records_no_join', ((SELECT count(*) FROM public.chat_call_passes p, ctx WHERE p.call_id = ctx.call) = b.passes)::text FROM before_counts b;

-- Control: the host's own actions pass, and a malformed one is told apart.
DO $$
DECLARE c record; st text;
BEGIN
  SELECT * INTO c FROM ctx;
  INSERT INTO r VALUES ('host_mute', (public.chat_call_host_act(c.h, c.call, 'mute', c.a))::text);
  INSERT INTO r VALUES ('host_mute_all', (public.chat_call_host_act(c.h, c.call, 'mute_all', NULL))::text);
  st := 'no_error';
  BEGIN PERFORM public.chat_call_host_act(c.h, c.call, 'remove', c.h); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO r VALUES ('host_remove_self', st);
END $$;

-- 2. Remove member A: a row, entry refused as removed and no pass recorded, the sweep removes A's connection.
-- Remove takes only someone in the call (review round 1): A is connected (seen just now); H2 is a member who is not.
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT call, 'in-a', a, now() - interval '4 minutes', now() FROM ctx;
DO $$
DECLARE c record; st text := 'no_error';
BEGIN
  SELECT * INTO c FROM ctx;
  BEGIN PERFORM public.chat_call_host_act(c.h, c.call, 'remove', c.h2); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO r VALUES ('remove_not_in_call', st);
END $$;
INSERT INTO r SELECT 'not_in_call_no_row', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.h2;
-- H2 has been in this call but is in no presence list now: joined as the call started (five minutes ago, the pass's last
-- moment of counting under the checked-in _chat_call_people, which needs issued_at > now() - 5 minutes) and gone since
-- (P1892's drops a pass issued before a gone mark). So H2 is outside both definitions (review rounds 4 and 5, Codex), yet
-- Remove takes them, as someone who has been in this call. Then let back in.
INSERT INTO public.chat_call_passes (call_id, user_id, session_id, issued_at)
  SELECT call, h2, gen_random_uuid(), now() - interval '5 minutes' FROM ctx;
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen, gone_at)
  SELECT call, 'gone-h2', h2, now() - interval '5 minutes', now() - interval '4 minutes', now() - interval '4 minutes' FROM ctx;
INSERT INTO r SELECT 'reconnect_not_in_people', (NOT EXISTS (SELECT 1 FROM public._chat_call_people(ctx.call) pp WHERE pp.user_id = ctx.h2))::text FROM ctx;
INSERT INTO r SELECT 'reconnect_remove', (public.chat_call_host_act(h, call, 'remove', h2) ->> 'ok') FROM ctx;
INSERT INTO r SELECT 'reconnect_let_in', (public.chat_call_host_act(h, call, 'let_in', h2) ->> 'ok') FROM ctx;
INSERT INTO r SELECT 'remove_a', (public.chat_call_host_act(h, call, 'remove', a))::text FROM ctx;
INSERT INTO r SELECT 'removal_row', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.a;
INSERT INTO r SELECT 'a_still_member', (public._circle_is_member(conv, a))::text FROM ctx;
DO $$
DECLARE c record; st text := 'no_error'; h text;
BEGIN
  SELECT * INTO c FROM ctx;
  BEGIN PERFORM public.chat_call_issue_pass(c.a, c.conv, c.sa);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h := PG_EXCEPTION_HINT; st := SQLSTATE || ':' || COALESCE(h, ''); END;
  INSERT INTO r VALUES ('removed_entry_sqlstate', st);
END $$;
INSERT INTO r SELECT 'removed_entry_no_pass', count(*)::text FROM public.chat_call_passes p, ctx WHERE p.call_id = ctx.call AND p.user_id = ctx.a;
CREATE TEMP TABLE sw1 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-h','identity',c.h::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '5 minutes')),
    jsonb_build_object('sid','sid-a','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '4 minutes')),
    jsonb_build_object('sid','sid-b','identity',c.b::text,'session',c.sb::text,'joined_at',extract(epoch FROM now()-interval '4 minutes')))) AS res FROM ctx c;
INSERT INTO r SELECT 'sweep_removes', (res -> 'remove')::text FROM sw1;
-- A's pass of a moment ago still counts as being in the call; the recording must not (security review).
INSERT INTO public.chat_call_passes (call_id, user_id, session_id) SELECT call, a, sa FROM ctx;
INSERT INTO r SELECT 'removed_recording_call', COALESCE(public._call_recording_my_call(conv, a)::text, 'none') FROM ctx;
INSERT INTO r SELECT 'member_recording_call', (public._call_recording_my_call(conv, h) = call)::text FROM ctx;

-- 3. The browser reads: the host sees A in the removed list; member B sees nothing; A learns it was the host.
GRANT SELECT ON ctx TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT h FROM ctx), 'role', 'authenticated')::text, true);
INSERT INTO r SELECT 'view_host_is_host', (public.chat_call_host_view(call) ->> 'is_host') FROM ctx;
INSERT INTO r SELECT 'view_host_removed_ids', (SELECT string_agg(x ->> 'id', ',') FROM jsonb_array_elements(public.chat_call_host_view(ctx.call) -> 'removed') x) = ctx.a::text FROM ctx;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT b FROM ctx), 'role', 'authenticated')::text, true);
INSERT INTO r SELECT 'view_member', public.chat_call_host_view(call)::text FROM ctx;
INSERT INTO r SELECT 'removed_me_b', public.chat_call_removed_me(call)::text FROM ctx;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT a FROM ctx), 'role', 'authenticated')::text, true);
INSERT INTO r SELECT 'removed_me_a', public.chat_call_removed_me(call)::text FROM ctx;
INSERT INTO r SELECT 'removed_still_offered', public.chat_call_offered(conv)::text FROM ctx;
DO $$ BEGIN PERFORM count(*) FROM public.chat_call_removals; INSERT INTO r VALUES ('browser_reads_table', 'no_error');
EXCEPTION WHEN OTHERS THEN INSERT INTO r VALUES ('browser_reads_table', SQLSTATE); END $$;
DO $$ DECLARE c record; BEGIN SELECT * INTO c FROM ctx;
  PERFORM public.chat_call_host_act(c.a, c.call, 'let_in', c.a); INSERT INTO r VALUES ('browser_calls_act', 'no_error');
EXCEPTION WHEN OTHERS THEN INSERT INTO r VALUES ('browser_calls_act', SQLSTATE); END $$;
RESET ROLE;

-- 4. Let back in: the row goes and A's entry passes.
INSERT INTO r SELECT 'let_in_a', (public.chat_call_host_act(h, call, 'let_in', a))::text FROM ctx;
INSERT INTO r SELECT 'let_in_row_gone', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.a;
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)  -- A connected again (see section 6)
  SELECT call, 'in-a1', a, now(), now() FROM ctx;
INSERT INTO r SELECT 'let_in_recording_call', (public._call_recording_my_call(conv, a) = call)::text FROM ctx;
INSERT INTO r SELECT 'let_in_entry_ok', ((public.chat_call_issue_pass(a, conv, sa) ->> 'call_id') = call::text)::text FROM ctx;

-- 5. A guest is taken out of the meeting, with no removal row (D5).
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT call, 'in-g', g, now() - interval '3 minutes', now() FROM ctx;
INSERT INTO r SELECT 'remove_guest', (public.chat_call_host_act(h, call, 'remove', g) ->> 'guest') FROM ctx;
INSERT INTO r SELECT 'guest_out_of_meeting', (NOT public._circle_is_member(conv, g))::text FROM ctx;
INSERT INTO r SELECT 'guest_removed_at_set', (SELECT (m.removed_at IS NOT NULL)::text FROM public.chat_circle_members m, ctx WHERE m.conversation_id = ctx.conv AND m.profile_id = ctx.g);
INSERT INTO r SELECT 'guest_no_removal_row', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.g;

-- 6. The host's role passes on (H leaves the meeting): H is refused every action. H removed B and then A, the next in
--    line, so A becomes host while removed: that removal no longer holds for A (review round 1), B's still does.
-- Connected now (A back in after Let back in). Seen rows, not passes: in one transaction now() never moves, so the
-- sweep's gone_at above equals any later pass's issued_at, and P1892's _chat_call_people then drops that pass.
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT call, 'in-b', b, now() - interval '3 minutes', now() FROM ctx
  UNION ALL SELECT call, 'in-a2', a, now() - interval '1 minute', now() FROM ctx;
INSERT INTO r SELECT 'remove_b_by_h', (public.chat_call_host_act(h, call, 'remove', b) ->> 'ok') FROM ctx;
INSERT INTO r SELECT 'remove_a_again_by_h', (public.chat_call_host_act(h, call, 'remove', a) ->> 'ok') FROM ctx;
UPDATE public.chat_circle_members m SET left_at = now() FROM ctx WHERE m.conversation_id = ctx.conv AND m.profile_id = ctx.h;
DO $$
DECLARE c record; act text; st text; agg text := '';
BEGIN
  SELECT * INTO c FROM ctx;
  FOREACH act IN ARRAY ARRAY['mute', 'mute_all', 'remove', 'let_in'] LOOP
    st := 'no_error';
    BEGIN PERFORM public.chat_call_host_act(c.h, c.call, act, c.b); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    agg := agg || act || ':' || st || ' ';
  END LOOP;
  INSERT INTO r VALUES ('refused_former_host', btrim(agg));
END $$;
INSERT INTO r SELECT 'former_host_left_b_removed', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.b;
INSERT INTO r SELECT 'new_host_of_call', (public._chat_call_host_of(call) = a)::text FROM ctx;
INSERT INTO r SELECT 'new_host_removal_row_kept', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.a;
DO $$
DECLARE c record; st text; h text;
BEGIN
  SELECT * INTO c FROM ctx;
  st := 'no_error';
  BEGIN PERFORM public.chat_call_check_join(c.a, c.conv); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO r VALUES ('removed_new_host_joins', st);
  st := 'no_error';
  BEGIN PERFORM public.chat_call_check_join(c.b, c.conv);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h := PG_EXCEPTION_HINT; st := SQLSTATE || ':' || COALESCE(h, ''); END;
  INSERT INTO r VALUES ('b_still_refused', st);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT a FROM ctx), 'role', 'authenticated')::text, true);
INSERT INTO r SELECT 'new_host_removed_me', public.chat_call_removed_me(call)::text FROM ctx;
INSERT INTO r SELECT 'new_host_view_ids', ((SELECT string_agg(x ->> 'id', ',') FROM jsonb_array_elements(public.chat_call_host_view(ctx.call) -> 'removed') x) = ctx.b::text)::text FROM ctx;
RESET ROLE;

-- 7. The call ends: an action for it changes nothing, and B (removed from it) starts the next call in the chat.
UPDATE public.chat_calls x SET ended_at = now(), end_reason = 'empty' FROM ctx WHERE x.id = ctx.call;
DO $$
DECLARE c record; st text := 'no_error';
BEGIN
  SELECT * INTO c FROM ctx;
  BEGIN PERFORM public.chat_call_host_act(c.a, c.call, 'remove', c.h2); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO r VALUES ('ended_call_action', st);
END $$;
INSERT INTO r SELECT 'ended_call_no_new_row', count(*)::text FROM public.chat_call_removals x, ctx WHERE x.call_id = ctx.call AND x.user_id = ctx.h2;
CREATE TEMP TABLE next_call ON COMMIT DROP AS SELECT public.chat_call_issue_pass(b, conv, sb) AS res FROM ctx;
INSERT INTO r SELECT 'next_call_entry_ok', ((res ->> 'call_id') IS NOT NULL AND (res ->> 'call_id') <> (SELECT call::text FROM ctx))::text FROM next_call;

-- 8. An event call: the event's host removes a registered person; the registration and the event's removals stay.
CREATE TEMP TABLE ev ON COMMIT DROP AS SELECT * FROM public.events WHERE meeting_mode = 'online_cp' LIMIT 1;
UPDATE ev SET id = gen_random_uuid(), slug = 'p1865-host-' || replace(gen_random_uuid()::text, '-', ''),
              host_id = (SELECT h FROM ctx), datetime = now() - interval '5 minutes', duration_minutes = 60,
              status = 'upcoming', org_id = NULL, previous_session_event_id = NULL,
              asks_meeting_questions = false;
INSERT INTO r SELECT 'event_fixture_rows', count(*)::text FROM ev;
INSERT INTO public.events SELECT * FROM ev;
INSERT INTO public.event_rsvps (event_id, profile_id) SELECT ev.id, ctx.o FROM ev, ctx;
INSERT INTO public.chat_conversations (id, kind, event_id, calls_enabled)
  SELECT gen_random_uuid(), 'event', ev.id, true FROM ev
   WHERE NOT EXISTS (SELECT 1 FROM public.chat_conversations cv WHERE cv.kind = 'event' AND cv.event_id = ev.id);
CREATE TEMP TABLE ecall ON COMMIT DROP AS
  SELECT (public.chat_call_issue_pass(ctx.h, cv.id, ctx.sh) ->> 'call_id')::uuid AS call, cv.id AS conv
    FROM ctx, ev JOIN public.chat_conversations cv ON cv.kind = 'event' AND cv.event_id = ev.id;
INSERT INTO r SELECT 'event_host_of_call', (public._chat_call_host_of(e.call) = ctx.h)::text FROM ecall e, ctx;
CREATE TEMP TABLE ev_before ON COMMIT DROP AS
  SELECT (SELECT count(*) FROM public.event_rsvps x WHERE x.event_id = ev.id) AS rsvps,
         (SELECT count(*) FROM public.event_removals x WHERE x.event_id = ev.id) AS removals FROM ev;
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT e.call, 'in-o', ctx.o, now() - interval '1 minute', now() FROM ecall e, ctx;
INSERT INTO r SELECT 'event_remove', (public.chat_call_host_act(ctx.h, e.call, 'remove', ctx.o) ->> 'guest') FROM ecall e, ctx;
INSERT INTO r SELECT 'event_rsvps_unchanged', ((SELECT count(*) FROM public.event_rsvps x WHERE x.event_id = ev.id) = b.rsvps
       AND EXISTS (SELECT 1 FROM public.event_rsvps x, ctx WHERE x.event_id = ev.id AND x.profile_id = ctx.o))::text FROM ev, ev_before b;
INSERT INTO r SELECT 'event_removals_unchanged', ((SELECT count(*) FROM public.event_removals x WHERE x.event_id = ev.id) = b.removals)::text FROM ev, ev_before b;
DO $$
DECLARE c record; e record; st text := 'no_error'; h text;
BEGIN
  SELECT * INTO c FROM ctx; SELECT * INTO e FROM ecall;
  BEGIN PERFORM public.chat_call_issue_pass(c.o, e.conv, c.so);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h := PG_EXCEPTION_HINT; st := SQLSTATE || ':' || COALESCE(h, ''); END;
  INSERT INTO r VALUES ('event_removed_entry_sqlstate', st);
  -- A registered person who is not the event's host cannot act.
  st := 'no_error';
  BEGIN PERFORM public.chat_call_host_act(c.o, e.call, 'mute_all', NULL); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  INSERT INTO r VALUES ('event_guest_act', st);
END $$;

-- 9. A one-on-one chat has no host.
CREATE TEMP TABLE dm ON COMMIT DROP AS SELECT gen_random_uuid() AS conv, gen_random_uuid() AS call;
INSERT INTO public.chat_conversations (id, kind, dm_user_a, dm_user_b, calls_enabled)
  SELECT dm.conv, 'dm', LEAST(ctx.a, ctx.b), GREATEST(ctx.a, ctx.b), true FROM dm, ctx;
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, started_by, answered_at)
  SELECT dm.call, dm.conv, now(), now() + interval '1 hour', ctx.a, now() FROM dm, ctx;
INSERT INTO r SELECT 'dm_has_no_host', (public._chat_call_host_of(call) IS NULL)::text FROM dm;

SELECT json_object_agg(k, v) FROM r;
ROLLBACK;
