#!/usr/bin/env python3
"""monthly-cost-report.py — P1823. What did one month of transcription, Mirror replies, Clarify
drafts and calls cost, in total and per active user, against P1794's Cost Budget estimates?

    python3 scripts/monthly-cost-report.py [--month YYYY-MM] [--eur-usd RATE]
        [--livekit-minutes N --livekit-source TEXT] [--out PATH] [--fixture FILE]

--month defaults to the previous calendar month (UTC). The report is written to
.private/docs/usage/cost-report-YYYY-MM.md (gitignored; account usage never enters a public file).

Sources, all read-only:
  * prod database through scripts/supabase-readonly-sql.py (read-only token, never a write key):
    mirror_ai_spend (settled actual_usd per owner, buckets reply / portrait / canvas),
    chat_messages.audio_duration_ms (chat voice minutes per author), active users.
  * Google billing export (BigQuery, dataset from ~/.agents/ai-keys/config.env) for the product
    keys in ~/.agents/ai-keys/registry.json, by invoice month, gross cost before credits.
  * LiveKit participant minutes: passed in (the Billing page has no API on the free plan,
    decisions.md 2026-12-01). Absent means calls are UNKNOWN, never zero.

Any source that cannot be read is named in the report's "Not measured" section and its figures
print as UNKNOWN. Exit 0: report written. Exit 2: could not write a report at all.
--fixture FILE replaces every network read with the JSON in FILE (tests).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# P1794 Cost Budget (features/done/2026-06-10/p1794_three_plan_pricing_page.md), USD.
EST = {
    "transcription_per_min": 0.005,
    "mirror_reply": 0.0033,
    "calls_per_participant_min": 0.0005,  # LiveKit Ship plan rate; the project is on free Build
}
PRICE_MONTHLY = 29.0
PRICE_YEARLY_PER_MONTH = round(290.0 / 12, 2)  # 24.17
MARGIN_TARGET = 0.30

# Registry key name -> what it pays for. cp-batch also carries agent tooling, so it overstates.
KEYS = {
    "cp-batch": "live transcription (shared with agent tooling: overstates)",
    "cp-chat-voice-prod": "chat voice transcription",
    "cp-mirror": "Mirror replies and portraits",
    "cp-canvas-prod": "Clarify drafts",
}

# Test and agent accounts are not users.
NOT_USER_SQL = "(p.email IS NULL OR p.email NOT ILIKE '%@claritypledge.com')"


def month_bounds(month: str) -> tuple[str, str]:
    y, m = (int(x) for x in month.split("-"))
    start = dt.date(y, m, 1)
    end = dt.date(y + (m == 12), m % 12 + 1, 1)
    return start.isoformat(), end.isoformat()


def prev_month(today: dt.date) -> str:
    first = today.replace(day=1)
    last = first - dt.timedelta(days=1)
    return f"{last.year:04d}-{last.month:02d}"


# ---------------------------------------------------------------- readers (network)

def ro_sql(sql: str):
    r = subprocess.run(
        [sys.executable, str(ROOT / "scripts/supabase-readonly-sql.py"), "--env", "prod", sql],
        capture_output=True, text=True, timeout=120,
    )
    if r.returncode != 0:
        raise RuntimeError(f"read-only SQL failed (exit {r.returncode}): {r.stdout.strip()[:200]}")
    rows = json.loads(r.stdout)
    if not isinstance(rows, list):
        raise RuntimeError(f"read-only SQL returned no rows array: {r.stdout.strip()[:200]}")
    return rows


def read_db(start: str, end: str) -> dict:
    def w(alias: str = "") -> str:
        c = f"{alias}.created_at" if alias else "created_at"
        return f"{c} >= '{start}' AND {c} < '{end}'"
    spend = ro_sql(
        "SELECT s.owner_id::text AS owner, s.bucket, count(*)::int AS n, "
        "sum(s.actual_usd)::float AS usd FROM public.mirror_ai_spend s "
        f"LEFT JOIN public.profiles p ON p.id = s.owner_id WHERE s.state = 'settled' "
        f"AND {w('s')} AND {NOT_USER_SQL} GROUP BY 1, 2"
    )
    voice = ro_sql(
        "SELECT m.author_id::text AS owner, count(*)::int AS n, "
        "(sum(m.audio_duration_ms) / 60000.0)::float AS minutes FROM public.chat_messages m "
        "LEFT JOIN public.profiles p ON p.id = m.author_id "
        f"WHERE m.audio_duration_ms IS NOT NULL AND {w('m')} AND {NOT_USER_SQL} GROUP BY 1"
    )
    active = ro_sql(
        "SELECT count(DISTINCT u)::int AS n FROM ("
        f"SELECT author_id AS u FROM public.chat_messages WHERE {w()} "
        f"UNION SELECT owner_id FROM public.mirror_ai_spend WHERE {w()} "
        f"UNION SELECT user_id FROM public.transcribe_clip_rate_limits WHERE called_at >= '{start}' AND called_at < '{end}'"
        f") a JOIN public.profiles p ON p.id = a.u WHERE {NOT_USER_SQL}"
    )
    return {"spend": spend, "voice": voice, "active_users": active[0]["n"]}


def read_billing(month: str) -> dict:
    home = Path(os.environ.get("AI_KEYS_HOME", Path.home() / ".agents/ai-keys"))
    reg = json.loads((home / "registry.json").read_text())
    ids = {k["name"]: k["project_id"] for k in reg["keys"] if k["name"] in KEYS}
    missing = sorted(set(KEYS) - set(ids))
    dataset = os.environ.get("AI_KEYS_BILLING_DATASET")
    if not dataset:
        for line in (home / "config.env").read_text().splitlines():
            if line.startswith("AI_KEYS_BILLING_DATASET="):
                dataset = line.split("=", 1)[1].strip().strip('"\'')
    if not dataset:
        raise RuntimeError("AI_KEYS_BILLING_DATASET not set")
    in_list = ",".join(f"'{p}'" for p in ids.values())
    sql = (
        f"SELECT project.id AS id, currency, SUM(cost) AS cost FROM `{dataset}` "
        f"WHERE invoice.month = '{month.replace('-', '')}' AND project.id IN ({in_list}) GROUP BY 1, 2"
    )
    r = subprocess.run(
        ["bq", "query", "--use_legacy_sql=false", "--format=json", sql],
        capture_output=True, text=True, timeout=180,
    )
    if r.returncode != 0:
        raise RuntimeError(f"bq query failed (exit {r.returncode}): {(r.stderr or r.stdout).strip()[:200]}")
    rows = json.loads(r.stdout or "[]")
    by_id = {row["id"]: row for row in rows}
    out = {}
    for name, pid in ids.items():
        row = by_id.get(pid)
        out[name] = {"cost": float(row["cost"]), "currency": row["currency"]} if row else {"cost": 0.0, "currency": "EUR"}
    return {"keys": out, "missing": missing}


# ---------------------------------------------------------------- arithmetic

def fmt(x, digits=4):
    return "UNKNOWN" if x is None else f"{x:.{digits}f}"


def build(month: str, db: dict | None, bill: dict | None, eur_usd: float | None,
          lk_minutes: float | None, lk_source: str | None, errors: list[str]) -> str:
    L: list[str] = []
    gaps = list(errors)
    to_usd = (lambda eur: None if eur is None or eur_usd is None else eur * eur_usd)
    if eur_usd is None:
        gaps.append("No EUR to USD rate given: billed (EUR) figures are not converted, and the comparisons that need USD print UNKNOWN.")

    active = db["active_users"] if db else None
    L += [f"# Monthly cost report, {month} (P1823)", "",
          f"Generated {dt.datetime.now(dt.timezone.utc):%Y-%m-%d %H:%M} UTC by scripts/monthly-cost-report.py. Private: account usage and spend.", "",
          f"**Active users:** {active if active is not None else 'UNKNOWN'} (people who sent a chat message, used Mirror or Clarify, or transcribed a clip this month; @claritypledge.com test and agent accounts excluded). "
          "No plan record exists yet (P1822), so every figure is all users, not split free and paying.", ""]

    # Mirror ledger (USD, exact per owner)
    buckets: dict[str, dict] = {}
    per_owner: dict[str, float] = {}
    if db:
        for r in db["spend"]:
            b = buckets.setdefault(r["bucket"], {"n": 0, "usd": 0.0})
            b["n"] += r["n"]; b["usd"] += r["usd"] or 0.0
            per_owner[r["owner"] or "erased"] = per_owner.get(r["owner"] or "erased", 0.0) + (r["usd"] or 0.0)

    # Chat voice minutes
    voice_min = sum(r["minutes"] or 0.0 for r in db["voice"]) if db else None
    voice_by = {r["owner"]: r["minutes"] or 0.0 for r in db["voice"]} if db else {}

    keys = bill["keys"] if bill else {}
    if bill and bill["missing"]:
        gaps.append(f"Registry has no project for: {', '.join(bill['missing'])}.")
    eur = lambda k: keys[k]["cost"] if k in keys else None

    # Transcription
    L += ["## Transcription", ""]
    cv_eur, batch_eur = eur("cp-chat-voice-prod"), eur("cp-batch")
    unit_eur = (cv_eur / voice_min) if (cv_eur is not None and voice_min) else None
    L.append(f"- Chat voice: {fmt(voice_min, 2)} min recorded; billed EUR {fmt(cv_eur)}. "
             f"Measured per minute: EUR {fmt(cv_eur)} / {fmt(voice_min, 2)} min = EUR {fmt(unit_eur)} "
             f"= USD {fmt(to_usd(unit_eur))} against the estimate USD {EST['transcription_per_min']}.")
    L.append(f"- Live transcription: billed EUR {fmt(batch_eur)} (key also used by agent tooling, so this overstates). "
             "Minutes are not recorded per user or in total, so no per-minute figure.")
    if voice_min == 0:
        gaps.append("No chat voice minutes this month: no measured transcription rate.")
    gaps.append("Live-room transcription minutes are not recorded anywhere (no per-user or total audio length); only its bill is known.")
    L.append("")

    # Mirror / Clarify
    L += ["## Mirror replies, portraits and Clarify drafts (ledger, USD)", ""]
    for b, label in (("reply", "Mirror replies"), ("portrait", "Portraits"), ("canvas", "Clarify drafts")):
        v = buckets.get(b)
        if v and v["n"]:
            L.append(f"- {label}: {v['n']} settled, USD {fmt(v['usd'])} total, USD {fmt(v['usd'] / v['n'])} each"
                     + (f" against the estimate USD {EST['mirror_reply']}" if b == "reply" else "") + ".")
        else:
            L.append(f"- {label}: {'none this month' if db else 'UNKNOWN'}.")
    m_eur = eur("cp-mirror"); c_eur = eur("cp-canvas-prod")
    L.append(f"- Billed on the keys: Mirror EUR {fmt(m_eur)}, Clarify EUR {fmt(c_eur)}. The ledger records list-price "
             "cost per call; a large gap between ledger and bill is worth a look.")
    L.append("")

    # Calls
    L += ["## Calls (LiveKit)", ""]
    if lk_minutes is None:
        L.append("- UNKNOWN: no LiveKit reading was given.")
        gaps.append("LiveKit participant minutes were not read (calls are unknown, not zero).")
        calls_usd = None
    else:
        calls_usd = lk_minutes * EST["calls_per_participant_min"]
        L.append(f"- {lk_minutes:g} participant-minutes ({lk_source or 'source not stated'}). Cost today USD 0 (free Build plan). "
                 f"At the Ship-plan rate: {lk_minutes:g} x USD {EST['calls_per_participant_min']} = USD {fmt(calls_usd)}.")
        gaps.append("Call minutes are an account total; LiveKit gives no per-user split, so calls are spread evenly.")
    L.append("")

    # Totals and per user
    L += ["## Total and per active user (USD)", ""]
    ledger_usd = sum(v["usd"] for v in buckets.values()) if db else None
    trans_usd = to_usd((cv_eur or 0.0) + (batch_eur or 0.0)) if bill else None
    parts = {"transcription (billed)": trans_usd, "Mirror and Clarify (ledger)": ledger_usd,
             "calls (Ship-plan rate)": calls_usd}
    known = [v for v in parts.values() if v is not None]
    total = sum(known) if len(known) == len(parts) else None
    for k, v in parts.items():
        L.append(f"- {k}: USD {fmt(v)}")
    L.append(f"- **Total:** {' + '.join(fmt(v) for v in parts.values())} = USD {fmt(total)}"
             + ("" if total is not None else " (a part is UNKNOWN)"))
    floor = None
    if total is None and known:
        floor = sum(known)
        L.append(f"- **At least:** USD {fmt(floor)} from the parts that were read; the UNKNOWN parts would add to it.")
    basis = total if total is not None else floor
    per_user = (basis / active) if (basis is not None and active) else None
    at_least = "" if total is not None else "at least "
    L.append(f"- **Per active user:** {at_least}USD {fmt(basis)} / {active if active is not None else 'UNKNOWN'} = {at_least}USD {fmt(per_user)}")
    for label, price in (("monthly price", PRICE_MONTHLY), ("yearly price per month", PRICE_YEARLY_PER_MONTH)):
        share = (per_user / price) if per_user is not None else None
        flag = " **ABOVE the 30% target**" if share is not None and share > MARGIN_TARGET else ""
        L.append(f"- Share of the {label} (USD {price}): {at_least}{fmt(share * 100 if share is not None else None, 1)}%{flag}")
    L.append("")

    # Heaviest users
    L += ["## Heaviest users (attributable cost, USD)", "",
          "Ledger cost plus chat voice minutes at the measured rate. Live transcription and calls cannot be attributed and are left out. Ids are truncated.", ""]
    rate_usd = to_usd(unit_eur)
    heavy = {}
    for o in set(per_owner) | set(voice_by):
        v = per_owner.get(o, 0.0) + (voice_by.get(o, 0.0) * rate_usd if rate_usd is not None else 0.0)
        heavy[o] = v
    top = sorted(heavy.items(), key=lambda kv: -kv[1])[:3]
    if not top:
        L.append("- none")
    for o, v in top:
        share = v / PRICE_YEARLY_PER_MONTH
        L.append(f"- {o[:8]}: USD {fmt(v)} ({share * 100:.1f}% of the yearly price per month"
                 + (", ABOVE 30%" if share > MARGIN_TARGET else "") + ")")
    L.append("")

    L += ["## Not measured", ""] + [f"- {g}" for g in gaps] + [""]
    L += ["## Counts behind the averages", "",
          f"- Active users: {active}; settled ledger rows: {sum(v['n'] for v in buckets.values()) if db else 'UNKNOWN'}; "
          f"chat voice messages: {sum(r['n'] for r in db['voice']) if db else 'UNKNOWN'}.",
          "- At today's handful of users one month decides nothing (P1823 Risks).", ""]
    return "\n".join(L)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--month")
    ap.add_argument("--eur-usd", type=float)
    ap.add_argument("--livekit-minutes", type=float)
    ap.add_argument("--livekit-source")
    ap.add_argument("--out")
    ap.add_argument("--fixture")
    a = ap.parse_args(argv)
    month = a.month or prev_month(dt.datetime.now(dt.timezone.utc).date())
    try:
        start, end = month_bounds(month)
    except Exception:
        print(f"bad --month {month!r}; want YYYY-MM", file=sys.stderr)
        return 2
    errors: list[str] = []
    db = bill = None
    if a.fixture:
        fx = json.loads(Path(a.fixture).read_text())
        db, bill = fx.get("db"), fx.get("billing")
        errors += fx.get("errors", [])
    else:
        try:
            db = read_db(start, end)
        except Exception as e:  # named in the report, never zero
            errors.append(f"Database not read: {e}")
        try:
            bill = read_billing(month)
        except Exception as e:
            errors.append(f"Google billing not read: {e}")
    text = build(month, db, bill, a.eur_usd, a.livekit_minutes, a.livekit_source, errors)
    out = Path(a.out) if a.out else ROOT / f".private/docs/usage/cost-report-{month}.md"
    try:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text)
    except OSError as e:
        print(f"could not write {out}: {e}", file=sys.stderr)
        return 2
    print(f"REPORT {out}")
    print(f"UNKNOWN_SOURCES {sum(1 for l in text.splitlines() if 'not read' in l)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
