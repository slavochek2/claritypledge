"""Shared Beeper local-API helpers for the event group tools.

Used by group-check.py (read-only checks) and send-group-post.py (the only sender).

Why this exists: on 2026-11-28 a Beeper update renumbered every local chat ID and invalidated
every API token, and the laptop sat in clamshell mode where a launchd agent quits Beeper every
30 seconds. A stored chat ID is therefore never trusted: chats are found BY NAME, and the
environment (lid, API, token) is checked before anything else.

Exit codes shared by the tools: 3 Beeper unreachable, 4 lid closed or unreadable, 5 token invalid.
Everything here fails closed: a failed read is an error, never an empty result.
"""
import json, os, re, subprocess, sys, tempfile, time, unicodedata
from urllib.parse import quote

BASE = os.environ.get("BEEPER_BASE", "http://localhost:23373")  # override is for the stub-server test
TOKEN_HELP = ("TOKEN INVALID. In Beeper Desktop: Settings, Integrations, Beeper Desktop API, "
              "Approved connections, the plus. Put the new token on the BEEPER_TOKEN line of the "
              "file named by beeper_env_file in the channel config, then re-run.")


def norm(s):
    return unicodedata.normalize("NFC", s or "").lower().strip()


def config():
    # EVENT_CHANNELS_FILE lets a worktree (which has no gitignored .private/) point at the real one.
    return json.load(open(os.environ.get("EVENT_CHANNELS_FILE", ".private/event-channels.json")))


def token():
    tok = os.environ.get("BEEPER_TOKEN")
    if tok:
        return tok
    env_file = config()["beeper_env_file"]
    m = re.search(r"^BEEPER_TOKEN=(\S+)", open(os.path.expanduser(env_file)).read(), re.M)
    if not m:
        print(TOKEN_HELP + " (no BEEPER_TOKEN line found)")
        sys.exit(5)
    value = m.group(1).strip("\"'")
    if not value:
        print(TOKEN_HELP + " (BEEPER_TOKEN is empty)")
        sys.exit(5)
    return value


def _child_env():
    # The token travels on curl's stdin only; keep it out of every child's environment too.
    return {k: v for k, v in os.environ.items() if k != "BEEPER_TOKEN"}


def call(path, method="GET", body=None, file=None):
    """Return (http_status, parsed_json_or_None). Status 0 means no usable response."""
    args = ["curl", "-q", "-s", "--fail-with-body",  # -q: ignore ~/.curlrc, whose `retry` would resend a POST that already landed
            "--retry", "0", "--max-time", "60", "-K", "-", "-w", "\n%{http_code}", "-X", method]
    tmp = None
    if body is not None:
        tmp = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(body, tmp)
        tmp.close()
        args += ["-H", "Content-Type: application/json", "--data-binary", "@" + tmp.name]
    if file is not None:
        args += ["-F", f"file=@{file};type=image/jpeg"]
    try:
        run = subprocess.run(args + [BASE + path], input=f'header = "Authorization: Bearer {token()}"\n',
                             capture_output=True, text=True, env=_child_env())
    finally:
        if tmp:
            os.unlink(tmp.name)
    text, _, code = run.stdout.rpartition("\n")
    if not code.isdigit():
        return 0, None
    try:
        return int(code), json.loads(text)
    except ValueError:
        return int(code), None


def up():
    out = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "5",
                          BASE + "/v1/info"], capture_output=True, text=True, env=_child_env()).stdout
    return out == "200"


def lid_state():
    """'open', 'closed' or 'unknown'. Unknown is treated as closed by the caller (fail closed)."""
    run = subprocess.run(["/usr/sbin/ioreg", "-r", "-k", "AppleClamshellState", "-d", "4"],
                         capture_output=True, text=True)
    if run.returncode != 0 or "AppleClamshellState" not in run.stdout:
        return "unknown"
    return "closed" if '"AppleClamshellState" = Yes' in run.stdout else "open"


def ensure_environment():
    """Lid, API and token, in that order. Exits 4, 3 or 5 with the fix named."""
    lid = lid_state()
    if lid != "open":
        print(f"LID {lid.upper()}: the quit-beeper-on-lid-close agent kills Beeper every 30 seconds "
              "while the lid reads closed. Open the lid and keep it open until the run ends"
              + (" (lid state could not be read, so it is treated as closed)." if lid == "unknown" else "."))
        sys.exit(4)
    if not up():
        print("Beeper is down, reopening it")
        subprocess.run(["open", "-a", "Beeper Desktop"])
        for _ in range(24):
            time.sleep(5)
            if up():
                time.sleep(20)  # let the bridges reconnect
                break
        else:
            print("BEEPER UNREACHABLE")
            sys.exit(3)
    status, _ = call("/v1/accounts")
    if status == 0:
        print("BEEPER UNREACHABLE (no response from the accounts check)")
        sys.exit(3)
    if status in (401, 403):
        print(TOKEN_HELP)
        sys.exit(5)
    if status != 200:
        print(f"Beeper API answered HTTP {status} to the accounts check; not a token problem, stopping.")
        sys.exit(3)


def find_chat(name, platform, kind="group"):
    """Find a chat by its exact title on one platform. Returns (chat_or_None, note).

    Chat IDs are never read from the config: Beeper renumbers them across updates, and a stale
    ID once pointed at a stranger's 1:1 chat. Zero or several matches, or a result whose type is
    not `kind`, return None.
    """
    status, d = call(f"/v1/chats/search?query={quote(name)}&type={kind}")
    if status != 200 or d is None:
        return None, f"search failed (HTTP {status})"
    hits = [c for c in d.get("items", [])
            if str(c.get("accountID", "")).split(".")[0] == platform
            and norm(c.get("title")) == norm(name) and c.get("type") == kind]
    if len(hits) == 1:
        return hits[0], "ok"
    return None, "no exact match" if not hits else f"{len(hits)} exact matches, ambiguous"


def messages(chat_id):
    """Recent messages, or None when the read failed. Never an empty list standing in for an error."""
    status, d = call(f"/v1/chats/{quote(chat_id, safe='')}/messages")
    if status != 200 or not isinstance(d, dict) or not isinstance(d.get("items"), list):
        return None
    return d["items"]
