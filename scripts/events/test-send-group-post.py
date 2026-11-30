#!/usr/bin/env python3
"""Hermetic test of send-group-post.py against a stub Beeper server. Sends nothing real.

  python3 scripts/events/test-send-group-post.py     exit 0 only if every case passes

Each case that guards a failure was found by an adversarial review on 2026-11-28; the stub makes
the failing input reachable (a message that never lands, an old message with the same text, a
blocked alias, a second language, a duplicate chat). Read-only except for a temp HOME.
"""
import importlib.util, json, os, sys, tempfile, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
import datetime


def NOW():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

TEXT = "Hello! I'd like to invite you to a morning hike this Sunday, December 6.\n\nRSVP: example.test/hike?d=261206"
CHATS = {  # title -> (id, accountID, type)
    "En Group": ("!en:b", "whatsapp.1", "group"), "Ru Group": ("!ru:b", "whatsapp.1", "group"),
    "Blocked Group": ("!bl:b", "whatsapp.1", "group"), "Shared": ("!sh:b", "whatsapp.1", "group"),
    "Me": ("!me:b", "whatsapp.1", "single"),
}
STATE = {"msgs": {}, "posts": [], "mode": "deliver", "read_fail": False}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Length", str(len(data))); self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path in ("/v1/info", "/v1/accounts"):
            return self.send(200, {})
        if u.path == "/v1/chats/search":
            q = urllib.parse.parse_qs(u.query)
            title, kind = q["query"][0], q["type"][0]
            items = [{"id": i, "title": t, "accountID": a, "type": ty} for t, (i, a, ty) in CHATS.items()
                     if t == title and ty == kind]
            return self.send(200, {"items": items})
        if u.path.startswith("/v1/chats/") and u.path.endswith("/messages"):
            if STATE["read_fail"]:
                return self.send(500, {})
            cid = urllib.parse.unquote(u.path.split("/")[3])
            return self.send(200, {"items": STATE["msgs"].get(cid, [])})
        self.send(404, {})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); body = self.rfile.read(n)
        if self.path == "/v1/assets/upload":
            return self.send(200, {"uploadID": "u1"})
        cid = urllib.parse.unquote(self.path.split("/")[3])
        STATE["posts"].append(cid)
        if STATE["mode"] in ("deliver", "deliver_old", "deliver_split"):
            import html as _h, re as _re
            raw = json.loads(body)["text"]
            # Real Beeper returns HTML: paragraphs, <br>, escaped ampersands, links wrapped in <a>
            text = "<p>" + _re.sub(r"(https?://\S+|\b[\w.-]+\.test/\S+)", lambda m: f'<a href="x">{m.group(0)}</a>',
                                   _h.escape(raw, quote=False)).replace("\n\n", "</p>\n<p>").replace("\n", "<br>") + "</p>"
            if STATE["mode"] == "deliver_split":  # an inline tag inside a word must not break the match
                text = text.replace("morning", "mor<b>ning</b>")
            # deliver_old: the post "succeeds" but only a message from long ago is visible (backfill)
            ts = "2026-11-01T00:00:00Z" if STATE["mode"] == "deliver_old" else NOW()
            STATE["msgs"].setdefault(cid, []).append({"id": f"m{len(STATE['posts'])}", "isSender": True,
                                                      "text": text, "timestamp": ts})
            return self.send(200, {})
        if STATE["mode"] == "prefix_only":  # POST 200, but what lands shares only the first line
            first = json.loads(body)["text"].splitlines()[0]
            STATE["msgs"].setdefault(cid, []).append({"id": "pfx", "isSender": True,
                                                      "text": first + "\nsomething else entirely",
                                                      "timestamp": NOW()})
            return self.send(200, {})
        if STATE["mode"] == "drop_other_lands":  # POST fails, but someone else posts the same text meanwhile
            STATE["msgs"].setdefault(cid, []).append({"id": "other", "isSender": True, "text": TEXT,
                                                      "timestamp": NOW()})
        self.send(500, {})  # mode "drop": the send fails and nothing lands


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


def main():
    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    os.environ["BEEPER_BASE"] = f"http://127.0.0.1:{srv.server_port}"
    os.environ["BEEPER_TOKEN"] = "test-token"
    tmp = tempfile.mkdtemp()
    os.environ["HOME"] = tmp
    poster = os.path.join(tmp, "p.jpg"); open(poster, "wb").write(b"\xff\xd8\xff" + b"0" * 2000)
    textfile = os.path.join(tmp, "t.txt"); open(textfile, "w").write(TEXT)
    groups = [
        {"name": "En Group", "verified_name": "En Group", "platform": "whatsapp", "lang": "en"},
        {"name": "Ru Group", "verified_name": "Ru Group", "platform": "whatsapp", "lang": "ru"},
        {"name": "Alias", "verified_name": "Blocked Group", "platform": "whatsapp", "lang": "en"},
        {"name": "Shared A", "verified_name": "Shared", "platform": "whatsapp", "lang": "en"},
        {"name": "Shared B", "verified_name": "Shared", "platform": "whatsapp", "lang": "en"},
    ]
    cfg = {"types": [{"type": "hike", "groups": groups,
                      "do_not_post": [{"name": "Blocked Group", "chatID": "x"}]}],
           "self_chat": {"name": "Me", "platform": "whatsapp"}}
    cfgfile = os.path.join(tmp, "cfg.json"); json.dump(cfg, open(cfgfile, "w"))
    os.environ["EVENT_CHANNELS_FILE"] = cfgfile

    import beeper_api, time
    beeper_api.lid_state = lambda: "open"  # the laptop lid is a real-world input the test cannot move
    time.sleep = lambda s: None
    sender = load("sender", "send-group-post.py")

    fails = []
    def check(label, cond):
        print(("PASS " if cond else "FAIL ") + label)
        if not cond: fails.append(label)

    def run(slug, *extra, same_text=None, keep_state=False):
        STATE["posts"].clear()
        sd = os.path.join(tmp, ".private/event-state")
        if not keep_state and os.path.isdir(sd):  # cases are isolated unless they test persistence
            for f in os.listdir(sd):
                if f.endswith(".groups.json"):
                    os.remove(os.path.join(sd, f))
        # a distinct text (hash) per case keeps the cross-slug duplicate guard from linking cases
        open(textfile, "w").write(same_text or TEXT + "\n" + slug)
        sys.argv = ["x", slug, "hike", "--text-file", textfile, "--poster", poster, *extra]
        return sender.main()

    # 1 known-good: delivers to en groups only; blocked alias and duplicate chat skipped
    rc = run("s1")
    posted = sorted(STATE["posts"])
    check("good run sends to En Group and Shared once, nothing else", posted == ["!en:b", "!sh:b"])
    check("blocked alias and duplicate chat make the run exit 1 (skipped rows)", rc == 1)
    check("Ru group got nothing from an en run (language isolation)", "!ru:b" not in posted)
    check("blocked chat got nothing", "!bl:b" not in posted)
    st = json.load(open(os.path.join(tmp, ".private/event-state/s1.groups.json")))
    check("state rows: two sent", sorted(r["name"] for r in st["groups"] if r["status"] == "sent") == ["En Group", "Shared A"])
    # rerun is idempotent
    run("s1", keep_state=True)
    check("rerun with same text posts nothing", STATE["posts"] == [])

    # 2 known-bad: an OLD message with the same text must not confirm a send that fails
    STATE["msgs"] = {"!en:b": [{"id": "old", "isSender": True, "text": TEXT, "timestamp": "2026-11-01T00:00:00Z"}]}
    STATE["mode"] = "drop"
    rc = run("s2", "--only", "En Group")
    st = json.load(open(os.path.join(tmp, ".private/event-state/s2.groups.json")))
    check("failed send with an old identical message is NOT marked sent", st["groups"][0]["status"] == "unconfirmed" and rc == 1)
    STATE["mode"] = "deliver"
    rc = run("s2", "--only", "En Group", keep_state=True)
    check("an unconfirmed group is never retried automatically", STATE["posts"] == [])
    check("rerunning an unconfirmed group still exits 1 (needs the founder)", rc == 1)

    # 2b POST fails but an unrelated message with the same text appears: not a confirmation
    STATE["msgs"] = {}; STATE["mode"] = "drop_other_lands"
    rc = run("s2b", "--only", "En Group")
    st = json.load(open(os.path.join(tmp, ".private/event-state/s2b.groups.json")))
    check("failed POST + unrelated identical message is NOT 'sent'", st["groups"][0]["status"] == "unconfirmed" and rc == 1)
    STATE["mode"] = "deliver"

    # 2a2 editing the copy after an unconfirmed send must not bypass the block
    STATE["msgs"] = {}; STATE["mode"] = "drop"
    run("s2f", "--only", "En Group")
    STATE["mode"] = "deliver"
    run("s2f", "--only", "En Group", keep_state=True, same_text=TEXT + "\nfixed a typo")
    check("edited text after an unconfirmed send is still blocked", STATE["posts"] == [])

    # 2a3 POST 200 but only an unrelated message sharing the first line lands: not a confirmation
    STATE["msgs"] = {}; STATE["mode"] = "prefix_only"
    rc = run("s2g", "--only", "En Group")
    st = json.load(open(os.path.join(tmp, ".private/event-state/s2g.groups.json")))
    check("message sharing only the first line does not confirm", st["groups"][0]["status"] == "unconfirmed")
    STATE["mode"] = "deliver"

    # 2a4 Cyrillic copy with a channel-tagged link is accepted by the verification marker
    ru = "Привет! Приглашаем вас на утреннюю прогулку в это воскресенье.\n\nRSVP: example.test/hike?d=261206&utm_source=whatsapp"
    check("Cyrillic text yields a verification marker", sender.distinctive(ru)[0].startswith("Привет"))

    # 2c cross-slug: same type, chat and text under a new slug posts nothing
    STATE["msgs"] = {}
    run("s2c1", "--only", "En Group", same_text=TEXT + "\nresched")
    first = list(STATE["posts"])
    run("s2c2", "--only", "En Group", keep_state=True, same_text=TEXT + "\nresched")
    check("same text, new slug: no second post to the same chat", first == ["!en:b"] and STATE["posts"] == [])

    # 2d a group with status excluded is never sent to
    cfg["types"][0]["groups"][0]["status"] = "excluded"; json.dump(cfg, open(cfgfile, "w"))
    STATE["msgs"] = {}
    run("s2d", "--only", "Shared A") if False else run("s2d")
    check("excluded group receives nothing", "!en:b" not in STATE["posts"])
    cfg["types"][0]["groups"][0].pop("status"); json.dump(cfg, open(cfgfile, "w"))

    # 2d2 an OLD message that appears after a 200 POST must not confirm (backfill after a reconnect)
    STATE["msgs"] = {}; STATE["mode"] = "deliver_old"
    run("s2h", "--only", "En Group")
    st = json.load(open(os.path.join(tmp, ".private/event-state/s2h.groups.json")))
    check("a 200 POST plus only an old message is unconfirmed, not sent", st["groups"][0]["status"] == "unconfirmed")

    # 2d3 an inline tag inside a word must not make a real delivery read as unconfirmed
    STATE["msgs"] = {}; STATE["mode"] = "deliver_split"
    run("s2i", "--only", "En Group")
    st = json.load(open(os.path.join(tmp, ".private/event-state/s2i.groups.json")))
    check("inline tag splitting a word still confirms", st["groups"][0]["status"] == "sent")
    STATE["mode"] = "deliver"

    # 2d4 a do_not_post entry WITHOUT a chatID must not block every group (None poisoning)
    cfg["types"][0]["do_not_post"].append({"name": "Someone Else"}); json.dump(cfg, open(cfgfile, "w"))
    STATE["msgs"] = {}
    run("s2j", "--only", "En Group")
    check("do_not_post without chatID does not block unrelated groups", STATE["posts"] == ["!en:b"])
    cfg["types"][0]["do_not_post"].pop(); json.dump(cfg, open(cfgfile, "w"))

    # 2d5 a corrupt state file of the same type stops the run and leaves NO stranded lock
    sd = os.path.join(tmp, ".private/event-state")
    for bad in ("null", "[]", '{"type": "hike", "groups": null}', "{truncated"):
        open(os.path.join(sd, "corrupt.groups.json"), "w").write(bad)
        rc = run("s2k", "--only", "En Group", keep_state=True)
        check(f"corrupt history {bad!r} stops the run (exit 2), no post, no stranded lock",
              rc == 2 and STATE["posts"] == [] and not os.path.exists(os.path.join(sd, ".send-hike.lock")))
    os.remove(os.path.join(sd, "corrupt.groups.json"))

    # 2d6 cross-slug dedupe by NAME when the chat id changed after a renumbering
    STATE["msgs"] = {}
    run("s2l1", "--only", "En Group", same_text=TEXT + "\nrenumbered")
    CHATS["En Group"] = ("!en:new", "whatsapp.1", "group")
    run("s2l2", "--only", "En Group", keep_state=True, same_text=TEXT + "\nrenumbered")
    CHATS["En Group"] = ("!en:b", "whatsapp.1", "group")
    check("renumbered chat under a new slug is still not posted twice", STATE["posts"] == [])

    # 2d7 renaming the config alias (verified_name unchanged) must not bypass the history
    STATE["msgs"] = {}
    run("s2m1", "--only", "En Group", same_text=TEXT + "\nalias")
    grp = next(g for g in cfg["types"][0]["groups"] if g["name"] == "En Group")
    grp["name"] = "En Renamed"; json.dump(cfg, open(cfgfile, "w"))
    run("s2m2", "--only", "En Renamed", keep_state=True, same_text=TEXT + "\nalias")
    grp["name"] = "En Group"; json.dump(cfg, open(cfgfile, "w"))
    check("alias rename plus new slug is still not posted twice", STATE["posts"] == [])

    # 2e a STALE lock also stops the run (no check-then-unlink takeover)
    stale = os.path.join(tmp, ".private/event-state/.send-hike.lock")
    os.makedirs(os.path.dirname(stale), exist_ok=True); open(stale, "w").write("x")
    os.utime(stale, (1, 1))
    check("a stale lock stops the run too", run("s2e") == 2 and STATE["posts"] == [])
    os.remove(stale)  # the test planted it; the sender rightly never removes a lock it does not own

    # 3 unreadable chat before sending: nothing is sent
    STATE["msgs"] = {}; STATE["read_fail"] = True
    rc = run("s3", "--only", "En Group")
    STATE["read_fail"] = False
    check("unreadable messages: no POST made, exit 1", STATE["posts"] == [] and rc == 1)

    # 4 input errors
    check("--only with an unknown name exits 2", run("s4", "--only", "Typo") == 2)
    check("--lang with no groups exits 2", run("s4", "--lang", "de") == 2)
    lock = os.path.join(tmp, ".private/event-state/.send-hike.lock")
    os.makedirs(os.path.dirname(lock), exist_ok=True); open(lock, "w").write("x")
    check("a fresh lock blocks the run (exit 2, nothing posted)", run("s5") == 2 and STATE["posts"] == [])

    # 5 probe goes to the self chat only
    STATE["msgs"] = {}
    rc = run("s6", "--probe-only")
    check("probe-only posts to the self chat only", STATE["posts"] == ["!me:b"] and rc == 0)

    # 6 group-check helpers: a failed read is None, never []
    STATE["read_fail"] = True
    check("messages() returns None on a failed read", beeper_api.messages("!en:b") is None)
    STATE["read_fail"] = False
    # 7 token invalid / lid states fail closed
    check("lid 'unknown' is treated as closed (exit 4)", _exit_code(lambda: (setattr(beeper_api, "lid_state", lambda: "unknown"), beeper_api.ensure_environment())) == 4)

    print(f"\n{len(fails)} failed" if fails else "\nall passed")
    return 1 if fails else 0


def _exit_code(fn):
    try:
        fn()
    except SystemExit as e:
        return e.code
    return None


if __name__ == "__main__":
    sys.exit(main())
