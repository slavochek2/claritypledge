#!/bin/bash
# scripts/test-p1822-grace.sh — P1822 item 6: in a call hosted by a Free person (switch on), a third person gets a
# 5 minute grace, the server removes them once it runs out (sweep) or refuses their pass (issue_pass), leaving and
# rejoining does not reset the 5 minutes, and with the switch off the third person is never removed.
# Runs on the active TEST server inside ONE transaction that always ends in ROLLBACK. Exit 0 = pass.
# Output contract: status lines use colons only, never the redirect characters (shell-safety rule).
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
OUT=$("$ROOT/scripts/selfhosted/run-test-sql.sh" <<'SQL'
BEGIN;
CREATE TEMP TABLE r(k text, v text) ON COMMIT DROP;
-- Three free people: profiles with no plan record, not exempt, not premium.
CREATE TEMP TABLE ppl ON COMMIT DROP AS
  SELECT p.id, row_number() OVER (ORDER BY p.id) AS n
    FROM public.profiles p
   WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_plans x WHERE x.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.plan_exempt e WHERE e.user_id = p.id)
   ORDER BY p.id LIMIT 3;
CREATE TEMP TABLE ctx(host uuid, a uuid, b uuid, conv uuid, call uuid, sa uuid, sb uuid, sh uuid, lease uuid) ON COMMIT DROP;
INSERT INTO ctx(host, a, b, conv, call, sh, sa, sb, lease)
  SELECT (SELECT id FROM ppl WHERE n = 1), (SELECT id FROM ppl WHERE n = 2), (SELECT id FROM ppl WHERE n = 3),
         gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid();
INSERT INTO r SELECT 'people_found', (SELECT count(*) FROM ppl)::text;

UPDATE public.plan_settings SET enforce = true;
UPDATE public.chat_call_settings SET founder_only = false;
UPDATE public.chat_call_sweep_state SET lease_id = (SELECT lease FROM ctx), lease_until = now() + interval '1 hour',
       last_run_at = now(), last_ok_at = now();

-- A circle chat with the three, a running call started by the host 30 minutes ago, one login session each.
INSERT INTO public.chat_conversations (id, kind, created_by, title, calls_enabled)
  SELECT conv, 'circle', host, 'p1822 grace test', true FROM ctx;
INSERT INTO public.chat_circle_members (conversation_id, profile_id, way)
  SELECT conv, x, 'host' FROM ctx, LATERAL (VALUES (host), (a), (b)) v(x);
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, started_by)
  SELECT call, conv, now() - interval '30 minutes', now() + interval '30 minutes', host FROM ctx;
INSERT INTO public.chat_call_watch (call_id) SELECT call FROM ctx;
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
  SELECT sh, host, now(), now() FROM ctx UNION ALL SELECT sa, a, now(), now() FROM ctx UNION ALL SELECT sb, b, now(), now() FROM ctx;
-- Host and A are in the room (the two Free seats).
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT call, 'sid-host', host, now() - interval '29 minutes', now() FROM ctx
  UNION ALL SELECT call, 'sid-a', a, now() - interval '28 minutes', now() FROM ctx;

INSERT INTO r SELECT 'host_limited', public._plan_limited(host)::text FROM ctx;

-- 1. The third person asks to join: a grace, about 5 minutes ahead.
-- Through the real pass function (P1805's rate check and P1822's grace together), not the helper.
CREATE TEMP TABLE pass_b ON COMMIT DROP AS SELECT public.chat_call_issue_pass(b, conv, sb) AS res FROM ctx;
INSERT INTO r SELECT 'grace_until_secs', round(extract(epoch FROM ((res ->> 'grace_until')::timestamptz - now())))::text FROM pass_b;
INSERT INTO r SELECT 'grace_rows', count(*)::text FROM public.plan_call_grace g, ctx WHERE g.call_id = ctx.call AND g.user_id = ctx.b;
-- B is now in the room.
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen) SELECT call, 'sid-b', b, now(), now() FROM ctx;

-- Sweep while the grace runs: nobody is removed.
CREATE TEMP TABLE sw1 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-host','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '29 minutes')),
    jsonb_build_object('sid','sid-a','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '28 minutes')),
    jsonb_build_object('sid','sid-b','identity',c.b::text,'session',c.sb::text,'joined_at',extract(epoch FROM now())))) AS res FROM ctx c;
INSERT INTO r SELECT 'sweep_during_grace_remove', (res -> 'remove')::text FROM sw1;

-- 3a. Leave and rejoin inside the grace: the original start is kept (not reset to now).
CREATE TEMP TABLE orig ON COMMIT DROP AS SELECT g.started_at FROM public.plan_call_grace g, ctx WHERE g.call_id = ctx.call AND g.user_id = ctx.b;
UPDATE public.chat_call_seen s SET gone_at = now() FROM ctx WHERE s.call_id = ctx.call AND s.user_id = ctx.b;
DELETE FROM public.chat_call_passes p USING ctx WHERE p.call_id = ctx.call AND p.user_id = ctx.b;
INSERT INTO r SELECT 'rejoin_in_grace_returns_original', (public._plan_pass_grace(call, host, b, 2) = (SELECT started_at FROM orig) + interval '5 minutes')::text FROM ctx;
INSERT INTO r SELECT 'rejoin_in_grace_start_unchanged', ((SELECT g.started_at FROM public.plan_call_grace g, ctx WHERE g.call_id = ctx.call AND g.user_id = ctx.b) = (SELECT started_at FROM orig))::text;

-- Time passes: the grace began 6 minutes ago.
UPDATE public.plan_call_grace g SET started_at = now() - interval '6 minutes' FROM ctx WHERE g.call_id = ctx.call AND g.user_id = ctx.b;
-- B is still connected in the engine (gone_at cleared again by the next sweep).
CREATE TEMP TABLE sw2 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-host','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '29 minutes')),
    jsonb_build_object('sid','sid-a','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '28 minutes')),
    jsonb_build_object('sid','sid-b','identity',c.b::text,'session',c.sb::text,'joined_at',extract(epoch FROM now()-interval '6 minutes')))) AS res FROM ctx c;
INSERT INTO r SELECT 'sweep_after_grace_remove', (res -> 'remove')::text FROM sw2;
INSERT INTO r SELECT 'sweep_after_grace_call_ended', (res ->> 'end') IS NOT NULL AS v FROM sw2;

-- 3b. Leave and rejoin after the 5 minutes: refused, and the clock is not reset.
UPDATE public.chat_call_seen s SET gone_at = now() FROM ctx WHERE s.call_id = ctx.call AND s.user_id = ctx.b;
DO $$
DECLARE c record; v_state text := 'no_error';
BEGIN
  SELECT * INTO c FROM ctx;
  BEGIN
    PERFORM public._plan_pass_grace(c.call, c.host, c.b, 2);
  EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE;
  END;
  INSERT INTO r VALUES ('rejoin_after_grace_sqlstate', v_state);
  -- The pass function itself refuses the third person once the grace is spent (the server, not the browser).
  v_state := 'no_error';
  BEGIN
    PERFORM public.chat_call_issue_pass(c.b, c.conv, c.sb);
  EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE;
  END;
  INSERT INTO r VALUES ('issue_pass_after_grace_sqlstate', v_state);
END $$;
INSERT INTO r SELECT 'rejoin_after_grace_start_not_reset', ((SELECT g.started_at FROM public.plan_call_grace g, ctx WHERE g.call_id = ctx.call AND g.user_id = ctx.b) < now() - interval '5 minutes')::text;

-- 4. Control: switch off, the same expired third person is not removed and gets no refusal.
UPDATE public.plan_settings SET enforce = false;
CREATE TEMP TABLE sw3 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-host','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '29 minutes')),
    jsonb_build_object('sid','sid-a','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '28 minutes')),
    jsonb_build_object('sid','sid-b','identity',c.b::text,'session',c.sb::text,'joined_at',extract(epoch FROM now()-interval '6 minutes')))) AS res FROM ctx c;
INSERT INTO r SELECT 'off_sweep_remove', (res -> 'remove')::text FROM sw3;
INSERT INTO r SELECT 'off_pass_grace_is_null', (public._plan_pass_grace(call, host, b, 2) IS NULL)::text FROM ctx;

-- 5. P1825 kept through the merge: the host alone in a circle meeting for 6 minutes is NOT ended (20 minutes plus
--    Stay); alone for 22 minutes, it ends as 'alone' (control: the same sweep can end it).
UPDATE public.chat_call_watch w SET alone_since = now() - interval '6 minutes', alone_ack_at = NULL FROM ctx WHERE w.call_id = ctx.call;
CREATE TEMP TABLE sw4 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-host','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '29 minutes')))) AS res FROM ctx c;
INSERT INTO r SELECT 'circle_alone_6min_end', COALESCE(res ->> 'end', 'none') FROM sw4;
UPDATE public.chat_call_watch w SET alone_since = now() - interval '22 minutes', alone_ack_at = NULL FROM ctx WHERE w.call_id = ctx.call;
CREATE TEMP TABLE sw5 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c.call, true, jsonb_build_array(
    jsonb_build_object('sid','sid-host','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '29 minutes')))) AS res FROM ctx c;
INSERT INTO r SELECT 'circle_alone_22min_end', COALESCE(res ->> 'end', 'none') FROM sw5;

-- 6. An upgrade landing just before the Free deadline, swept just after it: the call goes on to the full length.
--    Control: the same call with the host Free again is cut back to 90 minutes and ends ('hour').
UPDATE public.plan_settings SET enforce = true;
CREATE TEMP TABLE c2 ON COMMIT DROP AS SELECT gen_random_uuid() AS call;
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, started_by)
  SELECT c2.call, ctx.conv, now() - interval '90 minutes 10 seconds', now() - interval '10 seconds', ctx.host FROM ctx, c2;
INSERT INTO public.chat_call_watch (call_id) SELECT call FROM c2;
INSERT INTO public.plan_exempt (user_id) SELECT host FROM ctx;
-- The plan change itself moves the deadline, before any sweep (the sweep start-up and a reconnect read it).
INSERT INTO r SELECT 'upgrade_moves_deadline_before_sweep_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text
  FROM public.chat_calls x, c2 WHERE x.id = c2.call;
CREATE TEMP TABLE sw6 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c2.call, true, jsonb_build_array(
    jsonb_build_object('sid','h2','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '90 minutes')),
    jsonb_build_object('sid','a2','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '90 minutes')))) AS res FROM ctx c, c2;
INSERT INTO r SELECT 'upgraded_after_deadline_end', COALESCE(res ->> 'end', 'none') FROM sw6;
INSERT INTO r SELECT 'upgraded_after_deadline_ends_in_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text
  FROM public.chat_calls x, c2 WHERE x.id = c2.call;
DELETE FROM public.plan_exempt e USING ctx WHERE e.user_id = ctx.host;
INSERT INTO r SELECT 'downgrade_moves_deadline_back_before_sweep', (x.ends_at < now())::text FROM public.chat_calls x, c2 WHERE x.id = c2.call;
-- The paid path: a Premium plan record written by the webhook moves it too; removing it moves it back.
INSERT INTO public.user_plans (user_id, status, stripe_customer_id, stripe_subscription_id, current_period_end)
  SELECT host, 'active', 'cus_p1822test', 'sub_p1822test_' || replace(gen_random_uuid()::text, '-', ''), now() + interval '30 days' FROM ctx;
INSERT INTO r SELECT 'paid_plan_moves_deadline_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text FROM public.chat_calls x, c2 WHERE x.id = c2.call;
DELETE FROM public.user_plans u USING ctx WHERE u.user_id = ctx.host;
INSERT INTO r SELECT 'paid_plan_removed_moves_back', (x.ends_at < now())::text FROM public.chat_calls x, c2 WHERE x.id = c2.call;
-- The emergency switch: off lifts the Free cap at once; on again puts it back.
UPDATE public.plan_settings SET enforce = false;
INSERT INTO r SELECT 'switch_off_moves_deadline_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text FROM public.chat_calls x, c2 WHERE x.id = c2.call;
UPDATE public.plan_settings SET enforce = true;
INSERT INTO r SELECT 'switch_on_moves_back', (x.ends_at < now())::text FROM public.chat_calls x, c2 WHERE x.id = c2.call;
CREATE TEMP TABLE sw7 ON COMMIT DROP AS
  SELECT public.chat_call_sweep_call(c.lease, c2.call, true, jsonb_build_array(
    jsonb_build_object('sid','h2','identity',c.host::text,'session',c.sh::text,'joined_at',extract(epoch FROM now()-interval '90 minutes')),
    jsonb_build_object('sid','a2','identity',c.a::text,'session',c.sa::text,'joined_at',extract(epoch FROM now()-interval '90 minutes')))) AS res FROM ctx c, c2;
INSERT INTO r SELECT 'free_again_end', COALESCE(res ->> 'end', 'none') FROM sw7;

-- 7. An online event meeting follows a plan change of the meeting host at once too.
CREATE TEMP TABLE ev ON COMMIT DROP AS SELECT * FROM public.events WHERE meeting_mode = 'online_cp' LIMIT 1;
UPDATE ev SET id = gen_random_uuid(), slug = 'p1822-grace-' || replace(gen_random_uuid()::text, '-', ''),
              host_id = (SELECT host FROM ctx), datetime = now() - interval '91 minutes', duration_minutes = 150,
              status = 'upcoming', org_id = NULL, previous_session_event_id = NULL;
INSERT INTO r SELECT 'meeting_fixture_rows', count(*)::text FROM ev;
INSERT INTO public.events SELECT * FROM ev;
INSERT INTO public.chat_conversations (id, kind, event_id, calls_enabled)
  SELECT gen_random_uuid(), 'event', ev.id, true FROM ev
   WHERE NOT EXISTS (SELECT 1 FROM public.chat_conversations cv WHERE cv.kind = 'event' AND cv.event_id = ev.id);
CREATE TEMP TABLE c3 ON COMMIT DROP AS SELECT gen_random_uuid() AS call;
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, started_by)
  SELECT c3.call, cv.id, now() - interval '90 minutes 10 seconds', now() - interval '10 seconds', ctx.a
    FROM c3, ctx, ev JOIN public.chat_conversations cv ON cv.kind = 'event' AND cv.event_id = ev.id;
INSERT INTO public.plan_exempt (user_id) SELECT host FROM ctx;
-- Schedule end: start + 150 min + 15 min grace = 74 minutes from now (the 3-hour cap is later).
INSERT INTO r SELECT 'meeting_upgrade_moves_deadline_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text
  FROM public.chat_calls x, c3 WHERE x.id = c3.call;
-- An exempt-list UPDATE moving the entry to someone else refreshes the old person (back to Free).
UPDATE public.plan_exempt e SET user_id = ctx.b FROM ctx WHERE e.user_id = ctx.host;
INSERT INTO r SELECT 'exempt_update_moves_old_back', (x.ends_at < now())::text FROM public.chat_calls x, c3 WHERE x.id = c3.call;
UPDATE public.plan_exempt e SET user_id = ctx.host FROM ctx WHERE e.user_id = ctx.b;
DELETE FROM public.plan_exempt e USING ctx WHERE e.user_id = ctx.host;
INSERT INTO r SELECT 'meeting_downgrade_moves_back', (x.ends_at < now())::text FROM public.chat_calls x, c3 WHERE x.id = c3.call;

-- 8. A meeting whose host account was erased (host_id NULL) follows whoever started the call: A here.
UPDATE public.events e SET host_id = NULL FROM ev WHERE e.id = ev.id;
UPDATE public.chat_calls x SET ends_at = now() - interval '10 seconds' FROM c3 WHERE x.id = c3.call;
INSERT INTO public.plan_exempt (user_id) SELECT a FROM ctx;
INSERT INTO r SELECT 'hostless_meeting_follows_starter_min', round(extract(epoch FROM (x.ends_at - now())) / 60)::text
  FROM public.chat_calls x, c3 WHERE x.id = c3.call;

SELECT json_object_agg(k, v) AS res FROM r;
ROLLBACK;
SQL
)
echo "$OUT"
python3 - "$OUT" <<'PY'
import json, sys
res = json.loads(sys.argv[1])[0]['res']
sid_b = '["sid-b"]'
want = {
    'people_found': '3',
    # 6. upgrade just before the Free deadline, swept after it: continues to 180 min; Free again: ends
    'upgraded_after_deadline_end': 'none',
    'upgraded_after_deadline_ends_in_min': '90',
    'free_again_end': 'hour',
    'upgrade_moves_deadline_before_sweep_min': '90',
    'downgrade_moves_deadline_back_before_sweep': 'true',
    'paid_plan_moves_deadline_min': '90',
    'paid_plan_removed_moves_back': 'true',
    'switch_off_moves_deadline_min': '90',
    'switch_on_moves_back': 'true',
    'meeting_upgrade_moves_deadline_min': '74',
    'meeting_downgrade_moves_back': 'true',
    'meeting_fixture_rows': '1',
    'exempt_update_moves_old_back': 'true',
    'hostless_meeting_follows_starter_min': '74',
    # 5. P1825 through the merge: circle host alone 6 min stays; 22 min ends
    'circle_alone_6min_end': 'none',
    'circle_alone_22min_end': 'alone',
    'host_limited': 'true',
    # 1. a third person gets about 5 minutes, one grace row
    'grace_rows': '1',
    'sweep_during_grace_remove': '[]',
    # 3a. rejoin inside the grace keeps the original clock
    'rejoin_in_grace_returns_original': 'true',
    'rejoin_in_grace_start_unchanged': 'true',
    # 2. after 5 minutes the sweep removes exactly the third person
    'sweep_after_grace_remove': sid_b,
    'sweep_after_grace_call_ended': 'false',
    # 3b. rejoin after expiry is refused (CC030) and does not reset the clock
    'rejoin_after_grace_sqlstate': 'CC030',
    'issue_pass_after_grace_sqlstate': 'CC030',
    'rejoin_after_grace_start_not_reset': 'true',
    # 4. control: switch off
    'off_sweep_remove': '[]',
    'off_pass_grace_is_null': 'true',
}
bad = {k: (res.get(k), v) for k, v in want.items() if res.get(k) != v}
secs = int(float(res.get('grace_until_secs', '-1')))
if not 295 <= secs <= 300:
    bad['grace_until_secs'] = (res.get('grace_until_secs'), 'between 295 and 300')
if bad:
    print('FAIL:', json.dumps(bad)); sys.exit(1)
print('PASS: third person gets a 5 minute grace; sweep and pass refuse them after it; rejoin does not reset it; switch off removes nobody')
PY
