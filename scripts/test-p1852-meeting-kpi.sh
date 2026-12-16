#!/bin/bash
# scripts/test-p1852-meeting-kpi.sh — P1852: docs/technical/meeting-kpi.sql counts a meeting only when someone other
# than its host was in the call with another person for 5+ minutes, and leaves out meetings hosted by an admin or a demo account.
# Runs the real query file on the active TEST server inside ONE transaction that always ends in ROLLBACK. Exit 0 = pass.
# Output contract: status lines use colons only, never the redirect characters (shell-safety rule).
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
KPI="$(cat "$ROOT/docs/technical/meeting-kpi.sql")"
OUT=$("$ROOT/scripts/selfhosted/run-test-sql.sh" <<SQL
BEGIN;
CREATE TEMP TABLE r(k text, v text) ON COMMIT DROP;
CREATE TEMP TABLE ppl ON COMMIT DROP AS
  SELECT p.id, row_number() OVER (ORDER BY p.id) AS n FROM public.profiles p
   WHERE NOT COALESCE(p.is_admin, false) AND NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = p.id)
   ORDER BY p.id LIMIT 2;
-- One case per week, long in the past, so no real TEST row can share a week with it.
-- host: 'person', 'admin' or 'demo'. who: whose connection it is. mins: how long it was seen.
CREATE TEMP TABLE cases(name text, host text, who text, mins numeric, kind text, at timestamptz, conv uuid, call uuid) ON COMMIT DROP;
INSERT INTO cases
  SELECT v.name, v.host, v.who, v.mins, v.kind, v.at::timestamptz, gen_random_uuid(), gen_random_uuid()
    FROM (VALUES
      ('guest_6min',     'person', 'guest', 6,   'circle', '2001-01-03 10:00+00'),
      ('guest_exact_5',  'person', 'guest', 5,   'circle', '2001-01-10 10:00+00'),
      ('guest_2min',     'person', 'guest', 2,   'circle', '2001-01-17 10:00+00'),
      ('host_alone',     'person', 'host',  40,  'circle', '2001-01-24 10:00+00'),
      ('admin_host',     'admin',  'guest', 6,   'circle', '2001-01-31 10:00+00'),
      ('demo_host',      'demo',   'guest', 6,   'circle', '2001-02-07 10:00+00'),
      ('guest_alone',    'person', 'guest', 8,   'circle', '2001-03-07 10:00+00'),
      ('host_left',      'person', 'guest', 9,   'circle', '2001-03-14 10:00+00'),
      ('sunday_utc',     'person', 'guest', 6,   'circle', '2001-02-18 23:56+00')
    ) AS v(name, host, who, mins, kind, at);
CREATE TEMP TABLE hosts ON COMMIT DROP AS
  SELECT 'person' AS host, (SELECT id FROM ppl WHERE n = 1) AS id
  UNION ALL SELECT 'admin', (SELECT id FROM public.profiles WHERE is_admin ORDER BY id LIMIT 1)
  UNION ALL SELECT 'demo', (SELECT d.user_id FROM public.demo_accounts d JOIN public.profiles p ON p.id = d.user_id ORDER BY 1 LIMIT 1);
INSERT INTO r SELECT 'host_' || host, (id IS NOT NULL)::text FROM hosts;
INSERT INTO public.chat_conversations (id, kind, created_by, title) SELECT c.conv, c.kind, h.id, 'p1852 kpi test' FROM cases c JOIN hosts h USING (host);
INSERT INTO public.chat_calls (id, conversation_id, started_at, ends_at, ended_at, end_reason, started_by)
  SELECT c.call, c.conv, c.at, c.at + interval '60 minutes', c.at + interval '60 minutes', 'empty', h.id FROM cases c JOIN hosts h USING (host);
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen, gone_at)
  SELECT c.call, 'sid', CASE c.who WHEN 'host' THEN h.id ELSE (SELECT id FROM ppl WHERE n = 2) END,
         c.at, c.at + c.mins * interval '1 minute', c.at + (c.mins + 1) * interval '1 minute'
    FROM cases c JOIN hosts h USING (host);
-- The host is there too, for the whole hour; only one minute in host_left, and never in guest_alone.
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT c.call, 'host', h.id, c.at, c.at + CASE c.name WHEN 'host_left' THEN interval '1 minute' ELSE interval '60 minutes' END
    FROM cases c JOIN hosts h USING (host) WHERE c.who = 'guest' AND c.name <> 'guest_alone';
-- The Sunday call runs past midnight UTC and the guest reconnects in the new week: still one week.
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT c.call, 'again', (SELECT id FROM ppl WHERE n = 2), c.at + interval '10 minutes', c.at + interval '20 minutes' FROM cases c WHERE c.name = 'sunday_utc';
-- A second qualifying call in the first meeting, the same week: still one meeting.
WITH k AS (INSERT INTO public.chat_calls (conversation_id, started_at, ends_at, ended_at, end_reason, started_by)
  SELECT c.conv, c.at + interval '1 day', c.at + interval '25 hours', c.at + interval '25 hours', 'empty', h.id
    FROM cases c JOIN hosts h USING (host) WHERE c.name = 'guest_6min' RETURNING id, started_at)
INSERT INTO public.chat_call_seen (call_id, sid, user_id, joined_at, last_seen)
  SELECT k.id, 'sid2', (SELECT id FROM ppl WHERE n = 2), k.started_at, k.started_at + interval '9 minutes' FROM k
  UNION ALL SELECT k.id, 'host2', (SELECT id FROM ppl WHERE n = 1), k.started_at, k.started_at + interval '9 minutes' FROM k;
CREATE TEMP TABLE kpi ON COMMIT DROP AS
$KPI;
INSERT INTO r SELECT c.name, COALESCE((SELECT k.meetings::text FROM kpi k
   WHERE k.week_starting = date_trunc('week', c.at AT TIME ZONE 'UTC')::date), '0') FROM cases c;
INSERT INTO r SELECT 'sunday_week', COALESCE((SELECT string_agg(week_starting::text, ',') FROM kpi WHERE week_starting BETWEEN '2001-02-10' AND '2001-02-28'), 'none');
SELECT 'RES:' || k || '=' || v FROM r ORDER BY k;
ROLLBACK;
SQL
) || { echo "FAIL: the SQL run failed"; echo "$OUT"; exit 1; }

fail=0
check() {
  if grep -qE "RES:$1=$2([^0-9,-]|\$)" < <(printf '%s\n' "$OUT"); then echo "ok: $1 is $2"; else
    echo "FAIL: $1 should be $2, got: $(grep -F "RES:$1=" < <(printf '%s\n' "$OUT") || echo nothing)"; fail=1; fi
}
check host_person true
check host_admin true
check host_demo true
check guest_6min 1
check guest_exact_5 1
check guest_2min 0
check host_alone 0
check guest_alone 0
check host_left 0
check admin_host 0
check demo_host 0
check sunday_utc 1
check sunday_week 2001-02-12
exit "$fail"
