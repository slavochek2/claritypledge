#!/usr/bin/env python3
"""The only way an event post reaches a group chat. Never send by hand or through the MCP tool.

  send-group-post.py <slug> <type> --text-file F [--poster P] [--only NAME ...] [--probe-only]

Runs the founder's typed approval, it never asks for it: the approval gate (copy shown, group
count typed) belongs to the promote-groups skill and happens BEFORE this is called.

Order of checks, each a hard stop: lid open, Beeper API up, token valid, poster is a real JPEG,
no other run holds the lock. Then per group: find the chat BY NAME (stored chat IDs are never
trusted), assert group + platform + exact title + not in do_not_post, skip if this exact text was
already sent, upload the poster, send, read the chat back for the text, write the state row.

  --probe-only   send to the self-chat only (the founder's copy review), touch no group, no state
  --only NAME    restrict to these group names (exact config name), for retrying a failed group

Exit: 0 all done, 1 a group failed or needs the founder, 2 bad input or a lock is held,
3 Beeper unreachable, 4 lid closed, 5 token invalid.
"""
import argparse, datetime, hashlib, json, os, sys, time
from beeper_api import call, config, ensure_environment, find_chat, messages, norm


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def distinctive(text):
    """A plain-ASCII chunk of the text with no markup characters, to find the post again."""
    for line in text.splitlines():
        ascii_line = "".join(ch for ch in line if ord(ch) < 128).strip()
        if len(ascii_line) >= 25 and not any(c in ascii_line for c in "&<>'\""):
            return ascii_line[:40].strip()
    sys.exit("text has no 25-character plain line to verify against; refusing to send")


def check_poster(path):
    if not os.path.isfile(path) or os.path.getsize(path) < 1000:
        sys.exit(f"poster missing or empty: {path}")
    if open(path, "rb").read(3) != b"\xff\xd8\xff":
        sys.exit(f"poster is not a JPEG: {path}")


def send_one(chat, text, poster, probe):
    """Upload + send + read back. Returns (status, message_id)."""
    st, up = call("/v1/assets/upload", "POST", file=poster)
    upload_id = (up or {}).get("uploadID")
    if st != 200 or not upload_id:
        return "failed: upload", None
    st, res = call(f"/v1/chats/{chat['id']}/messages", "POST",
                   body={"text": text, "attachment": {"uploadID": upload_id, "mimeType": "image/jpeg", "type": "image"}})
    time.sleep(8)
    hit = [m for m in messages(chat["id"]) if m.get("isSender") and probe in (m.get("text") or "")]
    if not hit:
        # Never resend blind: the send may have landed despite the error.
        return f"NOT CONFIRMED (send HTTP {st}); read the chat before any retry", None
    hit.sort(key=lambda m: m.get("timestamp", ""))
    return "sent", hit[-1].get("id")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("slug"); ap.add_argument("type")
    ap.add_argument("--text-file", required=True)
    ap.add_argument("--poster")
    ap.add_argument("--only", nargs="*")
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
            sys.exit(f"self-chat {sc['name']!r} not found ({note})")
        status, mid = send_one(chat, text, poster, probe)
        print(f"PROBE to {sc['name']}: {status}")
        return 0 if status == "sent" else 1

    types = cfg["types"]
    entry = next(t for t in types if t["type"] == a.type)
    blocked = {norm(d["name"]) for d in entry.get("do_not_post", [])}
    state_path = os.path.expanduser(f"~/.private/event-state/{a.slug}.groups.json")
    lock = state_path + ".lock"
    if os.path.exists(lock) and time.time() - os.path.getmtime(lock) < 600:
        print(f"LOCK held ({lock}); another run may be in progress. Delete it if that run has ended.")
        return 2
    os.makedirs(os.path.dirname(lock), exist_ok=True)
    open(lock, "w").write(now())
    state = {"slug": a.slug, "type": a.type, "groups": [], "updated_at": now()}
    if os.path.exists(state_path):
        prev = json.load(open(state_path))
        state["groups"] = prev["groups"]  # history is kept; a re-post replaces only that group's row
    done = {norm(r["name"]) for r in state["groups"] if r["status"] == "sent" and r.get("blurb_hash") == digest}
    failures = 0
    try:
        for g in entry["groups"]:
            if g.get("status") == "declined" or norm(g["name"]) in blocked or norm(g["name"]) in done:
                continue
            if a.only and g["name"] not in a.only:
                continue
            row = {"chatID": None, "name": g["name"], "platform": g["platform"], "lang": g.get("lang", "en"),
                   "status": None, "posted_at": None, "blurb_hash": digest,
                   "verify_method": "content_confirmed", "sent_message_id": None}
            chat, note = find_chat(g.get("verified_name") or g["name"], g["platform"], "group")
            if not chat or chat.get("type") != "group":
                row["status"] = "verify_needed"
                print(f"{g['name']}: SKIPPED, identity not confirmed ({note})")
            else:
                row["chatID"] = chat["id"]
                status, mid = send_one(chat, text, poster, probe)
                row.update(status="sent" if status == "sent" else "failed", sent_message_id=mid,
                           posted_at=now() if mid else None)
                print(f"{g['name']}: {status}")
            if row["status"] != "sent":
                failures += 1
            state["groups"] = [r for r in state["groups"] if norm(r["name"]) != norm(g["name"])] + [row]
            state["updated_at"] = now()
            json.dump(state, open(state_path, "w"), ensure_ascii=False, indent=2)
            time.sleep(15)
    finally:
        os.remove(lock)
    sent = sum(1 for r in state["groups"] if r["status"] == "sent")
    print(f"DONE: {sent} sent in state, {failures} need the founder")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
