#!/usr/bin/env python3
"""livekit-usage-parse.py — P1747. Reads the text of the LiveKit Cloud dashboard's
Usage and limits page (what Claude in Chrome get_page_text returns) and reports how close
WebRTC participant minutes and downstream data transfer are to the monthly allowance.

Usage: livekit-usage-parse.py [--warn-pct N] [--units] [--plan free|paid] [--today YYYY-MM-DD] [FILE]
  (reads stdin when FILE is omitted)

Output, redirect-safe by design (no angle brackets or pipes, .claude/rules/shell-safety.md):
  ROW <label> <used> <limit> <pct> <over|under> <ok|low|high>
      one per required metric parsed; over/under and severity are decided on the exact value,
      pct is truncated for display. Severity: ok (< warn-pct), low (>= warn-pct and < 100%,
      or >= 100% on a paid plan), high (>= 100% on a free plan).
  READING <label> <canonical_number>            comma-free numeric reading (minutes or GB) for day-step.sh finding --reading
  UNITS <label> <used_unit> <limit_unit>        when --units is passed
  INFO Peak_Concurrent_Connections <used> <limit>  when shown; informational only, never warns
  PLAN <free|paid>                              detected plan (defaults to free when unsure)
  RESET <YYYY-MM-DD> <page|calendar-month>      allowance reset date (page or 1st of next UTC month)
  USAGE: <ok|problem|not-run> <plain detail>

Exit codes (same contract as supabase-usage-parse.py):
  0 ok       both required metrics present and strictly under --warn-pct (default 80)
  1 problem  at least one required metric at or over --warn-pct (preserves warning even on partial read)
  2 not-run  unreadable/wrong/stale page, invalid CLI/env input, or one required metric missing while no read metric is >= --warn-pct
"""
import argparse
import calendar
import datetime
import math
import os
import re
import sys

REQUIRED = (
    ("WebRTC_Participant_Minutes", "WebRTC participant minutes", "time"),
    ("Downstream_Data_Transfer", "Downstream data transfer", "size"),
)

# Require a Usage/Quotas page heading or LiveKit's own metered-row heading so sign-in or unrelated pages fail closed.
SENTINEL_RE = re.compile(
    r"usage\s+(?:and|&)\s+limits|quotas\s+(?:and|&)\s+limits|metered\s+resources|"
    r"webrtc\s+participant\s+minutes",
    re.I,
)

# Metric label matchers (order matters: specific before general).
# Capture optional parenthesized unit (e.g. "(min)", "(hr)", "(GB)") across all branches; fail closed on unknown unit.
MINUTES_LABEL_RE = re.compile(
    r"^(?:webrtc\s+participant\s+minutes|participant\s+minutes|webrtc\s+minutes)"
    r"(?:\s*\(([A-Za-z]+)\))?(?=$|[\s:\t])",
    re.I,
)
# Downstream is mandatory: bare "Data transfer" without "downstream" could be upstream or total and must not satisfy this row.
DATA_LABEL_RE = re.compile(
    r"^(?:(?:webrtc\s+)?downstream\s+data\s+transfer|total\s+downstream|downstream\s+bandwidth|"
    r"data\s+transfer\s*\(downstream\))"
    r"(?:\s*(?:\(([A-Za-z]+)\)|([A-Za-z]+)))?(?=$|[\s:\t])",
    re.I,
)
PEAK_LABEL_RE = re.compile(
    r"^(?:peak\s+concurrent\s+(?:connections|participants)|"
    r"concurrent\s+(?:connections|participants)|"
    r"peak\s+participants|participant\s+concurrency|"
    r"webrtc\s+participants)(?=$|[\s:\t])",
    re.I,
)

RATIO_RE = re.compile(
    r"(?<![\d.-])([\d,]*\.?\d+)\s*([A-Za-z]+)?\s*(?:/|\bof\b)\s*([\d,]*\.?\d+)"
    r"(?:\s*([A-Za-z]+))?(?:\s*\(\d+(?:\.\d+)?%\))?",
    re.I,
)
STANDALONE_RATIO_RE = re.compile(
    r"^\s*([\d,]*\.?\d+)\s*([A-Za-z]+)?\s*(?:/|\bof\b)\s*([\d,]*\.?\d+)"
    r"(?:\s*([A-Za-z]+))?(?:\s*\(\d+(?:\.\d+)?%\))?\s*$",
    re.I,
)

SIZE_UNITS = {
    "b": (1.0, "B"),
    "kb": (1e3, "KB"),
    "mb": (1e6, "MB"),
    "gb": (1e9, "GB"),
    "tb": (1e12, "TB"),
    "kib": (1024.0, "KiB"),
    "mib": (1024.0 ** 2, "MiB"),
    "gib": (1024.0 ** 3, "GiB"),
    "tib": (1024.0 ** 4, "TiB"),
}
TIME_UNITS = {
    "s": (1.0 / 60.0, "s"),
    "sec": (1.0 / 60.0, "s"),
    "secs": (1.0 / 60.0, "s"),
    "second": (1.0 / 60.0, "s"),
    "seconds": (1.0 / 60.0, "s"),
    "min": (1.0, "min"),
    "mins": (1.0, "min"),
    "minute": (1.0, "min"),
    "minutes": (1.0, "min"),
    "hr": (60.0, "hr"),
    "hrs": (60.0, "hr"),
    "hour": (60.0, "hr"),
    "hours": (60.0, "hr"),
}
COUNT_UNITS = {
    "participant": (1.0, "-"),
    "participants": (1.0, "-"),
    "connection": (1.0, "-"),
    "connections": (1.0, "-"),
}

UPSELL_LINE_RE = re.compile(r"\b(?:upgrade|switch\s+to|compare\s+plans?|view\s+pricing|contact\s+sales)\b", re.I)
EXPLICIT_PAID_PLAN_RE = re.compile(r"\b(?:current\s+)?plan\s*[:\-]\s*(?:ship|scale|enterprise)\b", re.I)
EXPLICIT_FREE_PLAN_RE = re.compile(r"\b(?:current\s+)?plan\s*[:\-]\s*(?:build|free)\b", re.I)
PAID_PLAN_RE = re.compile(r"(?:\b(?:ship|scale|enterprise)\s+plan\b|\boverage\s+charges\s+apply\b)", re.I)
FREE_PLAN_RE = re.compile(r"(?:\b(?:build|free)\s+plan\b|\bhard\s+cap\b)", re.I)

MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
RESET_PREFIX = r"\b(?:resets(?:\s+on)?\s*:?|reset\s*:)\s*"
RESET_ISO_RE = re.compile(RESET_PREFIX + r"(\d{4}-\d{2}-\d{2})\b", re.I)
RESET_MDY_RE = re.compile(RESET_PREFIX + r"([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{4}))?\b", re.I)
RESET_DMY_RE = re.compile(RESET_PREFIX + r"(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\b", re.I)


def clean(s, n=120):
    return re.sub(r"[<>|]", " ", s).strip()[:n]


def parse_num(s):
    return float(s.replace(",", ""))


def unit_info(unit_str, family):
    if not unit_str:
        return (1.0, "-")
    key = unit_str.lower()
    if family == "size":
        return SIZE_UNITS.get(key)
    if family == "time":
        return TIME_UNITS.get(key)
    if family == "count":
        return COUNT_UNITS.get(key)
    return None


def parse_ratio(text, family, explicit_heading_unit=None, default_unit=None, standalone=False):
    m = (STANDALONE_RATIO_RE if standalone else RATIO_RE).search(text)
    if not m:
        return None
    u_raw, u_unit_raw, l_raw, l_unit_raw = m.group(1), m.group(2), m.group(3), m.group(4)
    # Denominator takes its own explicit unit, then explicit heading unit (e.g. "(GB)"/"(hr)"), then default_unit.
    # Numerator takes its own explicit unit, then explicit heading unit (so "minutes(hr): 75 / 5,000 minutes"
    # keeps 75 in hr!), else inherits denominator's unit.
    eff_l = l_unit_raw or explicit_heading_unit or default_unit
    eff_u = u_unit_raw or explicit_heading_unit or eff_l
    # Size metrics MUST carry a recognized size unit on both sides (or heading) so bare numbers fail closed.
    if family == "size" and (not eff_u or not eff_l):
        return None
    u_info = unit_info(eff_u, family)
    l_info = unit_info(eff_l, family)
    if u_info is None or l_info is None:
        return None
    used_val = parse_num(u_raw)
    limit_val = parse_num(l_raw)
    if used_val < 0 or limit_val <= 0:
        return None
    used_scaled = used_val * u_info[0]
    limit_scaled = limit_val * l_info[0]
    exact = used_scaled / limit_scaled * 100.0
    # Canonical comma-free numeric reading: minutes for time, GB (decimal) for size.
    canonical = used_scaled if family == "time" else (used_scaled / 1e9 if family == "size" else used_scaled)
    return {
        "used_raw": u_raw,
        "limit_raw": l_raw,
        "used_scaled": used_scaled,
        "limit_scaled": limit_scaled,
        "canonical": canonical,
        "used_unit": u_info[1],
        "limit_unit": l_info[1],
        "pct": int(exact),
        "exact": exact,
    }


def classify_label(line):
    mm = MINUTES_LABEL_RE.match(line)
    if mm:
        hu = mm.group(1)
        if hu and hu.lower() not in TIME_UNITS:
            return None  # unknown parenthesized unit on heading: fail closed
        return ("WebRTC_Participant_Minutes", "time", MINUTES_LABEL_RE, hu, "min")
    dm = DATA_LABEL_RE.match(line)
    if dm:
        hu_paren, hu_bare = dm.group(1), dm.group(2)
        if hu_paren and hu_paren.lower() not in SIZE_UNITS:
            return None
        hu = hu_paren or (hu_bare if hu_bare and hu_bare.lower() in SIZE_UNITS else None)
        return ("Downstream_Data_Transfer", "size", DATA_LABEL_RE, hu, None)
    if PEAK_LABEL_RE.match(line):
        return ("Peak_Concurrent_Connections", "count", PEAK_LABEL_RE, None, None)
    return None


def detect_plan(lines, metrics):
    # Explicit "Current plan: X" / "Plan: X" wins over generic mentions elsewhere on the page.
    exp_paid = False
    exp_free = False
    for l in lines:
        if not l or UPSELL_LINE_RE.search(l):
            continue
        if EXPLICIT_PAID_PLAN_RE.search(l):
            exp_paid = True
        if EXPLICIT_FREE_PLAN_RE.search(l):
            exp_free = True
    if exp_paid and not exp_free:
        return "paid"
    if exp_free and not exp_paid:
        return "free"

    found_paid = False
    found_free = False
    for l in lines:
        if not l or UPSELL_LINE_RE.search(l):
            continue
        if PAID_PLAN_RE.search(l):
            found_paid = True
        if FREE_PLAN_RE.search(l):
            found_free = True
    if found_paid and not found_free:
        return "paid"
    if found_free:
        return "free"
    # Fallback heuristic from allowance size if plan name wasn't rendered on the page.
    mins = metrics.get("WebRTC_Participant_Minutes")
    data = metrics.get("Downstream_Data_Transfer")
    if (mins and mins["limit_scaled"] >= 100_000) or (data and data["limit_scaled"] >= 200e9):
        return "paid"
    return "free"


def next_month_first(today):
    if today.month == 12:
        return datetime.date(today.year + 1, 1, 1)
    return datetime.date(today.year, today.month + 1, 1)


def resolve_day_month(year_s, month_name, day_s, today):
    month = MONTHS.get(month_name.lower())
    if not month:
        return None
    day = int(day_s)
    if year_s:
        year = int(year_s)
        try:
            return datetime.date(year, month, day)
        except ValueError:
            return None
    # Yearless monthly reset (e.g. "Resets Jan 1" in Dec, or stale "Resets Nov 1" in Dec):
    # a current-month allowance reset can only be within ~35 days ahead of today; rolling a past
    # month forward by 11 months must surface as the past date so the stale guard rejects it.
    for yr in (today.year, today.year + 1):
        max_day = calendar.monthrange(yr, month)[1]
        if day > max_day:
            continue
        cand = datetime.date(yr, month, day)
        if today <= cand <= today + datetime.timedelta(days=35):
            return cand
    # Anything outside the +35d monthly window is stale: resolve to the most recent past occurrence
    # (today.year when month/day < today, else today.year - 1) so stale_reset (dt < today) always fires.
    for yr in (today.year, today.year - 1):
        max_day = calendar.monthrange(yr, month)[1]
        if day > max_day:
            continue
        cand = datetime.date(yr, month, day)
        if cand < today:
            return cand
    return None


def detect_reset(text, today):
    """Returns (iso_date, source, stale). An explicit reset date strictly before today is marked stale."""
    m = RESET_ISO_RE.search(text)
    if m:
        try:
            dt = datetime.date.fromisoformat(m.group(1))
            return dt.isoformat(), "page", dt < today
        except ValueError:
            pass
    m = RESET_MDY_RE.search(text)
    if m:
        dt = resolve_day_month(m.group(3), m.group(1), m.group(2), today)
        if dt:
            return dt.isoformat(), "page", dt < today
    m = RESET_DMY_RE.search(text)
    if m:
        dt = resolve_day_month(m.group(3), m.group(2), m.group(1), today)
        if dt:
            return dt.isoformat(), "page", dt < today
    return next_month_first(today).isoformat(), "calendar-month", False


def parse_page(text, today):
    if not SENTINEL_RE.search(text):
        return {}, None, "free", next_month_first(today).isoformat(), "calendar-month", False
    lines = [l.strip() for l in text.splitlines()]
    metrics = {}
    peak = None
    for i, l in enumerate(lines):
        if not l:
            continue
        hit = classify_label(l)
        if not hit:
            continue
        key, family, label_re, explicit_hu, default_u = hit
        if key == "Peak_Concurrent_Connections":
            if peak is not None:
                continue
        elif key in metrics:
            continue
        remainder = label_re.sub("", l, count=1).lstrip(":- \t")
        parsed = parse_ratio(remainder, family, explicit_hu, default_u) if remainder else None
        if parsed is None:
            # Check ONLY the immediately following non-empty line, and require a standalone ratio
            # line (no sibling metric prefix like "Agent session minutes: 10 / 500 minutes").
            for j in range(i + 1, len(lines)):
                cand = lines[j]
                if not cand:
                    continue
                if not classify_label(cand):
                    parsed = parse_ratio(cand, family, explicit_hu, default_u, standalone=True)
                break
        if parsed is None:
            continue
        if key == "Peak_Concurrent_Connections":
            peak = parsed
        else:
            metrics[key] = parsed
    plan = detect_plan(lines, metrics)
    reset_date, reset_source, stale_reset = detect_reset(text, today)
    return metrics, peak, plan, reset_date, reset_source, stale_reset


def fmt_canonical(v):
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    return ("%.4f" % v).rstrip("0").rstrip(".")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--warn-pct", default=None, help="warning threshold percent in (0, 100] (default LIVEKIT_WARN_PCT or 80)")
    ap.add_argument("--units", action="store_true", help="also print a UNITS line per required row")
    ap.add_argument("--plan", default=None, help="override plan detection (free|paid)")
    ap.add_argument("--today", default=None, help="UTC YYYY-MM-DD reference date for reset calculation")
    ap.add_argument("file", nargs="?")
    a = ap.parse_args()

    if a.plan is not None and a.plan not in ("free", "paid"):
        print("USAGE: not-run invalid --plan %s (must be free or paid)" % clean(str(a.plan), 40))
        return 2

    raw_warn = a.warn_pct if a.warn_pct is not None else os.environ.get("LIVEKIT_WARN_PCT", "80")
    try:
        warn_pct = float(raw_warn)
    except (TypeError, ValueError):
        warn_pct = float("nan")
    if not math.isfinite(warn_pct) or warn_pct <= 0 or warn_pct > 100:
        print("USAGE: not-run invalid warn threshold %s (must be a finite number in 0..100)" % clean(str(raw_warn), 40))
        return 2

    try:
        today = datetime.date.fromisoformat(a.today) if a.today else datetime.datetime.now(datetime.timezone.utc).date()
    except ValueError:
        msg = "invalid --today date %s (want YYYY-MM-DD)" % clean(str(a.today), 40)
        sys.stderr.write("livekit-usage-parse: %s\n" % msg)
        print("USAGE: not-run %s" % msg)
        return 2

    try:
        text = open(a.file, encoding="utf-8").read() if a.file else sys.stdin.read()
    except (OSError, UnicodeDecodeError) as e:
        print("USAGE: not-run could not read LiveKit usage input (%s)" % clean(str(e), 80))
        return 2

    metrics, peak, detected_plan, reset_date, reset_source, stale_reset = parse_page(text, today)
    plan = a.plan or detected_plan

    if stale_reset:
        print("USAGE: not-run stale LiveKit capture (reset date %s is before %s)" % (reset_date, today.isoformat()))
        return 2

    rows = []
    for key, display, _fam in REQUIRED:
        m = metrics.get(key)
        if not m:
            continue
        over = m["exact"] >= warn_pct
        if not over:
            sev = "ok"
        elif m["exact"] >= 100.0 and plan == "free":
            sev = "high"
        else:
            sev = "low"
        rows.append((key, display, m, over, sev))
        print("ROW %s %s %s %d %s %s" % (
            key, m["used_raw"], m["limit_raw"], m["pct"],
            "over" if over else "under", sev,
        ))
        print("READING %s %s" % (key, fmt_canonical(m["canonical"])))
        if a.units:
            print("UNITS %s %s %s" % (key, m["used_unit"], m["limit_unit"]))

    if peak is not None:
        print("INFO Peak_Concurrent_Connections %s %s" % (peak["used_raw"], peak["limit_raw"]))

    missing = [display for key, display, _fam in REQUIRED if key not in metrics]
    if rows:
        print("PLAN %s" % plan)
        print("RESET %s %s" % (reset_date, reset_source))

    if not rows:
        print("USAGE: not-run the LiveKit Usage and limits page did not load — sign in at cloud.livekit.io in Chrome")
        return 2

    bad = sorted((r for r in rows if r[3]), key=lambda r: -r[2]["exact"])

    if missing and not bad:
        print("USAGE: not-run partial LiveKit read (missing %s) — verify cloud.livekit.io/projects/p_/settings/quotas"
              % clean(", ".join(missing)))
        return 2

    if bad:
        parts = ["%s %d%%" % (r[1], r[2]["pct"]) for r in bad]
        over_100 = any(r[2]["exact"] >= 100.0 for r in bad)
        if plan == "paid":
            tail = "over included allowance (billed overage, no cut-off)" if over_100 else "of paid plan allowance"
        else:
            tail = "of free plan hard cap (new connections fail)" if over_100 else "of free plan hard cap"
        miss_note = "; missing %s" % clean(", ".join(missing)) if missing else ""
        print("USAGE: problem %s %s%s" % (", ".join(parts), tail, miss_note))
        return 1

    top = max(rows, key=lambda r: r[2]["exact"])
    print("USAGE: ok both LiveKit metrics under %g%% of %s plan (highest %s %d%%; resets %s)"
          % (warn_pct, plan, top[1], top[2]["pct"], reset_date))
    return 0


if __name__ == "__main__":
    sys.exit(main())
