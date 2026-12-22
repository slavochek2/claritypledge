#!/bin/bash
# scripts/test-p1822-switch-off.sh — P1822 regression: with the emergency switch off, a free account is limited by
# nothing; with it on, the same account is limited. Runs on the active TEST server inside one transaction that is
# always rolled back (the switch, a stubbed Mirror count and nothing else are touched). Exit 0 = pass.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
OUT=$("$ROOT/scripts/selfhosted/run-test-sql.sh" <<'SQL'
BEGIN;
CREATE TEMP TABLE r(k text, v text) ON COMMIT DROP;
-- A free person: a profile with no plan record and not exempt.
CREATE TEMP TABLE who ON COMMIT DROP AS
  SELECT p.id FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM public.user_plans u WHERE u.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.plan_exempt e WHERE e.user_id = p.id)
   LIMIT 1;
-- Every Mirror message used up, so only the switch decides.
CREATE OR REPLACE FUNCTION public._plan_mirror_used(p_uid uuid) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT 100000 $$;
UPDATE public.plan_settings SET enforce = true;
INSERT INTO r SELECT 'on_limited',  public._plan_limited(id)::text FROM who;
INSERT INTO r SELECT 'on_call_cap_finite', (public._plan_call_end_cap(id, now(), NULL) < 'infinity')::text FROM who;
INSERT INTO r SELECT 'on_mirror_allowed', public._plan_mirror_allowed(id)::text FROM who;
UPDATE public.plan_settings SET enforce = false;
INSERT INTO r SELECT 'off_limited',  public._plan_limited(id)::text FROM who;
INSERT INTO r SELECT 'off_call_cap_finite', (public._plan_call_end_cap(id, now(), NULL) < 'infinity')::text FROM who;
INSERT INTO r SELECT 'off_mirror_allowed', public._plan_mirror_allowed(id)::text FROM who;
INSERT INTO r SELECT 'people_found', count(*)::text FROM who;
SELECT json_object_agg(k, v) AS res FROM r;
ROLLBACK;
SQL
)
echo "$OUT"
python3 - "$OUT" <<'PY'
import json, sys
res = json.loads(sys.argv[1])[0]['res'] or {}
want = {'people_found': '1', 'on_limited': 'true', 'on_call_cap_finite': 'true', 'on_mirror_allowed': 'false',
        'off_limited': 'false', 'off_call_cap_finite': 'false', 'off_mirror_allowed': 'true'}
bad = {k: (res.get(k), v) for k, v in want.items() if res.get(k) != v}
if bad:
    print('FAIL', bad); sys.exit(1)
print('PASS: switch on limits a free account (plan flag, call cap, Mirror); switch off lifts those three')
PY
