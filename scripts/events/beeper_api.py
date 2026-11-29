"""Shared Beeper local-API helpers for the event group tools.

Used by group-check.py (read-only checks) and send-group-post.py (the only sender).

Why this exists: on 2026-11-28 a Beeper update renumbered every local chat ID and invalidated
every API token, and the laptop sat in clamshell mode where a launchd agent quits Beeper every
30 seconds. A stored chat ID is therefore never trusted: chats are found BY NAME, and the
environment (lid, API, token) is checked before anything else.

Exit codes shared by the tools: 3 Beeper unreachable, 4 lid closed, 5 token invalid.
"""
import json, os, re, subprocess, sys, tempfile, time, unicodedata
from urllib.parse import quote

BASE = "http://localhost:23373"
TOKEN_HELP = ("TOKEN INVALID. In Beeper Desktop: Settings, Integrations, Beeper Desktop API, "
              "Approved connections, the blue plus. Put the new token on the BEEPER_TOKEN line of the "
              "file named by beeper_env_file in .private/event-channels.json, then re-run.")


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
    env = open(os.path.expanduser(env_file)).read()
    m = re.search(r"BEEPER_TOKEN=(\S+)", env)
    if not m:
        sys.exit("BEEPER_TOKEN not found in " + env_file)
    return m.group(1).strip("\"'")


def call(path, method="GET", body=None, file=None):
    """Return (http_status, parsed_json_or_None). The token travels on stdin, never in argv."""
    args = ["curl", "-s", "--max-time", "60", "-K", "-", "-w", "\n%{http_code}", "-X", method]
    tmp = None
    if body is not None:
        tmp = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(body, tmp)
        tmp.close()
        args += ["-H", "Content-Type: application/json", "--data-binary", "@" + tmp.name]
    if file is not None:
        args += ["-F", f"file=@{file};type=image/jpeg"]
    try:
        out = subprocess.run(args + [BASE + path], input=f'header = "Authorization: Bearer {token()}"\n',
                             capture_output=True, text=True).stdout
    finally:
        if tmp:
            os.unlink(tmp.name)
    text, _, code = out.rpartition("\n")
    try:
        return int(code), json.loads(text)
    except ValueError:
        return int(code) if code.isdigit() else 0, None


def up():
    out = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "5",
                          BASE + "/v1/info"], capture_output=True, text=True).stdout
    return out == "200"


def lid_closed():
    out = subprocess.run(["ioreg", "-r", "-k", "AppleClamshellState", "-d", "4"],
                         capture_output=True, text=True).stdout
    return '"AppleClamshellState" = Yes' in out


def ensure_environment():
    """Lid, API and token, in that order. Exits 4, 3 or 5 with the fix named."""
    if lid_closed():
        print("LID CLOSED: the quit-beeper-on-lid-close agent kills Beeper every 30 seconds while "
              "the lid reads closed. Open the lid and keep it open until the run ends.")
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
    if status != 200:
        print(TOKEN_HELP)
        sys.exit(5)


def find_chat(name, platform, kind="group"):
    """Find a chat by its exact title on one platform. Returns (chat_or_None, note).

    Chat IDs are never read from the config: Beeper renumbers them across updates, and a stale
    ID once pointed at a stranger's 1:1 chat. Zero or several exact matches return None.
    """
    status, d = call(f"/v1/chats/search?query={quote(name)}&type={kind}")
    if status != 200 or d is None:
        return None, f"search failed (HTTP {status})"
    hits = [c for c in d.get("items", [])
            if str(c.get("accountID", "")).split(".")[0] == platform and norm(c.get("title")) == norm(name)]
    if len(hits) == 1:
        return hits[0], "ok"
    return None, "no exact match" if not hits else f"{len(hits)} exact matches, ambiguous"


def messages(chat_id):
    return (call(f"/v1/chats/{quote(chat_id, safe='')}/messages")[1] or {}).get("items", [])
