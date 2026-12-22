#!/usr/bin/env python3
"""livekit-usage-parse.py — P1747. Reads the text of the LiveKit Cloud dashboard's
Billing page (https://cloud.livekit.io/projects/p_/billing, what Claude in Chrome get_page_text
returns) — or a ratio-formatted Usage page — and reports how close WebRTC participant minutes
and downstream data transfer are to the monthly allowance.

Usage: livekit-usage-parse.py [--warn-pct N] [--units] [--plan free|paid] [--today YYYY-MM-DD] [FILE]
  (reads stdin when FILE is omitted)
       livekit-usage-parse.py --dir DIR --expect N [the same options]

--dir: one saved Billing page per free project, named <project id from the URL>.txt; N is how many
free projects the account lists. Free projects share one monthly allowance, so their usage is added
up and judged against it. When any page is missing, unreadable, stale, paid or repeated the total may
be too low: the answer is then problem if the part that was read is already over the limit, else not-run.

Supported LiveKit Billing page rows (verified against live Billing page 2026-12-01):
  Build: 5000 incl. WebRTC participant minutes                  <N> min
  Build: 50GB incl. Downstream data transfer                    <M> GB
  Build: Additional WebRTC participant minutes ($... per min)   <K> min   (added to used)
  Build: Additional Downstream data transfer ($... per GB)      <K> GB    (added to used)
  (Values may appear on the same line, on the following non-empty line, or split there into a bare
  number and then its unit on the next one, as browser page text can return them. An "Additional"
  row that cannot be read makes the total unknown: problem if already over, else not-run.
  Parsing stops at the "Statements" section so past invoices never mix into the current month.)
  When the total is unknown and nothing read is over the warning line, only the USAGE line is printed.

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

# Require a LiveKit Billing / Usage heading or metered-row heading so sign-in or unrelated pages fail closed.
SENTINEL_RE = re.compile(
    r"manage\s+your\s+project\s+subscription\s+and\s+view\s+monthly\s+usage|"
    r"incl\.?\s+webrtc\s+participant\s+minutes|"
    r"usage\s+(?:and|&)\s+limits|quotas\s+(?:and|&)\s+limits|metered\s+resources|"
    r"webrtc\s+participant\s+minutes",
    re.I,
)

# Real LiveKit Cloud Billing table rows (verified 2026-12-01):
#   "Build: 5000 incl. WebRTC participant minutes    4 min"
#   "Build: 50GB incl. Downstream data transfer      1 GB"
#   "Build: Additional Downstream data transfer ($0.00 per GB)    0 GB"
BILLING_INCL_MINUTES_RE = re.compile(
    r"^(?:(Build|Ship|Scale|Enterprise)\s*:\s*)?"
    r"([\d,]*\.?\d+)\s*(min|mins|minute|minutes|hr|hrs|hour|hours)?\s+"
    r"incl\.?\s+webrtc\s+participant\s+minutes(?=$|[\s:\t])",
    re.I,
)
BILLING_INCL_DATA_RE = re.compile(
    r"^(?:(Build|Ship|Scale|Enterprise)\s*:\s*)?"
    r"([\d,]*\.?\d+)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)\s+"
    r"incl\.?\s+downstream\s+data\s+transfer(?=$|[\s:\t])",
    re.I,
)
BILLING_ADD_MINUTES_RE = re.compile(
    r"^(?:(Build|Ship|Scale|Enterprise)\s*:\s*)?"
    r"additional\s+webrtc\s+participant\s+minutes(?:\s*\([^)]*\))?(?=$|[\s:\t])",
    re.I,
)
BILLING_ADD_DATA_RE = re.compile(
    r"^(?:(Build|Ship|Scale|Enterprise)\s*:\s*)?"
    r"additional\s+downstream\s+data\s+transfer(?:\s*\([^)]*\))?(?=$|[\s:\t])",
    re.I,
)
SINGLE_AMOUNT_RE = re.compile(r"^\s*([\d,]*\.?\d+)\s*([A-Za-z]+)?\s*$")
BARE_NUMBER_RE = re.compile(r"^[\d,]*\.?\d+$")
BARE_WORD_RE = re.compile(r"^[A-Za-z]+$")
STATEMENTS_HEADING_RE = re.compile(r"^statements\s*$", re.I)
CURRENT_PLAN_HEADING_RE = re.compile(r"^current\s+plan\s*$", re.I)
PLAN_NAME_ONLY_RE = re.compile(r"^(Build|Free|Ship|Scale|Enterprise)$", re.I)
BILLING_MONTH_HEADING_RE = re.compile(r"^([A-Za-z]{3,9})\s+(\d{4})\s+usage\s*$", re.I)

# Ratio-style metric label matchers (order matters: specific before general).
# Capture optional parenthesized unit (e.g. "(min)", "(hr)", "(GB)") across all branches; fail closed on unknown unit.
MINUTES_LABEL_RE = re.compile(
    r"^(?:webrtc\s+participant\s+minutes|participant\s+minutes|webrtc\s+minutes)"
    r"(?:\s*\(([A-Za-z]+)\)(?=$|[\s:\-\t])|(?=$|[\s:\t]))",
    re.I,
)
# Downstream is mandatory: bare "Data transfer" without "downstream" could be upstream or total and must not satisfy this row.
DATA_LABEL_RE = re.compile(
    r"^(?:(?:webrtc\s+)?downstream\s+data\s+transfer|total\s+downstream|downstream\s+bandwidth|"
    r"data\s+transfer\s*\(downstream\))"
    r"(?:\s*\(([A-Za-z]+)\)(?=$|[\s:\-\t])|\s+([A-Za-z]+)(?=$|[\s:\t])|(?=$|[\s:\t]))",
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


def fmt_canonical(v):
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    return ("%.4f" % v).rstrip("0").rstrip(".")


def fmt_display(v):
    if abs(v - round(v)) < 1e-9:
        return "{:,}".format(int(round(v)))
    s = ("%.2f" % v).rstrip("0").rstrip(".")
    whole, _, frac = s.partition(".")
    return ("{:,}.{}".format(int(whole), frac)) if frac else "{:,}".format(int(whole))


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


def make_metric(used_raw, limit_raw, used_scaled, limit_scaled, used_unit, limit_unit, family):
    if used_scaled < 0 or limit_scaled <= 0:
        return None
    exact = used_scaled / limit_scaled * 100.0
    canonical = used_scaled if family == "time" else (used_scaled / 1e9 if family == "size" else used_scaled)
    return {
        "used_raw": used_raw,
        "limit_raw": limit_raw,
        "used_scaled": used_scaled,
        "limit_scaled": limit_scaled,
        "canonical": canonical,
        "used_unit": used_unit,
        "limit_unit": limit_unit,
        "pct": int(exact),
        "exact": exact,
    }


def parse_single_amount(text, family, default_unit=None):
    m = SINGLE_AMOUNT_RE.match(text)
    if not m:
        return None
    val_raw, unit_raw = m.group(1), m.group(2)
    eff_u = unit_raw or default_unit
    if family == "size" and not eff_u:
        return None
    u_info = unit_info(eff_u, family)
    if u_info is None:
        return None
    val = parse_num(val_raw)
    if val < 0:
        return None
    return val_raw, val * u_info[0], u_info[1]


def amount_after(lines, i, family, default_unit):
    """The amount of the Billing row at lines[i], read from the lines below it.

    The word under a bare number is taken as its unit before any default applies, so "75" over "hr"
    is never read as 75 minutes, and a unit that does not fit the row leaves the amount unread.
    """
    below = [l for l in lines[i + 1:] if l][:2]
    if not below or is_any_row_heading(below[0]):
        return None
    text = below[0]
    if len(below) == 2 and BARE_NUMBER_RE.match(text) and BARE_WORD_RE.match(below[1]):
        text = "%s %s" % (text, below[1])
    return parse_single_amount(text, family, default_unit)


def unread_rows(metrics):
    """Metrics whose "Additional" row was on the page but could not be read, so the total may be low."""
    return [display for key, display, _fam in REQUIRED if metrics.get(key, {}).get("unread_additional")]


def parse_ratio(text, family, explicit_heading_unit=None, default_unit=None, standalone=False):
    m = (STANDALONE_RATIO_RE if standalone else RATIO_RE).search(text)
    if not m:
        return None
    u_raw, u_unit_raw, l_raw, l_unit_raw = m.group(1), m.group(2), m.group(3), m.group(4)
    eff_l = l_unit_raw or explicit_heading_unit or default_unit
    eff_u = u_unit_raw or explicit_heading_unit or eff_l
    if family == "size" and (not eff_u or not eff_l):
        return None
    u_info = unit_info(eff_u, family)
    l_info = unit_info(eff_l, family)
    if u_info is None or l_info is None:
        return None
    used_val = parse_num(u_raw)
    limit_val = parse_num(l_raw)
    return make_metric(
        u_raw, l_raw, used_val * u_info[0], limit_val * l_info[0], u_info[1], l_info[1], family
    )


def classify_billing_row(line):
    m = BILLING_INCL_MINUTES_RE.match(line)
    if m:
        return ("incl", "WebRTC_Participant_Minutes", "time", m.group(1), m.group(2), m.group(3) or "min", BILLING_INCL_MINUTES_RE)
    m = BILLING_INCL_DATA_RE.match(line)
    if m:
        return ("incl", "Downstream_Data_Transfer", "size", m.group(1), m.group(2), m.group(3), BILLING_INCL_DATA_RE)
    m = BILLING_ADD_MINUTES_RE.match(line)
    if m:
        return ("add", "WebRTC_Participant_Minutes", "time", m.group(1), None, "min", BILLING_ADD_MINUTES_RE)
    m = BILLING_ADD_DATA_RE.match(line)
    if m:
        return ("add", "Downstream_Data_Transfer", "size", m.group(1), None, None, BILLING_ADD_DATA_RE)
    return None


def classify_label(line):
    mm = MINUTES_LABEL_RE.match(line)
    if mm:
        hu = mm.group(1)
        if hu and hu.lower() not in TIME_UNITS:
            return None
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


def is_any_row_heading(line):
    return bool(classify_billing_row(line) or classify_label(line))


def detect_plan(lines, metrics, billing_plan_tokens):
    # 1. Multi-line "CURRENT PLAN" block on LiveKit Billing page (skipping "Upgrade" button).
    for i, l in enumerate(lines):
        if CURRENT_PLAN_HEADING_RE.match(l):
            checked = 0
            for j in range(i + 1, len(lines)):
                cand = lines[j]
                if not cand or UPSELL_LINE_RE.search(cand):
                    continue
                pm = PLAN_NAME_ONLY_RE.match(cand)
                if pm:
                    return "free" if pm.group(1).lower() in ("build", "free") else "paid"
                checked += 1
                if checked >= 2:
                    break

    # 2. Explicit inline "Current plan: X" / "Plan: X" wins over generic mentions elsewhere on the page.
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

    # 3. Plan prefix on LiveKit Billing table rows ("Build: 5000 incl. ..." / "Ship: 150000 incl. ...").
    if billing_plan_tokens:
        has_paid = any(t.lower() in ("ship", "scale", "enterprise") for t in billing_plan_tokens)
        has_free = any(t.lower() in ("build", "free") for t in billing_plan_tokens)
        if has_paid and not has_free:
            return "paid"
        if has_free and not has_paid:
            return "free"

    # 4. Generic plan-name mentions outside upsell lines.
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
    for yr in (today.year, today.year + 1):
        max_day = calendar.monthrange(yr, month)[1]
        if day > max_day:
            continue
        cand = datetime.date(yr, month, day)
        if today <= cand <= today + datetime.timedelta(days=35):
            return cand
    # Outside the +35d monthly window => stale: resolve to most recent past occurrence (including leap years).
    for yr in range(today.year, today.year - 5, -1):
        max_day = calendar.monthrange(yr, month)[1]
        if day > max_day:
            continue
        cand = datetime.date(yr, month, day)
        if cand < today:
            return cand
    return None


def detect_reset(lines, text, today):
    """Returns (iso_date, source, stale). Checks explicit Resets/Reset: lines first, then '<Month YYYY> Usage'."""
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
    # LiveKit Billing page heading: "<Month YYYY> Usage" (e.g. "December 2026 Usage") -> resets 1st of next month.
    for l in lines:
        bm = BILLING_MONTH_HEADING_RE.match(l)
        if bm:
            month = MONTHS.get(bm.group(1).lower())
            if month:
                year = int(bm.group(2))
                reset_dt = next_month_first(datetime.date(year, month, 1))
                return reset_dt.isoformat(), "page", reset_dt <= today
    return next_month_first(today).isoformat(), "calendar-month", False


def parse_page(text, today):
    if not SENTINEL_RE.search(text):
        return {}, None, "free", next_month_first(today).isoformat(), "calendar-month", False
    all_lines = [l.strip() for l in text.splitlines()]
    # Stop before the "Statements" section (past monthly invoices) so old billing rows never mix in.
    lines = []
    for l in all_lines:
        if STATEMENTS_HEADING_RE.match(l):
            break
        lines.append(l)
    active_text = "\n".join(lines)

    metrics = {}
    additional = {}
    unread_additional = set()
    billing_plan_tokens = []
    peak = None

    for i, l in enumerate(lines):
        if not l:
            continue

        # 1. LiveKit Billing table rows ("Build: 5000 incl. WebRTC participant minutes    4 min")
        bhit = classify_billing_row(l)
        if bhit:
            kind, key, family, plan_tok, limit_raw, limit_unit_raw, row_re = bhit
            if plan_tok:
                billing_plan_tokens.append(plan_tok)
            remainder = row_re.sub("", l, count=1).lstrip(":- \t")
            default_u = "min" if family == "time" else None
            amt = parse_single_amount(remainder, family, default_u) if remainder else None
            if amt is None:
                amt = amount_after(lines, i, family, default_u)
            if amt is None:
                if kind == "add":
                    unread_additional.add(key)
                continue
            used_raw, used_scaled, used_unit = amt
            if kind == "incl":
                if key in metrics:
                    continue
                l_info = unit_info(limit_unit_raw, family)
                if l_info is None:
                    continue
                limit_scaled = parse_num(limit_raw) * l_info[0]
                m_obj = make_metric(used_raw, limit_raw, used_scaled, limit_scaled, used_unit, l_info[1], family)
                if m_obj:
                    metrics[key] = m_obj
            else:
                additional[key] = additional.get(key, 0.0) + used_scaled
            continue

        # 2. Ratio-style rows ("WebRTC participant minutes\n4,000 / 5,000 minutes")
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
            for j in range(i + 1, len(lines)):
                cand = lines[j]
                if not cand:
                    continue
                if not is_any_row_heading(cand):
                    parsed = parse_ratio(cand, family, explicit_hu, default_u, standalone=True)
                break
        if parsed is None:
            continue
        if key == "Peak_Concurrent_Connections":
            peak = parsed
        else:
            metrics[key] = parsed

    # Fold any positive "Additional ..." overage rows into the corresponding included metric's total used.
    for key, _disp, family in REQUIRED:
        add_scaled = additional.get(key, 0.0)
        if add_scaled > 0 and key in metrics:
            m = metrics[key]
            total_scaled = m["used_scaled"] + add_scaled
            l_unit = m["limit_unit"]
            l_info = unit_info(l_unit, family)
            scale_div = l_info[0] if l_info else 1.0
            total_display = fmt_display(total_scaled / scale_div)
            updated = make_metric(
                total_display, m["limit_raw"], total_scaled, m["limit_scaled"], l_unit, l_unit, family
            )
            if updated:
                metrics[key] = updated

    for key in unread_additional:
        if key in metrics:
            metrics[key]["unread_additional"] = True

    plan = detect_plan(lines, metrics, billing_plan_tokens)
    reset_date, reset_source, stale_reset = detect_reset(lines, active_text, today)
    return metrics, peak, plan, reset_date, reset_source, stale_reset


PROJECT_FILE_RE = re.compile(r"^(p_[A-Za-z0-9]+)\.txt$")


def read_project_dir(folder, expect, plan_override, today):
    """Add up one saved Billing page per free project. Returns (result, gap).

    Files are named by the project id in the page's URL, so one project cannot be read twice unnoticed.
    `gap` says why the total may be too low, or is None. Usage only adds up, so a partial total that is
    already over the limit is still a certain problem, while a low one proves nothing (main decides).
    """
    total, reset, gaps, seen = {}, None, [], []
    names = sorted(n for n in os.listdir(folder) if not n.startswith("."))
    ids = [n for n in names if PROJECT_FILE_RE.match(n)]
    if len(ids) != len(names):
        gaps.append("a page file is not named by its project id")
    if len(ids) != expect:
        gaps.append("read %d of %d free projects" % (len(ids), expect))
    for name in ids:
        pid = name[:-4]
        with open(os.path.join(folder, name), encoding="utf-8") as fh:
            text = fh.read()
        metrics, _peak, plan, p_reset, source, stale = parse_page(text, today)
        if not metrics:
            gaps.append("the page of %s did not load" % pid)
            continue
        if stale:
            gaps.append("stale capture of %s (reset date %s)" % (pid, p_reset))
            continue
        if (plan_override or plan) != "free":
            gaps.append("%s is a paid project, which has its own allowance" % pid)
            continue
        if reset and p_reset != reset[0]:
            gaps.append("%s shows a different reset date" % pid)
            continue
        # A new id in the URL with the old page still on screen shows the same figures. Compared as
        # figures, not text, which can differ by a badge or a space. Two unused projects do look alike.
        # Not caught: the old page whose own usage moved between the two reads.
        used_now = sorted((k, m["used_scaled"]) for k, m in metrics.items())
        if used_now in seen and any(u > 0 for _k, u in used_now):
            gaps.append("the page of %s shows the same usage as another project" % pid)
            continue
        seen.append(used_now)
        reset = reset or (p_reset, source)
        gaps.extend("the page of %s has an unreadable Additional %s row" % (pid, d) for d in unread_rows(metrics))
        for key, display, family in REQUIRED:
            m, t = metrics.get(key), total.get(key)
            if not m:
                gaps.append("the page of %s is missing %s" % (pid, display))
            elif not t:
                total[key] = dict(m, unread_additional=False)  # already named in gaps
            elif abs(t["limit_scaled"] - m["limit_scaled"]) > 1e-6:
                gaps.append("%s shows a different allowance" % pid)
            else:
                used, unit = t["used_scaled"] + m["used_scaled"], t["limit_unit"]
                info = unit_info(unit, family)
                total[key] = make_metric(fmt_display(used / (info[0] if info else 1.0)), t["limit_raw"],
                                         used, t["limit_scaled"], unit, unit, family)
    reset = reset or (next_month_first(today).isoformat(), "calendar-month")
    return (total, None, "free", reset[0], reset[1], False), ("; ".join(gaps) or None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--warn-pct", default=None, help="warning threshold percent in (0, 100] (default LIVEKIT_WARN_PCT or 80)")
    ap.add_argument("--units", action="store_true", help="also print a UNITS line per required row")
    ap.add_argument("--plan", default=None, help="override plan detection (free|paid)")
    ap.add_argument("--today", default=None, help="UTC YYYY-MM-DD reference date for reset calculation")
    ap.add_argument("--dir", default=None, help="folder with one <project id>.txt page per free project (needs --expect)")
    ap.add_argument("--expect", default=None, help="with --dir: how many free projects the account lists")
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

    if bool(a.dir) != (a.expect is not None) or (a.dir and a.file):
        print("USAGE: not-run --dir and --expect go together, without a FILE")
        return 2
    if a.dir and not re.fullmatch(r"[1-9][0-9]?", a.expect):
        print("USAGE: not-run --expect must be the number of free projects (got %s)" % clean(a.expect, 40))
        return 2

    gap = None
    try:
        if a.dir:
            result, gap = read_project_dir(a.dir, int(a.expect), a.plan, today)
        else:
            result = parse_page(open(a.file, encoding="utf-8").read() if a.file else sys.stdin.read(), today)
            gap = "; ".join("unreadable Additional %s row" % d for d in unread_rows(result[0])) or None
    except (OSError, UnicodeDecodeError) as e:
        print("USAGE: not-run could not read LiveKit usage input (%s)" % clean(str(e), 80))
        return 2

    metrics, peak, detected_plan, reset_date, reset_source, stale_reset = result
    plan = a.plan or detected_plan

    if stale_reset:
        print("USAGE: not-run stale LiveKit capture (reset date %s is before %s)" % (reset_date, today.isoformat()))
        return 2

    # A total that may be too low proves nothing while under the line. Print no figures then: the
    # Monitoring card is built from these lines and would show them as fine beside a not-run check.
    if gap and not any(m["exact"] >= warn_pct for m in metrics.values()):
        print("USAGE: not-run the shared total is unknown: %s" % clean(gap, 300))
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
        print("USAGE: not-run the LiveKit Billing page did not load — sign in at cloud.livekit.io in Chrome")
        return 2

    bad = sorted((r for r in rows if r[3]), key=lambda r: -r[2]["exact"])

    if missing and not bad:
        print("USAGE: not-run partial LiveKit read (missing %s) — verify cloud.livekit.io/projects/p_/billing"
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
        if gap:
            miss_note += "; the real total is higher or equal: %s" % clean(gap, 300)
        print("USAGE: problem %s %s%s" % (", ".join(parts), tail, miss_note))
        return 1

    top = max(rows, key=lambda r: r[2]["exact"])
    print("USAGE: ok both LiveKit metrics under %g%% of %s plan (highest %s %d%%; resets %s)"
          % (warn_pct, plan, top[1], top[2]["pct"], reset_date))
    return 0


if __name__ == "__main__":
    sys.exit(main())
