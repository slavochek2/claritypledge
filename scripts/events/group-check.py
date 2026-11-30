#!/usr/bin/env python3
"""Read-only checks on event group chats through the Beeper local API.

  group-check.py preflight <type>   identity + moderation signals; checks lid, API and token first
  group-check.py recheck <slug>     are this event's sent posts still there?

Chats are found BY NAME (beeper_api.find_chat): stored chat IDs are never trusted, because Beeper
renumbers them across updates. A final CONTROL line proves the lookup path works, so a run where
every group fails cannot be mistaken for a real verdict about the groups. A failed read of a
chat's messages is a flag, never "0 messages, fine".

Exit: 0 clean, 1 something needs the founder, 3 Beeper unreachable, 4 lid closed or unreadable,
5 token invalid. Sends nothing.
"""
import json, os, re, sys
from beeper_api import config, ensure_environment, find_chat, messages, norm


def preflight(type_name):
    cfg = config()
    types = cfg["types"]
    entry = next((t for t in types if t["type"] == type_name), None) if isinstance(types, list) else types.get(type_name)
    if entry is None:
        print(f"unknown event type {type_name!r} in the config")
        return 2
    blocked_names = {norm(d["name"]) for d in entry.get("do_not_post", []) if d.get("name")}
    blocked_ids = {d["chatID"] for d in entry.get("do_not_post", []) if d.get("chatID")}
    flagged = 0
    for g in entry["groups"]:
        if g.get("status") == "declined":
            continue
        name = g.get("verified_name")
        if not name:
            print(f"{g['name']}: IDENTITY FAILED (no verified_name in the config)")
            flagged = 1
            continue
        chat, note = find_chat(name, g["platform"], "group")
        if chat is None:
            print(f"{g['name']}: IDENTITY FAILED ({note})")
            flagged = 1
            continue
        if {norm(g["name"]), norm(name), norm(chat.get("title"))} & blocked_names or chat["id"] in blocked_ids:
            print(f"{g['name']}: BLOCKED (matches do_not_post)")
            flagged = 1
            continue
        items = messages(chat["id"])
        if items is None:
            print(f"{g['name']}: OK identity but MESSAGES UNREADABLE, treat as unverified")
            flagged = 1
            continue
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
    path = os.path.expanduser(f"~/.private/event-state/{slug}.groups.json")
    flagged = 0
    for g in json.load(open(path))["groups"]:
        if g["status"] != "sent":
            continue
        name = g.get("verified_name") or g["name"]
        chat, note = find_chat(name, g["platform"], "group")
        if chat is None:
            print(f"{g['name']}: chat not found ({note}), UNKNOWN")
            flagged = 1
            continue
        items = messages(chat["id"])
        if items is None:
            print(f"{g['name']}: messages unreadable, UNKNOWN")
            flagged = 1
            continue
        if not g.get("sent_message_id"):
            print(f"{g['name']}: no message id recorded, UNKNOWN")
            flagged = 1
            continue
        hit = [m for m in items if m.get("id") == g["sent_message_id"]]
        if not hit:
            print(f"{g['name']}: not in the messages read, unknown (scrolled out, not proof it survived)")
            flagged = 1  # no evidence either way is not "clean"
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
