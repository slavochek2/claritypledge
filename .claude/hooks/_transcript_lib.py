"""Shared JSONL transcript helpers for hook scripts under .claude/hooks/.

Not itself a hook — imported by verify-before-stop.py and
verify-screenshot-before-reedit.py to avoid drift between two copies of the
same parsing logic.
"""
import json
import re

# Bound worst-case parse time on very long sessions — only the tail of the
# transcript is relevant to "since the last Edit" / "since the last complaint"
# checks anyway.
MAX_LINES = 2000

# Shared across verify-screenshot-before-reedit.py and verify-before-stop.py so a
# sanctioned browser tool added to one gate's allowlist can't silently miss the
# other. Playwright is a sanctioned screenshot/verification path (docs/technical/
# browser-tools.md) — it was missing from both for a while (2026-08-14).
BROWSER_TOOL_PREFIXES = ("mcp__claude-in-chrome__", "mcp__chrome-devtools__", "mcp__playwright__")


def iter_transcript(path):
    try:
        with open(path) as f:
            lines = f.readlines()[-MAX_LINES:]
        for line in lines:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except Exception:
                continue
    except Exception:
        return


def extract_text(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        )
    return ""


def extract_tool_uses(content):
    if not isinstance(content, list):
        return []
    return [b for b in content if isinstance(b, dict) and b.get("type") == "tool_use"]


def get_message_content(entry):
    message = entry.get("message")
    if not isinstance(message, dict):
        return None
    return message.get("content")


def is_founder_message(entry):
    """A message the founder typed. Skill bodies (isMeta), task notifications, system
    reminders and tool results are user-TYPE entries too, and must never count as the
    founder's words (P1505 review round 2: /finish's own text read as a waiver)."""
    if entry.get("type") != "user" or entry.get("isMeta") or entry.get("isCompactSummary"):
        return False
    origin = entry.get("origin")
    if isinstance(origin, dict) and origin.get("kind") and origin.get("kind") != "human":
        return False
    text = founder_text(entry).strip()
    if not text:
        return False
    # A human origin is authoritative: a slash command the founder typed starts with
    # "<command-message" yet carries the founder's own words in its arguments.
    if isinstance(origin, dict) and origin.get("kind") == "human":
        return True
    # Entries with no `origin` (older CLIs, peer messages) are judged by their opening text.
    return not text.startswith((
        "<task-notification", "<system-reminder", "Base directory for this skill",
        "Another Claude session", "<teammate-message", "<local-command-stdout", "<command-name",
        "<command-message", "<bash-stdout", "<bash-input", "[Request interrupted",
        "This session is being continued from a previous conversation",
    ))


# Reminders the harness appends inside a founder entry are not the founder's words
# (decisions.md 2026-09-01, 2026-12-04). Tolerates attributes and a missing close tag.
REMINDER_RE = re.compile(r"<system-reminder\b[^>]*>.*?(</system-reminder\s*>|$)", re.DOTALL | re.IGNORECASE)


def founder_text(entry):
    """The text of a user entry with any system-reminder spans removed."""
    return REMINDER_RE.sub(" ", extract_text(get_message_content(entry)))
