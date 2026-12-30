#!/usr/bin/env bash
# test-p1766-stop-rule.sh — review rounds stop by evidence (features/p1766_*).
# RECEIPT_UNDER_TEST names another copy of the script, to prove this suite fails on pre-P1766 code.
set -eu
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
unset DSH_SESSION_ID DSH_PROFILE CODEX_THREAD_ID CODEX_SANDBOX REVIEW_RECEIPT_NOW
unset REVIEW_PLAN_CODEX_BUDGET_BIN
export REVIEW_PLAN_CODEX_BUDGET=ok   # P1808: never read the live run ledger
SRC="$(cd "$(dirname "$0")/.." && pwd)"
export RR="${RECEIPT_UNDER_TEST:-$SRC/scripts/review_receipt.py}" YIELD="$SRC/scripts/review_yield_report.py"
exec python3 - <<'PY'
import json, os, shutil, subprocess, sys, tempfile, time
RR, YIELD = os.environ["RR"], os.environ["YIELD"]
ok = bad = 0
def check(name, cond, detail=""):
    global ok, bad
    if cond: ok += 1; print("ok  ", name)
    else: bad += 1; print("FAIL", name, "--", str(detail)[:400].replace("\n", " / "))
WHY = "reproduced with a failing test in the fixture"
tmps = []

class Repo:
    def __init__(self):
        self.top = os.path.realpath(tempfile.mkdtemp(prefix="p1766-")); tmps.append(self.top)
        self.out = os.path.join(self.top, ".git", "scratch")
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.email", "t@example.invalid"); self.git("config", "user.name", "t")
        os.makedirs(self.out)
        for f in ("src/a.ts", "src/b.ts", "src/shared.ts", "docs/guide.md", "features/p1_x.md", "CLAUDE.md",
                  ".claude/skills/x.md", "scripts/x-gate.sh"):
            self.put(f, "one\n")
        self.git("add", "src", "docs", "features", "CLAUDE.md", ".claude", "scripts"); self.git("commit", "-qm", "x")
        self.n, self.sess, self.seen = 0, "s1", {}
        self.prompt = os.path.join(self.out, "prompt.txt"); open(self.prompt, "w").write("p")
    def git(self, *a): subprocess.run(["git", "-C", self.top, *a], check=True, capture_output=True)
    def put(self, f, text):
        p = os.path.join(self.top, f); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "w").write(text)
    def edit(self, f):
        self.n += 1; self.put(f, "edit %d\n" % self.n)
    def run(self, *a, now=None):
        env = dict(os.environ, CLAUDE_CODE_SESSION_ID=self.sess)
        if now: env["REVIEW_RECEIPT_NOW"] = now
        return subprocess.run([sys.executable, RR, *a], cwd=self.top, env=env, capture_output=True, text=True)
    def snap(self, *files, flags=(), now=None):
        r = self.run("snapshot", *flags, "--", *files, now=now); self.last = r
        return r.stdout.strip()
    def ev(self, vendor):
        self.n += 1; p = os.path.join(self.out, "%s%d.out" % (vendor, self.n))
        open(p, "w").write("ASK-MODEL: vendor=%s requested=m served=m verified=served effort=low exit=0\n%d\n" % (vendor, self.n))
        return p
    def tally(self, snap, defects=(), gemini=True, codex=True, kind="finish", now=None, glm=False):
        ev = [self.ev(v) for v, on in (("gemini", gemini), ("openrouter", glm), ("codex", codex)) if on]
        self.lastev = ev
        a = ["tally", "--snapshot", snap, "--kind", kind, "--prompt-file", self.prompt,
             "--reviewer", "gemini=" + ("ok" if gemini else "missing (quota)"), "--reviewer", "glm=" + ("ok" if glm else "skipped (test)"),
             "--reviewer", "codex=" + ("ok" if codex else "missing (quota)"),
             "--reviewer", "opus=" + ("ok" if not (gemini or codex) else "not triggered")]
        if ev: a += ["--evidence", *ev]
        if defects:
            self.n += 1; p = os.path.join(self.out, "d%d.json" % self.n); json.dump(list(defects), open(p, "w"))
            a += ["--defects", p]
        else: a += ["--no-defects"]
        return self.run(*a, now=now)
    def write(self, snap, ev=None): return self.run("write", "--snapshot", snap, "--evidence", *(ev or self.lastev))
    def round(self, files, defects=(), **k):
        s = self.snap(*files)
        if not s: raise AssertionError("snapshot refused: " + self.last.stderr)
        t = self.tally(s, defects, **k)
        if t.returncode: raise AssertionError("tally refused: " + t.stderr)
        self.t = t
        self.seen[s] = [l.split()[1] for l in t.stdout.splitlines() if l.startswith("HIGH ")]
        return s
    def ids(self, snap):
        return self.seen.get(snap, [])
    def resolve(self, snap, as_, idx=0, how=WHY, edit=True):
        if as_ == "fixed" and edit: self.git("commit", "-q", "--allow-empty", "-m", "fix")
        return self.run("resolve", "--snapshot", snap, "--id", self.ids(snap)[idx], "--as", as_, "--how", how)
    def snaps(self):
        d = os.path.join(self.top, ".git", ".review-snapshots")
        return sorted(f for f in os.listdir(d) if f.endswith(".json")) if os.path.isdir(d) else []

def D(file, sev="HIGH", state="verified", by="gemini", why=WHY, **k):
    d = dict(summary=k.pop("summary", "bug in " + file), file=file, line=None, state=state, raised_by={by: sev}, **k)
    if why: d["why"] = why
    return d
def verdict(t):
    v = [l for l in t.stdout.splitlines() if l.startswith("VERDICT: ")]
    return v[-1].split()[1] if v else None
def section(fn):
    try: fn()
    except Exception as e: check(fn.__name__ + " ran", False, "%s: %s" % (type(e).__name__, e))
A = "src/a.ts"

def two_clean():
    r = Repo(); s1 = r.round([A]); check("one clean round: CONTINUE", verdict(r.t) == "CONTINUE", r.t.stdout)
    w = r.write(s1); check("one clean round: write refused", w.returncode == 1 and "two clean" in w.stderr, w.stderr + w.stdout)
    e1 = r.lastev
    s2 = r.round([A]); check("two clean rounds: FINISH", verdict(r.t) == "FINISH", r.t.stdout)
    w = r.write(s1, e1); check("an older clean round cannot authorise write", w.returncode == 1 and "newer" in w.stderr, w.stderr + w.stdout)
    w = r.write(s2); check("two clean rounds: write works", w.returncode == 0, w.stderr)
    check("receipt covers the file", r.run("check", A).returncode == 0)
    check("writing the same finished round again is harmless", r.write(s2).returncode == 0)
    r.edit(A); s3 = r.round([A]); w = r.write(s3)
    check("after a receipt, one new clean round is refused again", w.returncode == 1 and "two clean" in w.stderr, w.stderr + w.stdout)
    r.round([A]); check("...and two finish it, with no flag", verdict(r.t) == "FINISH")

def why_needed():
    r = Repo()
    for label, d in (("verified", D(A, why=None)), ("unverified", D(A, state="unverified", why=None)),
                     ("dropped", D(A, state="dropped", why=None)), ("lowered", D(A, why=None, severity="MEDIUM")),
                     ("short", D(A, why="no"))):
        s = r.snap(A); t = r.tally(s, [d]); check("HIGH without why refused: " + label, t.returncode == 1 and "why" in t.stderr, t.stderr + t.stdout)
        check("...accepted with why: " + label, r.tally(s, [dict(d, why=WHY)]).returncode == 0)
    s = r.snap(A); check("MEDIUM needs no why", r.tally(s, [D(A, sev="MEDIUM", why=None)]).returncode == 0)

def what_counts():
    for label, files, d, want in (
            ("verified HIGH", [A], D(A), "CONTINUE"),
            ("unverified HIGH, ordinary file", [A], D(A, state="unverified"), "FINISH"),
            ("unverified HIGH, Tier 3 file", ["scripts/x-gate.sh"], D("scripts/x-gate.sh", state="unverified"), "CONTINUE"),
            ("unverified HIGH, Tier 3 path written with ..", ["scripts/x-gate.sh"], D("./src/../scripts/x-gate.sh", state="unverified"), "CONTINUE"),
            ("lowered HIGH", [A], D(A, severity="MEDIUM"), "FINISH"),
            ("dropped HIGH", [A], D(A, state="dropped"), "FINISH"),
            ("HIGH in a .md doc in the snapshot", [A, "docs/guide.md"], D("docs/guide.md"), "FINISH"),
            ("HIGH in a .md doc not in the snapshot", [A], D("docs/guide.md"), "CONTINUE"),
            ("HIGH in CLAUDE.md", [A, "CLAUDE.md"], D("CLAUDE.md"), "CONTINUE"),
            ("HIGH in a .claude skill", [A, ".claude/skills/x.md"], D(".claude/skills/x.md"), "CONTINUE"),
            ("HIGH in a code file not in the snapshot", [A], D("src/b.ts"), "CONTINUE"),
            ("HIGH given by absolute path", [A], "abs", "CONTINUE")):
        r = Repo(); r.round(files)
        if d == "abs": d = D(os.path.join(r.top, A))
        s = r.round(files, [d]); check("%s: %s" % (label, want), verdict(r.t) == want, r.t.stdout)
        w = r.write(s); check("...write agrees", (w.returncode == 0) == (want == "FINISH"), w.stderr + w.stdout)

def open_bugs():
    r = Repo(); s1 = r.round([A], [D(A)]); t1 = r.t
    r.round([A]); s3 = r.round([A])
    check("re-reviewing the same bytes does not close a HIGH", verdict(r.t) == "CONTINUE", r.t.stdout)
    w = r.write(s3); check("write refused while open, names the id", w.returncode == 1 and "open" in w.stderr, w.stderr + w.stdout)
    x = r.resolve(s1, "fixed", how="short"); check("resolve needs real text", x.returncode == 2, x.stderr)
    x = r.run("resolve", "--snapshot", s1, "--id", "nope", "--as", "fixed", "--how", WHY); check("resolve refuses an unknown id", x.returncode == 1)
    x = r.resolve(s1, "fixed"); check("resolve fixed closes it", x.returncode == 0 and verdict(x) == "FINISH", x.stdout + x.stderr)
    w = r.write(s3); check("write works after resolve", w.returncode == 0, w.stderr)
    r = Repo(); r.round([A]); s = r.round([A], [D(A)]); x = r.resolve(s, "fixed")
    check("fixed does not clean its own round", verdict(x) == "CONTINUE", x.stdout)
    x = r.resolve(s, "disproved"); check("disproved cleans its round", verdict(x) == "FINISH", x.stdout)
    w = r.write(s); check("...and write works", w.returncode == 0, w.stderr)
    r = Repo(); s = r.round([A, "src/b.ts"], [D("src/b.ts")]); r.git("rm", "-q", "-f", "src/b.ts")
    x = r.resolve(s, "fixed", how="the file was removed, nothing uses it", edit=False); check("removing the file counts as a fix", x.returncode == 0, x.stderr)
    r.round([A, "src/b.ts"]); s = r.round([A, "src/b.ts"]); w = r.write(s)
    check("a removed file can be resolved and finished", w.returncode == 0, w.stderr)
    r = Repo(); s = r.round([A], [D(A)]); os.makedirs(os.path.join(r.top, ".git"), exist_ok=True)
    open(os.path.join(r.top, ".git", ".review-resolutions"), "a").write("{broken\n")
    r.round([A]); s3 = r.round([A]); check("a broken resolution line never closes a HIGH", r.write(s3).returncode == 1)

def wrong_rounds():
    r = Repo(); r.round([A]); s = r.snap(A); r.tally(s, kind="spec"); w = r.write(s)
    check("a spec tally cannot finish code", w.returncode == 1, w.stderr + w.stdout)
    r = Repo(); s = r.snap(A); r.tally(s, kind="spec"); r.round([A]); check("a spec round is not a clean round of a code job", verdict(r.t) == "CONTINUE", r.t.stdout)
    r = Repo(); s1 = r.round([A], [D("src/b.ts")]); t1 = r.t; r.round([A]); r.round([A])
    check("a HIGH outside the snapshot that raised it stays open", verdict(r.t) == "CONTINUE" and "src/b.ts" in r.t.stdout, r.t.stdout)
    check("...until resolved", verdict(r.resolve(s1, "fixed")) == "FINISH")
    r = Repo(); r.round([A, "src/shared.ts"]); s = r.round(["src/shared.ts", "src/b.ts"]); w = r.write(s)
    check("a borrowed round lacking a file does not count", w.returncode == 1 and "src/b.ts" in w.stderr, w.stderr + w.stdout)
    r = Repo(); r.round([A]); r.sess = "s2"; r.git("checkout", "-q", "-b", "other"); s = r.round([A])
    check("a new session and branch keep the rounds", verdict(r.t) == "FINISH", r.t.stdout)
    r = Repo(); r.round([A], [D(A)]); r.sess = "s2"; r.round([A]); r.round([A])
    check("a new session does not drop an open HIGH", verdict(r.t) == "CONTINUE", r.t.stdout)
    r = Repo(); r.round([A, "src/b.ts"], [D("src/b.ts")]); r.round([A]); s = r.round([A])
    check("a HIGH on a file left out blocks nothing else", r.write(s).returncode == 0)
    check("...but the file it names has no receipt", r.run("check", "src/b.ts").returncode == 1)
    r = Repo(); r.round([A], [D(A)]); s = r.snap(A); r.run("tally", "--abandoned", s, "--reason", "taken by mistake")
    r.round([A]); check("an abandoned round is not clean", verdict(r.t) == "CONTINUE", r.t.stdout)

def forgotten_bugs():
    B = "src/b.ts"
    r = Repo(); r.round([A, B], [D(B)]); r.round([A]); s = r.round([A]); w = r.write(s)
    check("A can finish alone while B is broken", w.returncode == 0, w.stderr)
    r.round([A, B]); s = r.round([A, B]); w = r.write(s)
    check("...but B's bug is not forgotten", w.returncode == 1 and "open" in w.stderr and B in w.stderr, w.stderr)
    r = Repo(); s1 = r.round([A], [D(B)]); r.round([B]); s = r.round([B]); w = r.write(s)
    check("a bug in B raised while reviewing A blocks B", w.returncode == 1 and B in w.stderr, w.stderr)
    r.resolve(s1, "fixed"); w = r.write(s); check("...until resolved", w.returncode == 0, w.stderr)
    r, q = Repo(), Repo(); fa, fb = os.path.join(r.top, A), os.path.join(q.top, B)
    s = r.snap(fa, fb); t = r.tally(s, [D(fb)]); r.seen[s] = [l.split()[1] for l in t.stdout.splitlines() if l.startswith("HIGH ")]
    q.round([B]); s2 = q.round([B]); w = q.write(s2)
    check("a round over two repos is seen from both", w.returncode == 1 and "open" in w.stderr, w.stderr)
    x = r.resolve(s, "fixed"); w = q.write(s2); check("...and its bug can be resolved", x.returncode == 0 and w.returncode == 0, x.stderr + w.stderr)
    r = Repo(); s1 = r.round([A], [D(A)]); r.round([A]); r.round([A, B]); x = r.resolve(s1, "fixed")
    check("resolve never says FINISH for a file only one round held", verdict(x) == "CONTINUE" and B in x.stdout, x.stdout)

    rv = {"gemini": "ok", "glm": "skipped (test)", "codex": "ok", "opus": "not triggered"}
    def late(r, s, ev, d):
        p = os.path.join(r.out, "late.json"); json.dump([d], open(p, "w"))
        return r.run("tally", "--snapshot", s, "--kind", "finish", "--prompt-file", r.prompt,
                     *sum([["--reviewer", k + "=" + v] for k, v in rv.items()], []), "--evidence", *ev, "--defects", p)
    r = Repo(); r.round([A]); s = r.snap(A); r.tally(s, codex=False); g = r.lastev; r.write(s, g)
    t = late(r, s, g + [r.ev("codex")], D(A, by="codex")); check("a late HIGH after the receipt is named", "open serious bug" in t.stdout, t.stdout + t.stderr)
    check("...the file is unreviewed again", r.run("check", A).returncode == 1)
    w = r.write(s, g); check("...writing again is refused", w.returncode == 1 and "open" in w.stderr, w.stderr)
    r.round([A]); s = r.round([A]); w = r.write(s); check("...and the next job too", w.returncode == 1 and "open" in w.stderr, w.stderr)
    r = Repo(); s = r.snap(A); t = r.tally(s, [D(A)], codex=False); g = r.lastev; r.seen[s] = [l.split()[1] for l in t.stdout.splitlines() if l.startswith("HIGH ")]
    r.resolve(s, "disproved"); t = late(r, s, g + [r.ev("codex")], dict(D(A), raised_by={"gemini": "HIGH", "codex": "HIGH"}))
    check("a disproved bug a second reviewer raises is open again", t.returncode == 0 and "open serious bug" in t.stdout, t.stdout + t.stderr)
    x = r.resolve(s, "disproved"); r.round([A]); check("...until disproved again", verdict(r.t) == "FINISH", r.t.stdout)
    r = Repo(); s1 = r.snap(A); s2 = r.snap(A); ev = [r.ev("gemini"), r.ev("codex")]
    for s in (s1, s2):
        t = r.run("tally", "--snapshot", s, "--kind", "finish", "--prompt-file", r.prompt, *sum([["--reviewer", k + "=" + v] for k, v in rv.items()], []), "--evidence", *ev, "--no-defects")
    w = r.write(s2, ev); check("one review is never two clean rounds", w.returncode == 1 and "review once more" in w.stderr, w.stderr + t.stderr)
    s = r.round([A]); check("...and one more real round finishes it", r.write(s).returncode == 0)
    r = Repo(); same = lambda: [r.ev(v) for v in ("gemini", "codex")]
    for _ in range(2):
        s = r.snap(A); ev = same()
        for p in ev: t = open(p).readline(); open(p, "w").write(t + "No findings.\n")
        t = r.run("tally", "--snapshot", s, "--kind", "finish", "--prompt-file", r.prompt, *sum([["--reviewer", k + "=" + v] for k, v in rv.items()], []), "--evidence", *ev, "--no-defects")
    check("two real reviews with the same words finish", r.write(s, ev).returncode == 0, t.stdout + t.stderr)

    r = Repo(); r.round([A]); s = r.snap(A); r.tally(s, codex=False); g = r.lastev; r.write(s, g); c = r.ev("codex")
    t = late(r, s, g + [c], D(A, by="codex")); r.seen[s] = [l.split()[1] for l in t.stdout.splitlines() if l.startswith("HIGH ")]
    x = r.resolve(s, "fixed"); w = r.write(s, g + [c]); check("a late bug called fixed needs new rounds", x.returncode == 0 and w.returncode == 1 and r.run("check", A).returncode == 1, w.stderr)
    r.round([A]); s = r.round([A]); check("...and two new ones do it", r.write(s).returncode == 0)
    r = Repo(); r.round([B]); s = r.round([B]); r.write(s); r.round([A]); s = r.snap(A); r.tally(s, codex=False); g = r.lastev; r.write(s, g)
    late(r, s, g + [r.ev("codex")], D(B, by="codex")); check("a late bug in another file takes that file's receipt back", r.run("check", B).returncode == 1)
    r = Repo(); r.round([A, B]); s = r.snap(A, B); r.tally(s, codex=False); g = r.lastev; r.write(s, g); r.edit(A); r.round([A])
    late(r, s, g + [r.ev("codex")], D(B, by="codex")); check("...also when a newer round left it out", r.run("check", B).returncode == 1)
    r = Repo(); r.round([A]); s = r.snap(A); t = r.tally(s, codex=False); g = r.lastev; r.write(s, g); c = r.ev("codex")
    t = late(r, s, g + [c], D(A, by="codex")); r.seen[s] = [l.split()[1] for l in t.stdout.splitlines() if l.startswith("HIGH ")]
    r.resolve(s, "disproved"); w = r.write(s, g + [c]); check("a disproved late bug needs two new rounds too", w.returncode == 1 and "new snapshot" in w.stderr, w.stderr)
    r.round([A]); s = r.round([A]); check("...which finish it", r.write(s).returncode == 0 and r.run("check", A).returncode == 0)

def small_faults():
    r, q, B = Repo(), Repo(), "src/b.ts"; fa, fb = os.path.join(r.top, A), os.path.join(q.top, B)
    s = r.snap(fa, fb); r.tally(s, [D(fa), D(fb)]); w = r.run("waive", "--reason", "founder: accept both", "--", fa, fb)
    for _ in range(2): s = r.snap(fa, fb); r.tally(s)
    w = r.write(s); check("one waiver over two repos covers both", w.returncode == 0, w.stderr)
    r = Repo(); s = r.round([A], [D(A)]); x = r.resolve(s, "fixed", edit=False)
    r2, q2 = Repo(), Repo(); q2.git("commit", "-q", "--allow-empty", "-m", "other"); f1, f2 = os.path.join(r2.top, A), os.path.join(q2.top, A); s2 = r2.snap(f1, f2); t2 = r2.tally(s2, [D(f1)])
    r2.seen[s2] = [l.split()[1] for l in t2.stdout.splitlines() if l.startswith("HIGH ")]; y = r2.resolve(s2, "fixed", edit=False)
    check("...also over two repos at different commits", y.returncode == 1, y.stdout)
    check("fixed is refused when nothing changed", x.returncode == 1 and "nothing changed" in x.stderr, x.stderr)
    r.edit(A); x = r.resolve(s, "fixed", edit=False); check("...and accepted after an edit", x.returncode == 0, x.stderr)
    r, q, B = Repo(), Repo(), "src/b.ts"; s = r.snap(os.path.join(r.top, A), os.path.join(q.top, B)); r.tally(s); q.sess = "s2"
    q.round([B]); s = q.round([B]); os.chmod(os.path.join(r.top, ".git", ".review-tallies"), 0); w = q.write(s)
    os.chmod(os.path.join(r.top, ".git", ".review-tallies"), 0o600)
    check("an unreadable store of the other repo never finishes", w.returncode == 1 and "unreadable" in w.stderr, w.stderr)
    r = Repo()
    for _ in range(9): r.round([A], [D(A)])
    r.round([B], [D(A)]); r.round([B]); r.run("waive", "--reason", "founder: accept it", "--", B); r.round([A], [D(A)])
    r.snap(A); check("another job's waiver does not lift this job's hold", r.last.returncode == 3, r.last.stderr)
    r = Repo()
    for _ in range(9): r.round([A], [D(A)])
    for _ in range(10): r.round([B], [D(B)])
    s = r.snap(B, flags=("--after-hold", "founder: keep going, it matters")); r.tally(s, [D(A)]); r.round([A], [D(A)])
    r.snap(A); check("another job's held answer does not lift this job's hold", r.last.returncode == 3, r.last.stderr)
    r = Repo(); r.round([A]); r.round([A]); r.round([B], [D(A)]); r.run("waive", "--reason", "founder: accept it", "--", B)
    r.round([A]); check("...nor hide its bug", verdict(r.t) == "CONTINUE" and "open" in r.t.stdout, r.t.stdout)
    r = Repo(); r.round([B], [D(A, sev="LOW")]); r.round([A]); s = r.round([A]); check("a LOW named in another job changes nothing", r.write(s).returncode == 0)
    for f in ("scripts/x-gate.sh:12", "`scripts/x-gate.sh`", "scripts/x-gate.sh:12-14", "`scripts/x-gate.sh`:12", "`scripts/x-gate.sh:12`", "scripts/x-gate.sh#L12", "scripts/x-gate.sh:12,14"):
        r = Repo(); G = "scripts/x-gate.sh"; r.round([G]); r.round([G], [D(f, state="unverified")]); check("Tier 3 path written as " + f, verdict(r.t) == "CONTINUE", r.t.stdout)
    r = Repo(); s0 = r.round(["src/b.ts"], [D(A), D("src/shared.ts", summary="other")]); ids = r.ids(s0); r.resolve(s0, "disproved", idx=0); r.round([A]); s = r.round([A])
    w = r.write(s); check("another job's bug in a third file does not block this one", w.returncode == 0, w.stderr)
    r = Repo(); s = r.round([A], [D(A)]); r.edit(A); f = os.path.join(r.top, ".git", ".review-resolutions"); open(f, "w").close(); os.chmod(f, 0)
    x = r.resolve(s, "fixed", edit=False); os.chmod(f, 0o600); check("an unwritable resolution store refuses cleanly", x.returncode == 1 and "REFUSED" in x.stderr and "Traceback" not in x.stderr, x.stderr)
    r = Repo(); r.round([A]); s = r.round([A]); open(os.path.join(r.top, ".git", ".review-receipts"), "ab").write(b'null\n[]\n3\n{"waived":"founder","files":1}\n{"files":[1]}\n\xff\xfe\n')
    w = r.write(s); check("bad receipt lines never block", w.returncode == 0, w.stderr)
    r = Repo(); s = r.snap(A); p = os.path.join(r.out, "f.json"); json.dump([D(A, by="codex")], open(p, "w")); fr = r.ev("codex")
    text = open(fr).read().replace("exit=0", "exit=3"); open(fr, "w").write(text)
    t = r.run("tally", "--snapshot", s, "--kind", "finish", "--prompt-file", r.prompt, "--reviewer", "gemini=ok", "--reviewer", "glm=skipped (test)",
              "--reviewer", "codex=failed (exit 3)", "--reviewer", "opus=not triggered", "--evidence", r.ev("gemini"), "--failed-run", fr, "--defects", p)
    check("a HIGH from a run that then failed counts", t.returncode == 0 and verdict(t) == "CONTINUE" and "open" in t.stdout, t.stdout + t.stderr)
    r = Repo(); r.round([A]); s = r.round([A]); r.write(s); p = os.path.join(r.top, ".git", ".review-receipts")
    n = len(open(p).readlines()); w = r.write(s); check("writing again adds no second receipt", w.returncode == 0 and len(open(p).readlines()) == n, w.stderr)
    r = Repo(); r.round([A]); r.run("waive", "--reason", "founder: accept it", "--", A); r.round([A]); r.round([A])
    check("rounds right after a waiver count", verdict(r.t) == "FINISH", r.t.stdout)
    r = Repo()
    for _ in range(10): r.round([A], [D(A)])
    s = r.snap(A, flags=("--after-hold", "founder: keep going, it matters")); r.run("tally", "--abandoned", s, "--reason", "taken by mistake")
    s = r.snap(A); check("an abandoned held answer gives no free budget", r.last.returncode == 3 and not s, r.last.stderr)

def waivers():
    r = Repo(); r.round([A], [D(A)]); w = r.run("waive", "--reason", "founder: accept it", "--", A)
    check("a founder waiver ends the job", w.returncode == 0, w.stderr)
    r.round([A]); check("...so one clean round after it is not enough", verdict(r.t) == "CONTINUE", r.t.stdout)
    s = r.round([A]); check("...and the waived bug no longer blocks", r.write(s).returncode == 0)
    r = Repo(); r.round([A], [D(A)]); r.sess = "s2"; r.run("waive", "--reason", "founder: accept it", "--", A)
    r.round([A]); s = r.round([A]); check("a waiver given in another session counts too", r.write(s).returncode == 0)
    r = Repo(); r.round([A]); r.run("waive", "--reason", "founder: accept it", "--", A)
    r.round([A]); check("a clean round from before a waiver is not one of the two", verdict(r.t) == "CONTINUE", r.t.stdout)
    r = Repo(); b = "src/b.ts"; r.round([A, b], [D(A), D(b)]); r.run("waive", "--reason", "founder: accept it", "--", A)
    r.round([A, b]); s = r.round([A, b]); w = r.write(s)
    check("waiving one file keeps the other file's bug open", w.returncode == 1 and b in w.stderr and A not in w.stderr, w.stderr)
    r = Repo(); r.round([A]); s = r.round([A]); d = os.path.join(r.top, ".git", ".review-snapshots", s.split("/")[-1])
    os.chmod(os.path.join(r.top, ".git", ".review-tallies"), 0)
    w = r.write(s); os.chmod(os.path.join(r.top, ".git", ".review-tallies"), 0o600)
    check("an unreadable tally store never finishes a job", w.returncode == 1, w.stderr)

def prose():
    r = Repo(); f = "features/p1_x.md"
    for i in range(12):
        s = r.snap(f); 
        if not s: break
        t = r.tally(s, [D(f, why=None)], kind="spec")
    check("a spec-only snapshot is never stopped", s and t.returncode == 0, r.last.stderr)
    w = r.write(s); check("...and writes after one round as before", w.returncode == 0, w.stderr)
    r = Repo(); r.round([A, "docs/guide.md"]); r.edit("docs/guide.md"); r.round([A])
    check("prose may leave later rounds", verdict(r.t) == "FINISH", r.t.stdout)

def notice():
    r = Repo()
    for i in range(2): s = r.round([A], [D(A)])
    check("two rounds in a row: no notice", "three rounds" not in r.t.stdout)
    s = r.round([A], [D(A)]); check("three rounds in a row: notice", "three rounds" in r.t.stdout and A in r.t.stdout, r.t.stdout)
    check("...blocks nothing", bool(r.snap(A)))

def limit():
    r = Repo()
    for i in range(10): s = r.round([A], [D(A, summary="bug %d" % i)])
    check("round 10 not clean: HOLD", verdict(r.t) == "HOLD", r.t.stdout)
    before = r.snaps(); out = r.snap(A)
    check("held: exit 3, empty stdout, nothing written", r.last.returncode == 3 and out == "" and r.snaps() == before, r.last.stderr)
    check("held: says cut or delay", "cut" in r.last.stderr and "delay" in r.last.stderr, r.last.stderr)
    r.sess = "s2"; r.snap(A); check("held: a new session is held too", r.last.returncode == 3)
    r.sess = "s1"
    r.snap(A, flags=["--after-hold", "short"]); check("short held answer: exit 2", r.last.returncode == 2)
    r.snap(A, flags=["--continued-to", "15"]); check("--continued-to: exit 2, names the new flag", r.last.returncode == 2 and "--after-hold" in r.last.stderr, r.last.stderr)
    s = r.snap(A, flags=["--after-hold", "founder: cut the tab rule from this job"])
    check("held answer lifts it", r.last.returncode == 0 and s, r.last.stderr)
    r.t = r.tally(s, [D(A, summary="after")])
    for i in range(8): r.round([A], [D(A, summary="more %d" % i)])
    check("...for a fresh budget", verdict(r.t) == "CONTINUE", r.t.stdout)
    r.round([A], [D(A, summary="tenth")]); check("...of ten", verdict(r.t) == "HOLD", r.t.stdout)
    r = Repo(); ss = []
    for i in range(9): ss.append((r.round([A], [D(A, summary="bug %d" % i)]), r.t))
    for s, t in ss: r.t = t; r.resolve(s, "fixed")
    r.round([A]); check("round 10 clean and nothing open is not held", verdict(r.t) == "CONTINUE", r.t.stdout)
    s = r.round([A]); check("...and round 11 clean finishes", verdict(r.t) == "FINISH" and r.write(s).returncode == 0, r.t.stdout)
    r = Repo(); r.round([A]); r.snap(A, flags=["--after-hold", "founder: cut the tab rule from this job"])
    check("--after-hold when not held resets nothing", "not held" in r.last.stderr, r.last.stderr)
    r = Repo(); r.round([A], [D(A)]); s = r.snap(A, flags=("--after-hold", "founder: not needed yet at all")); r.tally(s, [D(A)])
    for _ in range(8): r.round([A], [D(A)])
    check("...and gives no extra rounds", not r.snap(A) and r.last.returncode == 3, r.last.stderr)

def incomplete():
    r = Repo(); r.round([A]); s = r.snap(A); t = r.tally(s, gemini=False, codex=False)
    check("no Gemini or Codex: INCOMPLETE", verdict(t) == "INCOMPLETE", t.stdout + t.stderr)
    r.round([A]); check("INCOMPLETE is skipped, not clean or dirty", verdict(r.t) == "FINISH", r.t.stdout)
    r = Repo()
    for i in range(12): s = r.snap(A); t = r.tally(s, gemini=False, codex=False)
    check("INCOMPLETE is not counted toward the limit", verdict(t) == "INCOMPLETE" and bool(r.snap(A)), t.stdout)
    r = Repo(); r.round([A]); s = r.snap(A)
    t = r.tally(s, [D(A, by="opus")], gemini=False, codex=False)
    check("INCOMPLETE with a counted HIGH is dirty", verdict(t) == "CONTINUE", t.stdout + t.stderr)
    r = Repo(); r.round([A], codex=False); s = r.round([A], codex=False); check("Gemini only may finish", r.write(s).returncode == 0)
    r = Repo(); s = r.snap(A); r.tally(s); later = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 8 * 86400))
    s = r.snap(A, now=later); r.t = r.tally(s, now=later); check("a week's pause keeps the rounds", verdict(r.t) == "FINISH", r.t.stdout)
    r = Repo(); s = r.snap(A); r.tally(s); late = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 31 * 86400))
    s = r.snap(A, now=late); check("over 30 days old: no longer counted", verdict(r.tally(s, now=late)) == "CONTINUE")
    r = Repo(); r.round([A]); r.round([A]); s = r.snap(A); t = r.tally(s, gemini=False, codex=False)
    check("an INCOMPLETE last round does not finish the job", verdict(t) == "INCOMPLETE", t.stdout)

def plan():
    r = Repo(); s = r.round([A], codex=False)
    p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--json", "--", A)
    check("freshness adds Codex after a round without it", "codex" in json.loads(p.stdout)["run"], p.stdout + p.stderr)
    s = r.round([A]); p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--json", "--", A)
    check("...and not after a round that had it", "codex" not in json.loads(p.stdout)["run"], p.stdout)
    # P1808: the budget applies after the P1766 promotion.
    r = Repo(); s = r.round([A], codex=False)
    p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--codex-budget", "week-full", "--json", "--", A)
    d = json.loads(p.stdout)
    check("week-full removes a promoted Codex", "codex" not in d["run"] and d["non_run_outcomes"].get("codex") == "skipped (codex weekly budget)", p.stdout + p.stderr)
    p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--codex-budget", "day-full", "--json", "--", A)
    d = json.loads(p.stdout)
    check("day-full keeps a promoted Codex after a Gemini-only round", "glm" not in d["run"] and "codex" in d["run"], p.stdout + p.stderr)
    r = Repo(); s = r.round([A], codex=False, glm=True)
    p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--codex-budget", "day-full", "--json", "--", A)
    d = json.loads(p.stdout)
    check("day-full drops a promoted Codex after a round GLM reviewed", d["run"] == ["gemini"] and d["non_run_outcomes"].get("codex") == "skipped (codex daily budget)", p.stdout + p.stderr)
    p = r.run("plan", "--kind", "finish", "--round", "freshness", "--after", s, "--builder", "claude", "--codex-budget", "ok", "--json", "--", A)
    check("...and the promotion itself still fires on ok", "codex" in json.loads(p.stdout)["run"], p.stdout + p.stderr)

def end_to_end():
    r = Repo(); s1 = r.round([A], [D(A)]); r.edit(A); x = r.resolve(s1, "fixed"); check("e2e: resolve", x.returncode == 0, x.stderr)
    r.round([A], [D(A, sev="MEDIUM", why=None)]); check("e2e: clean with a MEDIUM continues", verdict(r.t) == "CONTINUE")
    r.edit(A); s3 = r.round([A]); check("e2e: FINISH", verdict(r.t) == "FINISH", r.t.stdout)
    r.edit(A); w = r.write(s3); check("e2e: an edit after review still voids it", w.returncode == 1 and "changed since" in w.stderr, w.stderr)
    s4 = r.round([A]); check("e2e: write", r.write(s4).returncode == 0)
    y = subprocess.run([sys.executable, YIELD, "--tallies", os.path.join(r.top, ".git", ".review-tallies")], cwd=r.top, capture_output=True, text=True)
    check("yield report has the stop-rule section", "Stop rule (P1766)" in y.stdout and "finished 1" in y.stdout, y.stdout[-600:] + y.stderr)
    r = Repo(); r.round([A], [D(A, severity="MEDIUM", why="nobody can reach this in normal use")])
    y = subprocess.run([sys.executable, YIELD, "--tallies", os.path.join(r.top, ".git", ".review-tallies")], cwd=r.top, capture_output=True, text=True)
    check("yield report lists a lowered HIGH with its reason", "nobody can reach this in normal use" in y.stdout, y.stdout[-600:])

def borrowed():
    """P1984: a review done in another worktree counts here, until a serious bug is found in that content."""
    def pair():
        r = Repo(); other = os.path.join(r.top, ".git", "scratch", "w"); r.git("worktree", "add", "-q", other, "-b", "w")
        r.git("worktree", "add", "-q", other + "3", "-b", "third")
        return r, r.top, other
    def reviewed(r, top):
        r.top = top; r.round([A]); return r.write(r.round([A])).returncode == 0
    def passes(r, top):
        r.top = top; return r.run("check", A).returncode == 0
    r, home, other = pair(); check("borrow: reviewed in the other worktree", reviewed(r, other))
    check("borrow: the same file here needs no review", passes(r, home))
    s = r.round([A], [D(A)]); check("borrow: a serious bug found here takes the pass back", not passes(r, home) and "REOPENED" in r.t.stdout, r.t.stdout)
    check("...and the receipt it was borrowed from, which covers the same bytes", not passes(r, other))
    r.top = home; r.put(A, "fixed\n"); r.resolve(s, "fixed"); r.round([A]); check("the fix is reviewed here", r.write(r.round([A])).returncode == 0)
    r.top = other; r.put(A, "fixed\n"); check("...the worktree whose receipt was taken back needs its own review", not passes(r, other))
    r.top = other + "3"; r.put(A, "fixed\n"); check("...and a third one borrows the reviewed fix", passes(r, r.top))
    r, home, other = pair(); r.top = home; r.round([A], [D(A)]); check("borrow: reviewed clean elsewhere after the bug was found here", reviewed(r, other))
    check("...is not borrowed here while the bug is open", not passes(r, home))
    r, home, other = pair(); reviewed(r, other)
    r.top = home; r.edit(A); r.round([A], [D(A)])
    check("borrow: a bug in other content here leaves the review there alone", "REOPENED" not in r.t.stdout and passes(r, other), r.t.stdout)
    r.top = home; r.put(A, "one\n"); check("...but putting the reviewed content back does not dodge it here", not passes(r, home))
    r, home, other = pair(); r.put("src/b.ts", "b"); r.top = home; r.round(["src/b.ts"], [D(A)])
    check("a bug named in a file the round did not hold ends borrowing here", reviewed(r, other) and not passes(r, home))
    r.top = home; r.round(["src/b.ts"], [D(A)]); check("...but says nothing about the content reviewed elsewhere", passes(r, other))
    r, home, other = pair(); r.top = home; s = r.snap(A); r.put(A, "fixed\n"); r.tally(s, [D(A)]); r.put(A, "one\n")
    check("the bad content is the one the round read, not the fix made before the tally", reviewed(r, other) and not passes(r, home))
    r, home, other = pair(); r.top = home; s = r.snap(A); r.put(A, "fixed\n"); r.tally(s, [D(A)]); r.top = other; r.put(A, "fixed\n")
    check("...the checkout with the open bug does not borrow the fix", reviewed(r, other) and not passes(r, home))
    r.top = other + "3"; r.put(A, "fixed\n"); check("...and a third one does", passes(r, r.top))
    r, home, other = pair(); reviewed(r, other); r.top = home; os.remove(os.path.join(home, A)); r.round(["src/b.ts"], [D(A)]); r.put(A, "one\n")
    check("a bug in a file deleted before the tally still ends borrowing here", not passes(r, home))
    r, home, other = pair(); reviewed(r, home); r.top = home; r.edit(A); r.round([A], [D(A)])
    check("a receipt taken back over newer content is not lent either", not passes(r, other))

for fn in (two_clean, why_needed, what_counts, open_bugs, wrong_rounds, forgotten_bugs, small_faults, waivers, borrowed, prose, notice, limit, incomplete, plan, end_to_end): section(fn)
for t in tmps: shutil.rmtree(t, ignore_errors=True)
print("=== Results: %d passed, %d failed ===" % (ok, bad))
sys.exit(1 if bad else 0)
PY
