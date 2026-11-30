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
import argparse, datetime, hashlib, html, json, os, re, sys, time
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
        if m:
            lines = [l.strip() for l in text.splitlines() if l.strip()]
            return (m.group(0).strip()[:40].strip(), lines[-1])
    sys.exit("text has no 25-character plain line to verify against; refusing to send")


def plain(s):
    """Beeper returns landed text as HTML (<p>, <br>, <a>, &amp;). Reduce both sides to plain,
    whitespace-collapsed text before comparing, or no real message would ever match."""
    s = re.sub(r"<[^>]+>", " ", s or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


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
        os.write(fd, now().encode())
        os.close(fd)
        return True
    except FileExistsError:
        return False


def send_one(chat, text, poster, probe):
    """Snapshot, upload, send, confirm by a NEW message. Returns (status, message_id).

    status is 'sent', 'failed' (nothing was sent, safe to retry) or 'unconfirmed' (may have landed).
    """
    before = messages(chat["id"])
    if before is None:
        return "failed", None  # cannot snapshot, so we could not confirm: do not send
    seen = {m.get("id") for m in before}
    st, up = call("/v1/assets/upload", "POST", file=poster)
    upload_id = (up or {}).get("uploadID")
    if st != 200 or not upload_id:
        return "failed", None
    st, _ = call(f"/v1/chats/{quote(chat['id'], safe='')}/messages", "POST",
                 body={"text": text, "attachment": {"uploadID": upload_id, "mimeType": "image/jpeg", "type": "image"}})
    if st != 200:
        print(f"  send POST answered HTTP {st}", file=sys.stderr)
    # Up to 90 seconds: a freshly restarted Beeper delivered a send about a minute late (2026-11-30).
    for _ in range(15):
        time.sleep(6)
        after = messages(chat["id"]) or []
        new = [m for m in after if m.get("id") not in seen and m.get("isSender")
               and all(plain(p) in plain(m.get("text")) for p in probe)]
        if new and st == 200:  # the POST must have succeeded AND a new message of ours must be visible
            new.sort(key=lambda m: m.get("timestamp", ""))
            return "sent", new[-1].get("id")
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
        status, _ = send_one(chat, text, poster, probe)
        print(f"PROBE to {sc['name']}: {status}")
        return 0 if status == "sent" else 1

    types = cfg["types"]
    entry = next(t for t in types if t["type"] == a.type)
    blocked_names = set()
    blocked_ids = set()
    for d in entry.get("do_not_post", []):
        blocked_names.add(norm(d.get("name")))
        blocked_ids.add(d.get("chatID"))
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

    state_path = os.path.expanduser(f"~/.private/event-state/{a.slug}.groups.json")
    # One lock per TYPE, not per slug: two runs for different slugs share the same groups.
    lock = os.path.join(os.path.dirname(state_path), f".send-{a.type}.lock")
    os.makedirs(os.path.dirname(lock), exist_ok=True)
    if not take_lock(lock):
        print(f"LOCK held ({lock}); another run may be in progress. Delete it only if that run has ended.")
        return 2
    state = {"slug": a.slug, "type": a.type, "groups": [], "updated_at": now()}
    if os.path.exists(state_path):
        try:
            state["groups"] = json.load(open(state_path))["groups"]  # history kept; a re-post replaces one row
        except (ValueError, KeyError):
            os.remove(lock)
            print(f"State file {state_path} is unreadable; not sending. Restore or inspect it first.")
            return 2
    # An `unconfirmed` row blocks the group whatever the text now says (editing a typo must not
    # bypass it); a `sent` row blocks only the identical text.
    skip_names = {norm(r["name"]) for r in state["groups"]
                  if r["status"] == "unconfirmed" or (r["status"] == "sent" and r.get("blurb_hash") == digest)}
    failures = 0
    # Chats already posted to with this exact text, in earlier runs too: two config rows that
    # resolve to one chat must never post twice, even across a rerun.
    # Also across slugs: a rescheduled event (new slug) with identical text must not post again.
    sent_chat_ids = set()
    state_dir = os.path.dirname(state_path)
    for fname in os.listdir(state_dir):
        if fname.endswith(".groups.json"):
            try:
                other = json.load(open(os.path.join(state_dir, fname)))
            except ValueError:
                continue
            if other.get("type") == a.type:
                sent_chat_ids |= {r["chatID"] for r in other.get("groups", [])
                                  if r.get("chatID") and (r.get("status") == "unconfirmed" or (
                                      r.get("status") == "sent" and r.get("blurb_hash") == digest))}
    try:
        for g in eligible:
            if norm(g["name"]) in skip_names:
                prior = next(r for r in state["groups"] if norm(r["name"]) == norm(g["name"]))
                print(f"{g['name']}: already {prior['status']} with this exact text; not repeating")
                failures += prior["status"] == "unconfirmed"  # still needs the founder to read that chat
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
                state["groups"] = [r for r in state["groups"] if norm(r["name"]) != norm(g["name"])] + [row]
                write_state(state_path, state)
                status, mid = send_one(chat, text, poster, probe)
                row.update(status=status, sent_message_id=mid, posted_at=now() if status != "failed" else None)
                if status in ("sent", "unconfirmed"):
                    sent_chat_ids.add(chat["id"])
                print(f"{g['name']}: {status}" + ("  (read the chat before any retry)" if status == "unconfirmed" else ""))
            failures += row["status"] != "sent"
            state["groups"] = [r for r in state["groups"] if norm(r["name"]) != norm(g["name"])] + [row]
            state["updated_at"] = now()
            write_state(state_path, state)
            time.sleep(15)
    finally:
        os.remove(lock)
    sent = sum(1 for r in state["groups"] if r["status"] == "sent")
    print(f"DONE: {sent} sent in state, {failures} need the founder")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
