#!/usr/bin/env python3
"""Read-only checks on event group chats through the Beeper local API.

  group-check.py preflight <type>   identity + moderation signals; checks lid, API and token first
  group-check.py recheck <slug>     are this event's sent posts still there?

Chats are found BY NAME (beeper_api.find_chat): stored chat IDs are never trusted, because Beeper
renumbers them across updates. A final CONTROL line proves the lookup path works, so a run where
every group fails cannot be mistaken for a real verdict about the groups.

Exit: 0 clean, 1 something needs the founder, 3 Beeper unreachable, 4 lid closed, 5 token invalid.
Sends nothing.
"""
import re, sys
from beeper_api import config, ensure_environment, find_chat, messages, norm


def preflight(type_name):
    cfg = config()
    types = cfg["types"]
    entry = next(t for t in types if t["type"] == type_name) if isinstance(types, list) else types[type_name]
    blocked = {norm(d["name"]) for d in entry.get("do_not_post", [])}
    flagged = 0
    for g in entry["groups"]:
        if g.get("status") == "declined":
            continue
        name = g.get("verified_name") or g["name"]
        chat, note = find_chat(name, g["platform"], "group")
        ok = chat is not None and chat.get("type") == "group" and norm(name) not in blocked
        if not ok:
            print(f"{g['name']}: IDENTITY FAILED ({note if chat is None else 'blocked or not a group'})")
            flagged = 1
            continue
        items = messages(chat["id"])
        deleted = [m for m in items if m.get("isDeleted")]
        bot = [m for m in items if re.search(r"\b(banned|anti.?spam|no (ads|promo))\b", m.get("text") or "", re.I)]
        by = sorted({m.get("senderName") or "?" for m in deleted})
        print(f"{g['name']}: OK; read {len(items)}; deleted {len(deleted)} {by if by else ''}; moderation words {len(bot)}")
        flagged += bool(deleted) or bool(bot)
    sc = cfg["self_chat"]
    control, note = find_chat(sc["name"], sc["platform"], "single")
    print(f"CONTROL: self_chat {sc['name']!r} {'resolves' if control else 'DOES NOT RESOLVE (' + note + ')'}")
    return 1 if flagged or not control else 0


def recheck(slug):
    import json, os
    path = os.path.expanduser(f"~/.private/event-state/{slug}.groups.json")
    flagged = 0
    for g in json.load(open(path))["groups"]:
        if g["status"] != "sent":
            continue
        chat, note = find_chat(g["name"], g["platform"], "group")
        if chat is None:
            print(f"{g['name']}: chat not found ({note}), unknown")
            continue
        hit = [m for m in messages(chat["id"]) if m.get("id") == g.get("sent_message_id")]
        if not hit:
            print(f"{g['name']}: not in the messages read, unknown")
        elif hit[0].get("isDeleted"):
            print(f"{g['name']}: DELETED")
            flagged = 1
        else:
            print(f"{g['name']}: still there")
    return flagged


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("preflight", "recheck"):
        sys.exit(__doc__)
    ensure_environment()
    sys.exit(preflight(sys.argv[2]) if sys.argv[1] == "preflight" else recheck(sys.argv[2]))
