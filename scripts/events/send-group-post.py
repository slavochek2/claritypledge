#!/usr/bin/env python3
"""The only way an event post reaches a group chat. Never send by hand or through the MCP tool.

  send-group-post.py <slug> <type> --text-file F [--lang en] [--poster P] [--only NAME ...] [--probe-only]

It never asks for approval: the approval gate (copy shown, group count typed) belongs to the
promote-groups skill and happens BEFORE this is called.

One text file is ONE language. Only groups whose `lang` equals --lang (default en) are sent to,
so a Russian group can never receive the English text. Run once per language.

Checks, each a hard stop: lid open, Beeper API up, token valid, poster is a real JPEG, lock free
(taken atomically). Per group: find the chat BY NAME (stored chat IDs are never trusted), require
type group + platform + exact verified_name, refuse anything matching do_not_post by config name,
verified name, resolved title or resolved id, refuse a chat already sent to in this run, skip a
group already sent (or left unconfirmed) with this exact text, take a snapshot of the chat's
message ids, send, then confirm ONLY by a NEW message of ours containing the text. A send that
cannot be confirmed is recorded as `unconfirmed` and is never retried automatically: read the
chat, then decide.

  --probe-only   send to the self-chat only (the founder's copy review), touch no group, no state
  --only NAME    restrict to these exact config group names (unknown names are an error)

Exit: 0 all done, 1 a group failed, was skipped or is unconfirmed, 2 bad input or a lock is held,
3 Beeper unreachable, 4 lid closed or unreadable, 5 token invalid.
"""
import argparse, datetime, hashlib, html, json, os, re, signal, sys, time
from urllib.parse import quote
from beeper_api import call, config, ensure_environment, find_chat, messages, norm

LOCK_STALE_SECONDS = 600


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def distinctive(text):
    """Two markers that must BOTH appear in the landed message: the first 40 characters of the
    first plain line (letters of any script, digits, spaces, basic punctuation; no emoji) and the
    whole last line (the RSVP link). Two markers make an unrelated message that merely shares a
    prefix unable to confirm the send."""
    for line in text.splitlines():
        # A contiguous run of the ORIGINAL line (so it is a real substring of what lands), made of
        # letters of any script, digits, spaces and basic punctuation: no emoji, quotes or links.
        m = re.search(r"[\w .,!?-]{25,}", line)
        if m and len(m.group(0).strip()) >= 20:  # a run of spaces must not become an empty marker
            lines = [l.strip() for l in text.splitlines() if l.strip()]
            if re.search(r"[<>]", lines[-1]) or re.search(r"[<>]", m.group(0)):
                sys.exit("the markers contain < or >, which the landed-text comparison would strip; refusing to send")
            return (m.group(0).strip()[:40].strip(), lines[-1])
    sys.exit("text has no 25-character plain line to verify against; refusing to send")


def landed_text(s):
    """Beeper returns landed text as HTML (<p>, <br>, <a>, &amp;). Block tags become a space, inline
    tags vanish (so <b>ning</b> cannot split a word), entities are decoded."""
    s = re.sub(r"</?(?:p|br|div|li|ul|ol|blockquote)\b[^>]*>", " ", s or "", flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    return squash(html.unescape(s))


def squash(s):
    """The text we SENT is plain text: collapse whitespace only, never strip anything from it."""
    return re.sub(r"\s+", " ", s or "").strip()


def stamp_ok(ts, since):
    """True only for a parseable timestamp at or after `since` minus 5 seconds of clock skew.
    An old message that reappears after a reconnect must never confirm a new send."""
    try:
        t = datetime.datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        return False
    if t.tzinfo is None:
        t = t.replace(tzinfo=datetime.timezone.utc)  # a naive stamp must not crash the comparison
    return t >= since - datetime.timedelta(seconds=5)


KNOWN_STATUS = {"sent", "unconfirmed", "failed", "verify_needed"}


def check_rows(rows, where):
    """Every row must be an object with a known status: a damaged row must stop a send, not vanish."""
    for r in rows:
        if not isinstance(r, dict) or r.get("status") not in KNOWN_STATUS or not r.get("name") \
                or (r["status"] == "sent" and not (isinstance(r.get("blurb_hash"), str) and r["blurb_hash"])):
            raise ValueError(f"{where} holds a malformed row")


def blocks(row, digest):
    """A prior row that must stop another send: unconfirmed always, sent when the text is identical."""
    return row.get("status") == "unconfirmed" or (row.get("status") == "sent" and row.get("blurb_hash") == digest)


def load_history(state_path, type_name, digest):
    """(this slug's rows, {group name: status} to skip, chat ids to skip).

    Raises on ANY unreadable or malformed state file: corrupt history must stop a send, never read
    as 'nothing was sent'. Names are collected across slugs too, because chat IDs are renumbered."""
    rows = []
    if os.path.exists(state_path):
        own = json.load(open(state_path))
        rows = own["groups"]
        if not isinstance(rows, list):
            raise ValueError("groups is not a list")
        if own.get("type") != type_name:
            raise ValueError(f"this slug's state file belongs to type {own.get('type')!r}, not {type_name!r}")
        check_rows(rows, "this slug's state file")
    skip, ids = {}, set()
    state_dir = os.path.dirname(state_path)
    for fname in os.listdir(state_dir):
        if not fname.endswith(".groups.json"):
            continue
        other = json.load(open(os.path.join(state_dir, fname)))
        if not isinstance(other, dict):
            raise ValueError(f"{fname} is not an object")
        if not isinstance(other.get("type"), str) or not isinstance(other.get("groups"), list):
            raise ValueError(f"{fname} has no type or no groups list")
        if other["type"] != type_name:
            continue
        check_rows(other["groups"], fname)
        for r in other["groups"]:
            if blocks(r, digest):
                for key in (r.get("name"), r.get("verified_name")):  # names change, so index both
                    if key and skip.get(norm(key)) != "unconfirmed":  # unconfirmed is never masked
                        skip[norm(key)] = r["status"]
                if r.get("chatID"):
                    ids.add(r["chatID"])
    return rows, skip, ids


def write_state(path, state):
    """Write to a temp file and rename, so a failed write can never leave a truncated record."""
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(state, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def check_poster(path):
    if not os.path.isfile(path) or os.path.getsize(path) < 1000:
        sys.exit(f"poster missing or empty: {path}")
    if open(path, "rb").read(3) != b"\xff\xd8\xff":
        sys.exit(f"poster is not a JPEG: {path}")


def take_lock(lock):
    """Atomic create. An existing lock, fresh or stale, always stops the run: replacing a stale one
    is a check-then-unlink race, so a human decides (the message says how old it is)."""
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        return False
    try:
        os.write(fd, now().encode())
        os.close(fd)
    except BaseException:
        os.remove(lock)  # created but unusable: never leave it behind
        raise
    return True


def send_one(chat, text, poster, probe, again=None):
    """Snapshot, upload, send, confirm by a NEW message. Returns (status, message_id).

    status is 'sent', 'failed' (nothing was sent, safe to retry) or 'unconfirmed' (may have landed).
    `again` is (name, platform, kind): the chat is looked up once more right before the POST, and a
    different id (Beeper renumbered between lookup and send) means nothing is sent.
    """
    before = messages(chat["id"])
    if before is None:
        return "failed", None  # cannot snapshot, so we could not confirm: do not send
    seen = {m.get("id") for m in before}
    st, up = call("/v1/assets/upload", "POST", file=poster)
    upload_id = (up or {}).get("uploadID")
    if st != 200 or not upload_id:
        return "failed", None
    if again:
        same, _ = find_chat(*again)
        if not same or same["id"] != chat["id"]:
            return "failed", None
    started = datetime.datetime.now(datetime.timezone.utc)
    st, _ = call(f"/v1/chats/{quote(chat['id'], safe='')}/messages", "POST",
                 body={"text": text, "attachment": {"uploadID": upload_id, "mimeType": "image/jpeg", "type": "image"}})
    if st != 200:
        print(f"  send POST answered HTTP {st}", file=sys.stderr)
    if st in (400, 401, 403, 404, 422):
        return "failed", None  # clearly refused before acceptance; 408/409/429 and the rest stay ambiguous
    want = [squash(p) for p in probe]
    # Up to 90 seconds by the clock: a freshly restarted Beeper delivered a send about a minute late.
    deadline = time.monotonic() + 90
    for _ in range(15):
        if time.monotonic() > deadline:
            break
        time.sleep(6)
        after = messages(chat["id"]) or []
        new = [m for m in after if m.get("id") and m.get("id") not in seen and m.get("isSender") is True and not m.get("isDeleted")
               and stamp_ok(m.get("timestamp"), started)
               and all(w in landed_text(m.get("text")) for w in want)]
        if new and 200 <= st < 300:  # the POST must have succeeded (any 2xx) AND a new message of ours must be visible
            new.sort(key=lambda m: m.get("timestamp", ""))
            return "sent", new[-1]["id"]
    return "unconfirmed", None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slug"); ap.add_argument("type")
    ap.add_argument("--text-file", required=True)
    ap.add_argument("--lang", default="en")
    ap.add_argument("--poster")
    ap.add_argument("--only", nargs="+")
    ap.add_argument("--probe-only", action="store_true")
    a = ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", a.slug) or not re.fullmatch(r"[A-Za-z0-9._-]+", a.type):
        print("slug and type may only contain letters, digits, dot, dash and underscore")
        return 2

    text = open(a.text_file).read().rstrip("\n")
    probe = distinctive(text)
    digest = hashlib.sha256(text.encode()).hexdigest()[:8]
    poster = a.poster or os.path.expanduser(f"~/Downloads/{a.slug}-posters/poster-whatsapp.jpg")
    ensure_environment()
    check_poster(poster)

    cfg = config()
    if a.probe_only:
        sc = cfg["self_chat"]
        chat, note = find_chat(sc["name"], sc["platform"], "single")
        if not chat:
            print(f"self-chat {sc['name']!r} not found ({note}); not sending")
            return 1
        status, _ = send_one(chat, text, poster, probe, (sc["name"], sc["platform"], "single"))
        print(f"PROBE to {sc['name']}: {status}")
        return 0 if status == "sent" else 1

    types = cfg["types"]
    entry = next((t for t in types if t["type"] == a.type), None) if isinstance(types, list) else types.get(a.type)
    if entry is None:
        print(f"unknown event type {a.type!r} in the config")
        return 2
    blocked_names = set()
    blocked_ids = set()
    for d in entry.get("do_not_post", []):
        if not norm(d.get("name")):  # a blank name normalizes to "" and would match nothing
            print("a do_not_post entry has no name: an id alone does not survive a Beeper renumbering. "
                  "Add the group's name to it before sending.")
            return 2
        blocked_names.add(norm(d["name"]))
        if d.get("chatID"):  # a missing id must never put None in the set: None would match every group
            blocked_ids.add(d["chatID"])
    # Fail closed: a group with any status other than "active" (declined, excluded, anything new) is skipped.
    eligible = [g for g in entry["groups"]
                if g.get("status", "active") == "active" and g.get("lang", "en") == a.lang]
    if a.only:
        unknown = [n for n in a.only if n not in {g["name"] for g in eligible}]
        if unknown:
            print(f"--only names not among the eligible {a.lang} groups: {unknown}")
            return 2
        eligible = [g for g in eligible if g["name"] in a.only]
    if not eligible:
        print(f"no eligible {a.lang} groups for type {a.type}")
        return 2
    for g in eligible:
        if not g.get("verified_name"):
            print(f"{g['name']}: no verified_name in the config; fix it before sending")
            return 2

    for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGQUIT):  # a plain kill or a closed terminal must still release the locks
        signal.signal(sig, lambda *_: sys.exit(143))
    state_path = os.path.expanduser(f"~/.private/event-state/{a.slug}.groups.json")
    # One lock per TYPE, not per slug: two runs for different slugs share the same groups.
    # A second lock per SLUG: two types sharing a slug would otherwise write one state file unguarded.
    locks = [os.path.join(os.path.dirname(state_path), f".send-{a.type}.lock"),
             os.path.join(os.path.dirname(state_path), f".slug-{a.slug}.lock")]  # distinct prefix: no type name can collide with it
    lock = locks[0]
    os.makedirs(os.path.dirname(lock), exist_ok=True)
    stops = {signal.SIGTERM, signal.SIGINT, signal.SIGHUP, signal.SIGQUIT}
    signal.pthread_sigmask(signal.SIG_BLOCK, stops)  # no signal between taking a lock and the try
    taken = []
    try:
        for candidate in locks:
            if not take_lock(candidate):
                lock = candidate
                break
            taken.append(candidate)
    except BaseException:
        for t in taken:  # a failure on the second lock must not strand the first
            os.remove(t)
        raise
    if len(taken) < len(locks):
        for t in taken:
            os.remove(t)
        signal.pthread_sigmask(signal.SIG_UNBLOCK, stops)
        print(f"LOCK held ({lock}); another run may be in progress. Delete it only if that run has ended.")
        return 2
    try:  # everything after the lock is taken is inside this try, so no failure can strand the lock
        signal.pthread_sigmask(signal.SIG_UNBLOCK, stops)
        state = {"slug": a.slug, "type": a.type, "groups": [], "updated_at": now()}
        failures = 0
        try:
            # skip: groups with an `unconfirmed` row (whatever the text now says, so a typo edit cannot
            # bypass it) or a `sent` row with this exact text, across ALL slugs of this type, by NAME
            # (chat ids are renumbered) and by chat id. Two config rows resolving to one chat never post twice.
            state["groups"], skip, sent_chat_ids = load_history(state_path, a.type, digest)
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as e:
            print(f"A state file in {os.path.dirname(state_path)} is unreadable or malformed ({e!r}); "
                  "not sending. Restore or inspect it first.")
            return 2
        for g in eligible:
            hits = [skip[k] for k in (norm(g["name"]), norm(g["verified_name"])) if k in skip]
            if hits:
                prior = "unconfirmed" if "unconfirmed" in hits else hits[0]
                print(f"{g['name']}: already {prior} with this exact text (this or another event); not repeating")
                failures += prior == "unconfirmed"  # still needs the founder to read that chat
                continue
            row = {"chatID": None, "name": g["name"], "verified_name": g["verified_name"],
                   "platform": g["platform"], "lang": a.lang, "status": None, "posted_at": None,
                   "blurb_hash": digest, "verify_method": "content_confirmed", "sent_message_id": None}
            chat, note = find_chat(g["verified_name"], g["platform"], "group")
            reason = None
            if not chat:
                reason = f"identity not confirmed ({note})"
            elif {norm(g["name"]), norm(g["verified_name"]), norm(chat.get("title"))} & blocked_names \
                    or chat["id"] in blocked_ids or g.get("chatID") in blocked_ids:
                reason = "matches do_not_post"
            elif chat["id"] in sent_chat_ids:
                reason = "same chat already sent to in this run"
            if reason:
                row["status"] = "verify_needed"
                print(f"{g['name']}: SKIPPED, {reason}")
            else:
                row["chatID"] = chat["id"]
                # Record the attempt BEFORE sending: an interrupt after delivery then leaves an
                # `unconfirmed` row (never auto-retried) instead of nothing.
                row.update(status="unconfirmed", posted_at=now())
                state["groups"] = [r for r in state["groups"] if not (norm(r["name"]) == norm(g["name"]) and r.get("blurb_hash") == digest)] + [row]
                write_state(state_path, state)
                status, mid = send_one(chat, text, poster, probe, (g["verified_name"], g["platform"], "group"))
                row.update(status=status, sent_message_id=mid, posted_at=now() if status != "failed" else None)
                if status in ("sent", "unconfirmed"):
                    sent_chat_ids.add(chat["id"])
                    for key in (g["name"], g["verified_name"]):  # same-run guard that survives a renumbering
                        if norm(key) not in skip or status == "unconfirmed":
                            skip[norm(key)] = status
                print(f"{g['name']}: {status}" + ("  (read the chat before any retry)" if status == "unconfirmed" else ""))
            failures += row["status"] != "sent"
            held = [r for r in state["groups"] if r is not row and norm(r["name"]) == norm(g["name"]) and r.get("blurb_hash") == digest
                    and r["status"] in ("sent", "unconfirmed")]
            if held and row["status"] not in ("sent", "unconfirmed"):
                pass  # a refusal must never erase the record of a post that may have landed
            else:
                state["groups"] = [r for r in state["groups"] if not (norm(r["name"]) == norm(g["name"]) and r.get("blurb_hash") == digest)] + [row]
            state["updated_at"] = now()
            write_state(state_path, state)
            time.sleep(15)
    finally:
        signal.pthread_sigmask(signal.SIG_BLOCK, stops)  # a second signal must not abort the cleanup loop
        for t in taken:
            try:
                os.remove(t)
            except FileNotFoundError:
                pass
    sent = sum(1 for r in state["groups"] if r["status"] == "sent")
    print(f"DONE: {sent} sent in state, {failures} need the founder")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
