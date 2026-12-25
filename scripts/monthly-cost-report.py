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
    chat_messages.audio_duration_ms (chat voice minutes per author), active users, and per paying
    host (P1894) plan_usage's meeting and microphone seconds with user_plans' billing period.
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
import math
import os
import re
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
PRICE_MONTHLY = 119.0  # P1894
PRICE_YEARLY_PER_MONTH = 83.0
PEOPLE_PER_CALL = 14  # _chat_call_limits(): the most a call holds (P1892)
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
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise ValueError(month)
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
        raise RuntimeError(f"read-only SQL failed (exit {r.returncode}): {(r.stdout.strip() or r.stderr.strip())[:200]}")
    rows = json.loads(r.stdout)
    if not isinstance(rows, list):
        raise RuntimeError(f"read-only SQL returned no rows array: {r.stdout.strip()[:200]}")
    return rows


def read_db(start: str, end: str) -> dict:
    def w(alias: str = "") -> str:
        c = f"{alias}.created_at" if alias else "created_at"
        return f"{c} >= '{start} 00:00:00+00' AND {c} < '{end} 00:00:00+00'"
    spend = ro_sql(
        "SELECT s.owner_id::text AS owner, s.bucket, count(*)::int AS n, "
        "sum(s.actual_usd)::float AS usd FROM public.mirror_ai_spend s "
        f"LEFT JOIN public.profiles p ON p.id = s.owner_id WHERE s.state = 'settled' AND s.actual_usd IS NOT NULL "
        f"AND {w('s')} AND {NOT_USER_SQL} GROUP BY 1, 2"
    )
    voice = ro_sql(
        "SELECT m.author_id::text AS owner, count(*)::int AS n, "
        "(sum(m.audio_duration_ms) / 60000.0)::float AS minutes FROM public.chat_messages m "
        "LEFT JOIN public.profiles p ON p.id = m.author_id "
        f"WHERE m.audio_duration_ms IS NOT NULL AND {w('m')} AND {NOT_USER_SQL} GROUP BY 1"
    )
    active = ro_sql(
        "SELECT (count(DISTINCT u) + max(CASE WHEN u IS NULL THEN 1 ELSE 0 END))::int AS n FROM ("
        f"SELECT author_id AS u FROM public.chat_messages WHERE {w()} "
        f"UNION SELECT owner_id FROM public.mirror_ai_spend WHERE {w()}"
        f") a LEFT JOIN public.profiles p ON p.id = a.u WHERE {NOT_USER_SQL}"
    )
    # Paying: _plan_is_premium()'s rule without its exempt accounts, and a period that reached into the month.
    hosts = ro_sql(
        "SELECT up.user_id::text AS owner, up.billing_interval AS period, (up.status = 'trialing') AS guided, "
        "COALESCE(u.meeting_seconds, 0)::int AS meeting_s, COALESCE(u.transcription_seconds, 0)::int AS mic_s "
        "FROM public.user_plans up JOIN public.profiles p ON p.id = up.user_id "
        f"LEFT JOIN public.plan_usage u ON u.user_id = up.user_id AND u.month = '{start}' "
        f"WHERE up.status IN ('active', 'trialing', 'past_due') AND up.flag IS NULL "
        f"AND (up.current_period_end IS NULL OR up.current_period_end >= '{start} 00:00:00+00') AND {NOT_USER_SQL}"
    )
    return {"spend": spend, "voice": voice, "active_users": (active[0]["n"] if active else 0) or 0, "hosts": hosts}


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
    if not ids:
        raise RuntimeError("no product key found in the ai-keys registry")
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
    notes: list[str] = []
    by_id: dict[str, list] = {}
    for row in rows:
        by_id.setdefault(row["id"], []).append(row)
    out = {}
    for name, pid in ids.items():
        got = by_id.get(pid)
        if not got:  # no row is not zero: the export may not have landed
            notes.append(f"No billing row for {name} in this invoice month (export not landed, or truly unused): shown as UNKNOWN.")
            continue
        if any(g["currency"] != "EUR" for g in got):
            notes.append(f"{name} is billed in {', '.join(sorted({g['currency'] for g in got}))}, not EUR: shown as UNKNOWN.")
            continue
        out[name] = {"cost": sum(float(g["cost"]) for g in got), "currency": "EUR"}
    # Is the month's export complete? Late usage keeps arriving for a few days after month end.
    r2 = subprocess.run(
        ["bq", "query", "--use_legacy_sql=false", "--format=json",
         f"SELECT FORMAT_TIMESTAMP('%Y-%m-%d', MAX(export_time)) AS last FROM `{dataset}` "
         f"WHERE invoice.month = '{month.replace('-', '')}'"],
        capture_output=True, text=True, timeout=180,
    )
    last = None
    if r2.returncode != 0:
        notes.append("Could not check whether this month's billing export is complete; bills shown are as exported so far.")
        return {"keys": out, "missing": missing, "notes": notes}
    if r2.returncode == 0:
        try:
            last = (json.loads(r2.stdout or "[]") or [{}])[0].get("last")
        except ValueError:
            last = None
    _, end = month_bounds(month)
    settle = (dt.date.fromisoformat(end) + dt.timedelta(days=5)).isoformat()
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    if not last:
        notes.append("The billing export holds no rows at all for this invoice month: every bill is UNKNOWN.")
    elif today < settle:
        notes.append(f"Run on {today}: late usage can still reach this month's bill until about {settle} (export last updated {last}). Re-run after that date.")
    return {"keys": out, "missing": missing, "notes": notes}


# ---------------------------------------------------------------- arithmetic

def fmt(x, digits=4):
    return "UNKNOWN" if x is None else f"{x:.{digits}f}"


def host_costs(hosts: list[dict], mirror: dict[str, float]) -> list[str]:
    """P1894: what each paying host's month cost against what they pay. Names every host above their price.
    A host in Guided start's three months (a Stripe trial, which nothing else makes) is listed apart."""
    L = ["## Paying hosts (P1894, USD)", "",
         f"Meeting time x {PEOPLE_PER_CALL} people x USD {EST['calls_per_participant_min']} a minute (the most it can be: who was in a call is not kept), "
         f"plus microphone time x USD {EST['transcription_per_min']} a minute, plus Mirror and Clarify.", ""]
    rows = []
    for h in hosts:
        calls = h["meeting_s"] / 60 * PEOPLE_PER_CALL * EST["calls_per_participant_min"]
        heard = h["mic_s"] / 60 * EST["transcription_per_min"]
        ai = mirror.get(h["owner"], 0.0)
        cost = calls + heard + ai
        text = (f"{h['owner'][:8]}: USD {fmt(cost, 2)} (calls {fmt(calls, 2)}, transcription {fmt(heard, 2)}, "
                f"Mirror {fmt(ai, 2)}; {h['meeting_s'] / 3600:.1f} h)")
        # An unknown period is held to the lower price, and says so.
        price = PRICE_MONTHLY if h["period"] == "month" else PRICE_YEARLY_PER_MONTH
        plan = {"month": "monthly", "year": "yearly"}.get(h["period"], "period unknown, held to yearly")
        rows.append((cost, h["owner"], text, price, plan, h["guided"]))
    rows.sort(key=lambda r: (-r[0], r[1]))
    own = [r for r in rows if not r[5]]
    above = [r for r in own if r[0] > r[3]]
    L += [f"- **ABOVE THEIR PRICE** {text}, pays USD {price:g} a month ({plan})" for _, _, text, price, plan, _ in above]
    if not above:
        L.append("- none above their price")
    L.append(f"- {len(own)} paying host{'' if len(own) == 1 else 's'} checked, {len(above)} above.")
    L += ["", "Guided start hosts (Premium included in what they paid, so no comparison):", ""]
    L += [f"- {r[2]}" for r in rows if r[5]] or ["- none"]
    return L + [""]


def build(month: str, db: dict | None, bill: dict | None, eur_usd: float | None,
          lk_minutes: float | None, lk_source: str | None, errors: list[str]) -> tuple[str, list[str]]:
    L: list[str] = []
    gaps = list(errors)
    to_usd = (lambda eur: None if eur is None or eur_usd is None else eur * eur_usd)
    if eur_usd is None:
        gaps.append("No EUR to USD rate given: billed (EUR) figures are not converted, and the comparisons that need USD print UNKNOWN.")

    active = db["active_users"] if db else None
    L += [f"# Monthly cost report, {month} (P1823)", "",
          f"Generated {dt.datetime.now(dt.timezone.utc):%Y-%m-%d %H:%M} UTC by scripts/monthly-cost-report.py. Private: account usage and spend.", "",
          f"**Active users:** {active if active is not None else 'UNKNOWN'} (people who sent a chat message or used Mirror or Clarify this month; @claritypledge.com test and agent accounts excluded). "
          "Figures are all users, not split free and paying, except under Paying hosts.", ""]

    # Mirror ledger (USD, exact per owner)
    buckets: dict[str, dict] = {}
    per_owner: dict[str, float] = {}
    if db:
        for r in db["spend"]:
            b = buckets.setdefault(r["bucket"], {"n": 0, "usd": 0.0})
            b["n"] += r["n"]; b["usd"] += r["usd"] or 0.0
            o = r["owner"] or "erased accounts"
            per_owner[o] = per_owner.get(o, 0.0) + (r["usd"] or 0.0)

    # Chat voice minutes
    voice_min = sum(r["minutes"] or 0.0 for r in db["voice"]) if db else None
    voice_by: dict[str, float] = {}
    for r in (db["voice"] if db else []):
        o = r["owner"] or "erased accounts"
        voice_by[o] = voice_by.get(o, 0.0) + (r["minutes"] or 0.0)

    keys = bill["keys"] if bill else {}
    if bill and bill["missing"]:
        gaps.append(f"Registry has no project for: {', '.join(bill['missing'])}.")
    if bill:
        gaps += bill.get("notes", [])
    eur = lambda k: keys[k]["cost"] if k in keys else None

    # Transcription
    L += ["## Transcription", ""]
    cv_eur, batch_eur = eur("cp-chat-voice-prod"), eur("cp-batch")
    unit_eur = (cv_eur / voice_min) if (cv_eur is not None and voice_min) else None
    L.append(f"- Chat voice: {fmt(voice_min, 2)} min recorded; billed EUR {fmt(cv_eur)}. "
             f"Measured per minute: EUR {fmt(cv_eur)} / {fmt(voice_min, 2)} min = EUR {fmt(unit_eur)} "
             f"= USD {fmt(to_usd(unit_eur))} against the estimate USD {EST['transcription_per_min']}.")
    L.append(f"- Live transcription: billed EUR {fmt(batch_eur)} (key also used by agent tooling, so this overstates). "
             "Its microphone minutes are counted per host (Paying hosts), not compared with this shared bill.")
    if voice_min == 0:
        gaps.append("No chat voice minutes this month: no measured transcription rate.")
    gaps.append("Live transcription's bill also pays for agent tooling, so its user share is UNKNOWN; Paying hosts uses stored microphone time at the estimated rate instead.")
    gaps.append("Paying hosts leaves out video data and chat voice. A plan that was cancelled or refunded since the month is left out, and a changed one is judged by today's price.")
    gaps.append("Chat voice minutes count posted messages only; a clip transcribed and then discarded is billed but not counted, so the measured per-minute rate can overstate.")
    gaps.append("Deleted accounts lose their id: all of them together count as one active user and appear as one line, \"erased accounts\".")
    gaps.append("People who only transcribed a clip, without sending a message or using Mirror, are not counted as active (that record is deleted within an hour).")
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
    parts = {"chat voice transcription (billed)": to_usd(cv_eur),
             "live transcription (user share)": None,
             "Mirror and Clarify (ledger)": ledger_usd,
             "calls (Ship-plan rate)": calls_usd}
    known = [v for v in parts.values() if v is not None]
    total = None  # live transcription's user share is never known: only bounds exist
    for k, v in parts.items():
        L.append(f"- {k}: USD {fmt(v)}")
    floor = None
    if total is None and known:
        floor = sum(known)
        L.append(f"- **At least:** USD {fmt(floor)} from the parts that were read; the UNKNOWN parts would add to it.")
        b_usd = to_usd(batch_eur)
        if b_usd is not None and len(known) == len(parts) - 1:
            hi = floor + b_usd
            hi_pu = hi / active if active else None
            hi_flag = ""
            if hi_pu is not None and hi_pu / PRICE_YEARLY_PER_MONTH > MARGIN_TARGET:
                hi_flag = f" At most {hi_pu / PRICE_YEARLY_PER_MONTH * 100:.1f}% of the yearly price per month: **could be ABOVE the 30% target**."
            L.append(f"- **At most:** USD {fmt(floor)} + USD {fmt(b_usd)} (the whole live transcription bill, agent tooling included) = USD {fmt(hi)}"
                     + (f", USD {fmt(hi_pu)} per active user" if hi_pu is not None else "") + "." + hi_flag)
    basis = total if total is not None else floor
    per_user = (basis / active) if (basis is not None and active) else None
    at_least = "" if total is not None else "at least "
    L.append(f"- **Per active user:** {at_least}USD {fmt(basis)} / {active if active is not None else 'UNKNOWN'} = {at_least}USD {fmt(per_user)}")
    for label, price in (("monthly price", PRICE_MONTHLY), ("yearly price per month", PRICE_YEARLY_PER_MONTH)):
        share = (per_user / price) if per_user is not None else None
        flag = " **ABOVE the 30% target**" if share is not None and share > MARGIN_TARGET else ""
        L.append(f"- Share of the {label} (USD {price}): {at_least}{fmt(share * 100 if share is not None else None, 1)}%{flag}"
                 + (" (a floor: the true share can only be higher)" if at_least else ""))
    L.append("")

    if db is None or "hosts" not in db:
        L += ["## Paying hosts (P1894, USD)", "", "- UNKNOWN (database not read)", ""]
    else:
        L += host_costs(db["hosts"], per_owner)

    # Heaviest users
    L += ["## Heaviest users (attributable cost, USD)", "",
          "Ledger cost plus chat voice minutes at the measured rate. Live transcription and calls are left out here; Paying hosts has them. Ids are truncated.", ""]
    rate_usd = to_usd(unit_eur)
    heavy = {}
    voice_unpriced = set()
    for o in set(per_owner) | set(voice_by):
        v = per_owner.get(o, 0.0)
        if voice_by.get(o):
            if rate_usd is None:
                voice_unpriced.add(o)
            else:
                v += voice_by[o] * rate_usd
        heavy[o] = v
    ranked = sorted(heavy.items(), key=lambda kv: (-kv[1], kv[0]))
    # Top 3, plus anyone else already above the target: a breach is never cut off by the cap.
    top = [kv for i, kv in enumerate(ranked) if i < 3 or kv[1] / PRICE_YEARLY_PER_MONTH > MARGIN_TARGET]
    top += [(o, heavy[o]) for o in sorted(voice_unpriced) if o not in dict(top)]
    if not db:
        L.append("- UNKNOWN (database not read)")
    elif not top:
        L.append("- none")
    for o, v in top:
        share = v / PRICE_YEARLY_PER_MONTH
        extra = f" plus {voice_by[o]:.2f} voice min at an UNKNOWN rate" if o in voice_unpriced else ""
        label = o if o == "erased accounts" else o[:8]
        if extra:
            L.append(f"- {label}: UNKNOWN (ledger USD {fmt(v)}{extra})"
                     + (" — the ledger alone is ABOVE 30% of the yearly price per month" if share > MARGIN_TARGET else ""))
            continue
        L.append(f"- {label}: USD {fmt(v)} ({share * 100:.1f}% of the yearly price per month"
                 + (", ABOVE 30%" if share > MARGIN_TARGET else "") + ")")
    L.append("")

    L += ["## Not measured", ""] + [f"- {g}" for g in gaps] + [""]
    L += ["## Counts behind the averages", "",
          f"- Active users: {active if active is not None else 'UNKNOWN'}; settled ledger rows: {sum(v['n'] for v in buckets.values()) if db else 'UNKNOWN'}; "
          f"chat voice messages: {sum(r['n'] for r in db['voice']) if db else 'UNKNOWN'}.",
          "- At today's handful of users one month decides nothing (P1823 Risks).", ""]
    return "\n".join(L), gaps


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--month")
    ap.add_argument("--eur-usd", type=float)
    ap.add_argument("--livekit-minutes", type=float)
    ap.add_argument("--livekit-source")
    ap.add_argument("--out")
    ap.add_argument("--fixture")
    a = ap.parse_args(argv)
    for name, v in (("--eur-usd", a.eur_usd), ("--livekit-minutes", a.livekit_minutes)):
        if v is not None and (not math.isfinite(v) or v < 0 or (name == "--eur-usd" and v == 0)):
            print(f"{name} must be positive", file=sys.stderr)
            return 2
    month = a.month or prev_month(dt.datetime.now(dt.timezone.utc).date())
    try:
        start, end = month_bounds(month)
    except Exception:
        print(f"bad --month {month!r}; want YYYY-MM", file=sys.stderr)
        return 2
    out = (Path(a.out) if a.out else ROOT / f".private/docs/usage/cost-report-{month}.md").resolve()
    # Live figures are private: inside the repo they may only land under .private/ (gitignored).
    if not a.fixture and out.is_relative_to(ROOT) and not out.is_relative_to(ROOT / ".private"):
        print(f"refusing to write live figures to a public repo path: {out}", file=sys.stderr)
        return 2
    errors: list[str] = []
    db = bill = None
    if a.fixture:
        try:
            fx = json.loads(Path(a.fixture).read_text())
        except (OSError, ValueError) as e:
            print(f"cannot read fixture {a.fixture}: {e}", file=sys.stderr)
            return 2
        if not isinstance(fx, dict):
            print(f"fixture {a.fixture} is not a JSON object", file=sys.stderr)
            return 2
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
    text, gaps = build(month, db, bill, a.eur_usd, a.livekit_minutes, a.livekit_source, errors)
    try:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text)
        out.chmod(0o600)  # account spend: owner-readable only, wherever it lands
    except OSError as e:
        print(f"could not write {out}: {e}", file=sys.stderr)
        return 2
    print(f"REPORT {out}")
    print(f"GAPS {len(gaps)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
