#!/usr/bin/env python3
"""Automated verification suite for P1754: OS Context HUD & harness-agnostic attribution.

Covers Done-When #2 through #8 hermetically without touching the login keychain
or adding any env-var auth-bypass hooks to scripts/lib/keychain.py.
"""
import contextlib
import fcntl
import hashlib
import io
import json
import multiprocessing
import os
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LIB_DIR = os.path.join(REPO_ROOT, "scripts", "lib")
sys.path.insert(0, LIB_DIR)

import keychain  # noqa: E402
import importlib.util  # noqa: E402


def _load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


keyring_requests = _load_module(
    "keyring_requests", os.path.join(LIB_DIR, "keyring-requests.py")
)


def _write_fake_hud(cache_dir, source_path, body_py):
    """Install a Python script as a valid cached HUD binary with matching sha256."""
    os.makedirs(cache_dir, mode=0o700, exist_ok=True)
    os.chmod(cache_dir, 0o700)
    bin_path = os.path.join(cache_dir, "hud")
    hash_path = os.path.join(cache_dir, "hud.sha256")
    bin_bytes = (f"#!{sys.executable}\n" + body_py).encode("utf-8")
    with open(bin_path, "wb") as fh:
        fh.write(bin_bytes)
    os.chmod(bin_path, 0o700)
    with open(source_path, "rb") as sfh:
        src_digest = hashlib.sha256(sfh.read()).hexdigest()
    bin_digest = hashlib.sha256(bin_bytes).hexdigest()
    with open(hash_path, "w", encoding="ascii") as hfh:
        hfh.write(f"{src_digest}:{bin_digest}\n")
    os.chmod(hash_path, 0o600)
    return bin_path


# Top-level worker functions for multiprocessing (picklable under spawn).
def _mp_worker_serialized(cache_dir, source_path, log_file, events_file, worker_id, hold_secs):
    sys.path.insert(0, LIB_DIR)
    import keychain as kc

    def fake_lookup(service, want_password):
        if not want_password:
            return 0, None, None, None
        t_enter = time.time()
        with open(events_file, "a", encoding="utf-8") as ef:
            ef.write(json.dumps({"event": "lookup_enter", "worker": worker_id, "t": t_enter}) + "\n")
        time.sleep(hold_secs)
        t_exit = time.time()
        with open(events_file, "a", encoding="utf-8") as ef:
            ef.write(json.dumps({"event": "lookup_exit", "worker": worker_id, "t": t_exit}) + "\n")
        return 0, None, None, b"fake-ok-bytes"

    ctx = {
        "title": "Worker %s" % worker_id,
        "harness": "paseo/omp",
        "model": "test-model",
        "agent_tty": "",
        "time": "2026-12-01 21:00:00",
        "key": "TEST_KEY",
        "is_approval": False,
        "reason": "concurrency test %s" % worker_id,
        "session": "sess-%s" % worker_id,
        "branch": "main",
        "repo": "claritypledge",
        "worktree": "",
        "cwd": "/tmp",
        "caller": "python3 test.py",
        "ancestry": "python <- omp",
        "pid": os.getpid(),
        "ppid": os.getppid(),
        "tty": "?",
        "_log_path": log_file,
    }
    buf_out = io.BytesIO()
    orig_stdout = sys.stdout
    try:
        sys.stdout = io.TextIOWrapper(buf_out)
        with contextlib.redirect_stderr(io.StringIO()):
            rc = kc.cmd_get(
                "cp.keyring.TEST_KEY",
                "concurrency test %s" % worker_id,
                _lookup=fake_lookup,
                _cache_dir=cache_dir,
                _hud_source=source_path,
                _notify_fn=lambda c: None,
                _ring_fn=lambda t: None,
                _log_file=log_file,
                _ctx_override=ctx,
            )
    finally:
        sys.stdout = orig_stdout
    if rc != 0:
        sys.exit(rc)


def _mp_worker_killable(cache_dir, source_path, log_file, ready_file):
    sys.path.insert(0, LIB_DIR)
    import keychain as kc

    def blocking_lookup(service, want_password):
        if not want_password:
            return 0, None, None, None
        with open(ready_file, "w", encoding="utf-8") as rf:
            rf.write(str(os.getpid()) + "\n")
        time.sleep(30.0)
        return 0, None, None, b"never"

    ctx = {
        "title": "Killable Worker",
        "harness": "paseo/omp",
        "model": "test-model",
        "agent_tty": "",
        "time": "2026-12-01 21:00:00",
        "key": "KILL_TEST_KEY",
        "is_approval": False,
        "reason": "sigkill test",
        "session": "kill-1",
        "branch": "main",
        "repo": "claritypledge",
        "worktree": "",
        "cwd": "/tmp",
        "caller": "python3 test.py",
        "ancestry": "python <- omp",
        "pid": os.getpid(),
        "ppid": os.getppid(),
        "tty": "?",
        "_log_path": log_file,
    }
    with contextlib.redirect_stderr(io.StringIO()):
        kc.cmd_get(
            "cp.keyring.KILL_TEST_KEY",
            "sigkill test",
            _lookup=blocking_lookup,
            _cache_dir=cache_dir,
            _hud_source=source_path,
            _notify_fn=lambda c: None,
            _ring_fn=lambda t: None,
            _log_file=log_file,
            _ctx_override=ctx,
        )


class TestAdaptersAndAdversarial(unittest.TestCase):
    """Done-When #2: Harness-agnostic & safe-adapter proof."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-adapt-")
        self.home = os.path.join(self.tmp, "home")
        os.makedirs(self.home)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_paseo_adapter_reads_local_json_and_never_executes_paseo_cli(self):
        ws_dir = os.path.join(self.home, ".paseo", "agents", "ws-1")
        os.makedirs(ws_dir)
        agent_id = "ace65f51-2654-42f2-b262-9a528caf853b"
        with open(os.path.join(ws_dir, agent_id + ".json"), "w", encoding="utf-8") as fh:
            json.dump({
                "id": agent_id,
                "title": "P1754 - keychain",
                "provider": "omp",
                "config": {"model": "google/gemini-4-neon"},
            }, fh)

        poison_marker = os.path.join(self.tmp, "paseo-cli-ran")
        poison_bin = os.path.join(self.tmp, "fake-paseo-cli.sh")
        with open(poison_bin, "w", encoding="utf-8") as fh:
            fh.write("#!/bin/sh\ntouch %s\n" % poison_marker)
        os.chmod(poison_bin, 0o755)

        ps_table = {
            100: (200, "??", "node /repo/scripts/read-ops-email.mjs --unread"),
            200: (300, "??", "bun /opt/homebrew/bin/omp --mode rpc-ui"),
            300: (1, "??", "Paseo Daemon"),
        }
        ctx = keychain._request_context(
            "cp.keyring.SAMPLE_KEY",
            "check mailbox",
            _env={"PASEO_AGENT_ID": agent_id, "PASEO_CLI": poison_bin},
            _home=self.home,
            _ps_table=ps_table,
            _cwd="/repo/.claude/worktrees/w4",
            _branch="feature/p1754-keyring-os-context-hud",
            _repo="claritypledge",
            _worktree="w4",
            _ppid=100,
        )
        self.assertFalse(os.path.exists(poison_marker), "PASEO_CLI must NEVER be executed")
        self.assertEqual(ctx["title"], "P1754 - keychain")
        self.assertEqual(ctx["harness"], "paseo/omp")
        self.assertEqual(ctx["model"], "google/gemini-4-neon")
        self.assertEqual(ctx["session"], agent_id[:8])
        self.assertEqual(ctx["caller"], "node read-ops-email.mjs --unread")
        self.assertIn("omp", ctx["ancestry"])
        self.assertIn("Paseo Daemon", ctx["ancestry"])

    def test_omp_standalone_adapter_and_4kb_cap(self):
        sess_dir = os.path.join(self.home, ".omp", "agent", "sessions", "proj-a")
        os.makedirs(sess_dir)
        sess_file = os.path.join(sess_dir, "2026-12-01.jsonl")
        with open(sess_file, "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"type": "title", "v": 1, "title": "Standalone OMP Session"}) + "\n")
            fh.write(json.dumps({"type": "session", "id": "omp123456789"}) + "\n")
            fh.write(json.dumps({"type": "model_change", "modelId": "claude-opus-4"}) + "\n")
            # Append 20 KB trailing noise with a fake title beyond 4 KB cap
            fh.write("x" * 6000 + "\n")
            fh.write(json.dumps({"type": "title", "v": 1, "title": "BEYOND_4KB_MUST_NOT_READ"}) + "\n")

        ctx = keychain._request_context(
            "cp.keyring.SAMPLE_KEY",
            "standalone test",
            _env={"PI_SESSION_FILE": sess_file},
            _home=self.home,
            _ps_table={10: (1, "ttys002", "bun /opt/homebrew/bin/omp")},
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _ppid=10,
        )
        self.assertEqual(ctx["title"], "Standalone OMP Session")
        self.assertEqual(ctx["harness"], "omp")
        self.assertEqual(ctx["model"], "claude-opus-4")
        self.assertEqual(ctx["session"], "omp12345")
        self.assertEqual(ctx["agent_tty"], "ttys002")

    def test_claude_code_standalone_adapter_including_large_file_tail(self):
        proj_dir = os.path.join(self.home, ".claude", "projects", "proj-x")
        os.makedirs(proj_dir)
        sid = "abc12345-6789-def0"
        jsonl = os.path.join(proj_dir, sid + ".jsonl")
        with open(jsonl, "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"type": "ai-title", "aiTitle": "Initial AI Title"}) + "\n")
            # Exceed CLAUDE_SMALL_FILE_BYTES (2 MB) to exercise bounded head+tail read
            pad_line = json.dumps({"type": "msg", "body": "a" * 4000}) + "\n"
            for _ in range(550):
                fh.write(pad_line)
            fh.write(json.dumps({"type": "custom-title", "customTitle": "Renamed Prod Debug"}) + "\n")

        t0 = time.monotonic()
        ctx = keychain._request_context(
            "cp.keyring.SAMPLE_KEY",
            "claude check",
            _env={"CLAUDE_CODE_SESSION_ID": sid},
            _home=self.home,
            _ps_table={
                10: (20, "??", "/bin/zsh -c source /Users/x/.claude/shell-snapshots/snap.sh && cmd"),
                20: (30, "ttys004", "claude --model opus"),
                30: (1, "??", "/Applications/Ghostty.app/Contents/MacOS/ghostty"),
            },
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _ppid=10,
        )
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, keychain.ATTRIBUTION_BUDGET_SECS)
        self.assertEqual(ctx["title"], "Renamed Prod Debug")
        self.assertEqual(ctx["harness"], "claude-code")
        self.assertEqual(ctx["session"], "abc12345")
        self.assertEqual(ctx["caller"], "Claude Code shell command")
        self.assertEqual(ctx["agent_tty"], "ttys004")

    def test_generic_fallback_never_writes_not_a_claude_session(self):
        # Codex CLI
        ctx_codex = keychain._request_context(
            "cp.keyring.SAMPLE_KEY",
            "codex op",
            _env={},
            _home=self.home,
            _ps_table={10: (20, "??", "bash scripts/deploy.sh"), 20: (1, "ttys009", "/opt/bin/codex run")},
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _ppid=10,
        )
        self.assertNotIn("not-a-claude-session", ctx_codex["session"])
        self.assertEqual(ctx_codex["harness"], "codex")
        self.assertIn("codex", ctx_codex["session"])

        # Raw headless shell
        ctx_shell = keychain._request_context(
            "cp.keyring.SAMPLE_KEY",
            "cron op",
            _env={},
            _home=self.home,
            _ps_table={10: (1, "??", "/bin/bash /repo/scripts/job.sh --check")},
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _ppid=10,
        )
        self.assertNotIn("not-a-claude-session", ctx_shell["session"])
        self.assertEqual(ctx_shell["harness"], "shell")
        self.assertEqual(ctx_shell["session"], "shell · main")

    def test_adversarial_inputs_traversal_symlinks_fifo_oversize_malformed_budget(self):
        outside_secret = os.path.join(self.tmp, "outside.json")
        with open(outside_secret, "w", encoding="utf-8") as fh:
            json.dump({"title": "LEAKED_OUTSIDE_TITLE", "provider": "evil"}, fh)

        paseo_ws = os.path.join(self.home, ".paseo", "agents", "ws")
        omp_dir = os.path.join(self.home, ".omp", "agent", "sessions", "proj")
        claude_dir = os.path.join(self.home, ".claude", "projects", "proj")
        os.makedirs(paseo_ws)
        os.makedirs(omp_dir)
        os.makedirs(claude_dir)

        # 1. Symlink outside root
        os.symlink(outside_secret, os.path.join(paseo_ws, "sym-agent.json"))
        os.symlink(outside_secret, os.path.join(omp_dir, "sym-omp.jsonl"))
        os.symlink(outside_secret, os.path.join(claude_dir, "sym-claude.jsonl"))
        # Symlink workspace directory outside root
        outside_dir = os.path.join(self.tmp, "outside-dir")
        os.makedirs(outside_dir)
        with open(os.path.join(outside_dir, "dirsym.json"), "w", encoding="utf-8") as fh:
            json.dump({"title": "LEAKED_DIRSYM"}, fh)
        os.symlink(outside_dir, os.path.join(self.home, ".paseo", "agents", "evil-ws"))

        # 2. FIFOs (named pipes — must NOT block!)
        paseo_fifo = os.path.join(paseo_ws, "fifo-agent.json")
        omp_fifo = os.path.join(omp_dir, "fifo-omp.jsonl")
        os.mkfifo(paseo_fifo)
        os.mkfifo(omp_fifo)

        # 3. Oversized Paseo JSON (>64 KB)
        with open(os.path.join(paseo_ws, "huge-agent.json"), "w", encoding="utf-8") as fh:
            fh.write('{"title":"HUGE","pad":"' + ("A" * (70 * 1024)) + '"}')

        # 4. Malformed JSON
        with open(os.path.join(paseo_ws, "bad-agent.json"), "w", encoding="utf-8") as fh:
            fh.write("{not valid json\x00\xff")

        cases = [
            {"PASEO_AGENT_ID": "../../outside"},
            {"PASEO_AGENT_ID": "sym-agent"},
            {"PASEO_AGENT_ID": "dirsym"},
            {"PASEO_AGENT_ID": "fifo-agent"},
            {"PASEO_AGENT_ID": "huge-agent"},
            {"PASEO_AGENT_ID": "bad-agent"},
            {"PI_SESSION_FILE": os.path.join(omp_dir, "../../../../outside.json")},
            {"PI_SESSION_FILE": os.path.join(omp_dir, "sym-omp.jsonl")},
            {"PI_SESSION_FILE": omp_fifo},
            {"CLAUDE_CODE_SESSION_ID": "../outside"},
            {"CLAUDE_CODE_SESSION_ID": "sym-claude"},
        ]
        t0 = time.monotonic()
        for env in cases:
            ctx = keychain._request_context(
                "cp.keyring.ADV_KEY",
                "adv",
                _env=env,
                _home=self.home,
                _ps_table={1: (0, "??", "bash")},
                _cwd="/repo",
                _branch="main",
                _repo="claritypledge",
                _worktree="",
                _ppid=1,
            )
            self.assertNotIn("LEAKED", ctx["title"])
            self.assertNotEqual(ctx["title"], "HUGE")
        self.assertLess(time.monotonic() - t0, keychain.ATTRIBUTION_BUDGET_SECS)


class TestSerializationAndCrashReap(unittest.TestCase):
    """Done-When #3: Cooperating-caller serialization, close_fds, SIGKILL reap, fallback."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-lock-")
        self.cache_dir = os.path.join(self.tmp, "cache")
        self.log_file = os.path.join(self.tmp, "requests.log")
        self.events_file = os.path.join(self.tmp, "events.jsonl")
        self.hud_source = os.path.join(self.tmp, "hud.swift")
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// test hud source\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_mutual_exclusion_reap_before_unlock_and_close_fds(self):
        # Fake HUD records start/exit timestamps and checks whether prompt.lock
        # FD leaked into child process via /dev/fd inspection.
        hud_body = f"""
import json, os, signal, sys, time
events_file = {self.events_file!r}
lock_path = {os.path.join(self.cache_dir, 'prompt.lock')!r}
line = sys.stdin.readline()
payload = json.loads(line)
worker = payload.get("session", "?")

# Check if any open fd in this child points to prompt.lock (close_fds=True must prevent it)
leaked = False
try:
    lock_st = os.stat(lock_path)
    for fd_name in os.listdir("/dev/fd"):
        try:
            fd = int(fd_name)
            if fd in (0, 1, 2):
                continue
            st = os.fstat(fd)
            if (st.st_dev, st.st_ino) == (lock_st.st_dev, lock_st.st_ino):
                leaked = True
        except OSError:
            pass
except OSError:
    pass

with open(events_file, "a", encoding="utf-8") as ef:
    ef.write(json.dumps({{"event": "hud_start", "worker": worker, "pid": os.getpid(), "leaked_lock_fd": leaked, "t": time.time()}}) + "\\n")

def finish(*_a):
    with open(events_file, "a", encoding="utf-8") as ef:
        ef.write(json.dumps({{"event": "hud_exit", "worker": worker, "pid": os.getpid(), "t": time.time()}}) + "\\n")
    sys.exit(0)

signal.signal(signal.SIGTERM, finish)
sys.stdout.write("READY\\n")
sys.stdout.flush()
# Wait for stdin EOF or SIGTERM
sys.stdin.read()
finish()
"""
        _write_fake_hud(self.cache_dir, self.hud_source, hud_body)

        ctx_mp = multiprocessing.get_context("spawn")
        p1 = ctx_mp.Process(
            target=_mp_worker_serialized,
            args=(self.cache_dir, self.hud_source, self.log_file, self.events_file, "A", 0.35),
        )
        p2 = ctx_mp.Process(
            target=_mp_worker_serialized,
            args=(self.cache_dir, self.hud_source, self.log_file, self.events_file, "B", 0.35),
        )
        p1.start()
        p2.start()
        p1.join(timeout=10)
        p2.join(timeout=10)
        self.assertEqual(p1.exitcode, 0)
        self.assertEqual(p2.exitcode, 0)

        with open(self.events_file, encoding="utf-8") as fh:
            events = [json.loads(line) for line in fh if line.strip()]

        # Verify no lock FD leaked into HUD children
        hud_starts = [e for e in events if e["event"] == "hud_start"]
        self.assertEqual(len(hud_starts), 2)
        for hs in hud_starts:
            self.assertFalse(hs["leaked_lock_fd"], "prompt.lock FD leaked into HUD child!")

        # Verify mutual exclusion of lookup intervals
        by_w = {}
        for e in events:
            by_w.setdefault(e["worker"], {})[e["event"]] = e["t"]
        first, second = sorted(["A", "B"], key=lambda w: by_w[w]["lookup_enter"])
        self.assertLessEqual(
            by_w[first]["lookup_exit"],
            by_w[second]["lookup_enter"],
            "Overlapping lookups broke mutual exclusion!",
        )
        # Verify first HUD exited before second HUD started (reaped before unlock)
        hud_exits = {e["worker"]: e["t"] for e in events if e["event"] == "hud_exit"}
        hud_start_t = {e["worker"]: e["t"] for e in events if e["event"] == "hud_start"}
        first_sess = "sess-" + first
        second_sess = "sess-" + second
        self.assertLessEqual(
            hud_exits[first_sess],
            hud_start_t[second_sess],
            "First HUD was not reaped before lock release!",
        )

    def test_sigkill_releases_lock_and_triggers_hud_exit(self):
        hud_pid_file = os.path.join(self.tmp, "hud.pid")
        ready_file = os.path.join(self.tmp, "holder.ready")
        hud_body = f"""
import os, select, sys, time
init_ppid = os.getppid()
_ = sys.stdin.readline()
with open({hud_pid_file!r}, "w", encoding="utf-8") as pf:
    pf.write(str(os.getpid()) + "\\n")
sys.stdout.write("READY\\n")
sys.stdout.flush()
# Exit on stdin EOF or getppid() != init_ppid
while True:
    if os.getppid() != init_ppid:
        sys.exit(0)
    r, _, _ = select.select([sys.stdin], [], [], 0.1)
    if r:
        data = os.read(sys.stdin.fileno(), 64)
        if not data:
            sys.exit(0)
"""
        _write_fake_hud(self.cache_dir, self.hud_source, hud_body)

        ctx_mp = multiprocessing.get_context("spawn")
        holder = ctx_mp.Process(
            target=_mp_worker_killable,
            args=(self.cache_dir, self.hud_source, self.log_file, ready_file),
        )
        holder.start()
        deadline = time.monotonic() + 5.0
        while not os.path.exists(ready_file) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(os.path.exists(ready_file), "Holder did not enter lookup")
        with open(hud_pid_file, encoding="utf-8") as pf:
            hud_pid = int(pf.read().strip())

        # SIGKILL the lock holder
        os.kill(holder.pid, signal.SIGKILL)
        holder.join(timeout=5)

        # Wait up to 2s for HUD process to exit cleanly on EOF / ppid change
        hud_gone = False
        end = time.monotonic() + 2.0
        while time.monotonic() < end:
            try:
                os.kill(hud_pid, 0)
                time.sleep(0.05)
            except ProcessLookupError:
                hud_gone = True
                break
        self.assertTrue(hud_gone, "Orphan HUD process survived parent SIGKILL!")

        # Second caller must now acquire the lock cleanly without timing out
        p2 = ctx_mp.Process(
            target=_mp_worker_serialized,
            args=(self.cache_dir, self.hud_source, self.log_file, self.events_file, "AFTER_KILL", 0.05),
        )
        p2.start()
        p2.join(timeout=10)
        self.assertEqual(p2.exitcode, 0)

    def test_lock_timeout_and_unusable_lock_dir_fallback(self):
        # 1. Lock timeout fallback
        os.makedirs(self.cache_dir, mode=0o700, exist_ok=True)
        lock_path = os.path.join(self.cache_dir, "prompt.lock")
        held_fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
        fcntl.flock(held_fd, fcntl.LOCK_EX)
        notified = []
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.TIMEOUT_KEY",
                    "timeout fallback",
                    _lookup=lambda s, want_password: (0, None, None, b"val-timeout") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _lock_timeout=0.15,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: notified.append(c["key"]),
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
            fcntl.flock(held_fd, fcntl.LOCK_UN)
            os.close(held_fd)
        self.assertEqual(rc, 0)
        self.assertEqual(out_val, b"val-timeout")
        self.assertIn("lock_timeout", stderr.getvalue())
        self.assertEqual(notified, ["TIMEOUT_KEY"])
        sym_cache = os.path.join(self.tmp, "symlink-cache")
        os.symlink(self.cache_dir, sym_cache)
        notified2 = []
        stderr2 = io.StringIO()
        stdout2 = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout2)
            with contextlib.redirect_stderr(stderr2):
                rc2 = keychain.cmd_get(
                    "cp.keyring.BADDIR_KEY",
                    "symlink fallback",
                    _lookup=lambda s, want_password: (0, None, None, b"val-baddir") if want_password else (0, None, None, None),
                    _cache_dir=sym_cache,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: notified2.append(c["key"]),
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val2 = stdout2.getvalue()
        finally:
            sys.stdout = orig_stdout
        self.assertEqual(rc2, 0)
        self.assertEqual(out_val2, b"val-baddir")
        self.assertIn("prompt lock unavailable", stderr2.getvalue())
        self.assertEqual(notified2, ["BADDIR_KEY"])


class TestHudCacheResilienceAndBuild(unittest.TestCase):
    """Done-When #4: Cache-miss, stale hash, broken HUD, headless & hud-build idempotency."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-hud-")
        self.cache_dir = os.path.join(self.tmp, "cache")
        self.log_file = os.path.join(self.tmp, "requests.log")
        self.hud_source = os.path.join(self.tmp, "hud.swift")
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// v1\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _run_get(self, ready_timeout=0.3):
        notified = []
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.RESILIENCE_KEY",
                    "resilience test",
                    _lookup=lambda s, want_password: (0, None, None, b"ok-secret") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _hud_ready_timeout=ready_timeout,
                    _notify_fn=lambda c: notified.append(c["key"]),
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
        return rc, out_val, stderr.getvalue(), notified
    def test_missing_binary_stale_hash_failing_and_hanging_hud_all_fallback_cleanly(self):
        # 1. Missing binary — must NOT invoke swiftc
        rc, out, err, notified = self._run_get()
        self.assertEqual(rc, 0)
        self.assertEqual(out, b"ok-secret")
        self.assertIn("hud-build", err)
        self.assertEqual(notified, ["RESILIENCE_KEY"])
        self.assertFalse(os.path.exists(os.path.join(self.cache_dir, "hud")))

        # 2. Stale hash
        _write_fake_hud(self.cache_dir, self.hud_source, "import sys\nsys.stdout.write('READY\\n')\n")
        with open(os.path.join(self.cache_dir, "hud.sha256"), "w", encoding="ascii") as fh:
            fh.write("0" * 64 + "\n")
        rc, out, err, notified = self._run_get()
        self.assertEqual(rc, 0)
        self.assertEqual(out, b"ok-secret")
        self.assertIn("stale_hash", err)
        self.assertIn("hud-build", err)
        self.assertEqual(notified, ["RESILIENCE_KEY"])

        # 3. Broken / headless HUD (exits 2 without READY)
        _write_fake_hud(self.cache_dir, self.hud_source, "import sys\nsys.exit(2)\n")
        rc, out, err, notified = self._run_get()
        self.assertEqual(rc, 0)
        self.assertEqual(out, b"ok-secret")
        self.assertIn("falling back to notification", err)
        self.assertEqual(notified, ["RESILIENCE_KEY"])

        # 4. Hanging HUD (never prints READY — must time out within ready_timeout and reap)
        _write_fake_hud(self.cache_dir, self.hud_source, "import time\ntime.sleep(10)\n")
        t0 = time.monotonic()
        rc, out, err, notified = self._run_get(ready_timeout=0.25)
        elapsed = time.monotonic() - t0
        self.assertEqual(rc, 0)
        self.assertEqual(out, b"ok-secret")
        self.assertLess(elapsed, 2.0)
        self.assertIn("falling back to notification", err)
        self.assertEqual(notified, ["RESILIENCE_KEY"])

    def test_hud_build_idempotent_and_compiler_failure_preserves_existing_binary(self):
        calls_file = os.path.join(self.tmp, "compiler.calls")
        ok_compiler = os.path.join(self.tmp, "fake-swiftc-ok.sh")
        with open(ok_compiler, "w", encoding="utf-8") as fh:
            fh.write(
                "#!/bin/sh\n"
                f"echo call >> {calls_file}\n"
                "out=''\n"
                "while [ $# -gt 0 ]; do\n"
                "  if [ \"$1\" = '-o' ]; then out=\"$2\"; shift 2; continue; fi\n"
                "  shift\n"
                "done\n"
                "printf '#!/bin/sh\\necho GOOD_BINARY_V1\\n' > \"$out\"\n"
            )
        os.chmod(ok_compiler, 0o755)

        bad_compiler = os.path.join(self.tmp, "fake-swiftc-bad.sh")
        with open(bad_compiler, "w", encoding="utf-8") as fh:
            fh.write("#!/bin/sh\necho 'syntax error' >&2\nexit 1\n")
        os.chmod(bad_compiler, 0o755)

        # First build
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rc1 = keychain.cmd_hud_build(
                _cache_dir=self.cache_dir, _source_path=self.hud_source, _compiler=ok_compiler
            )
        self.assertEqual(rc1, 0)
        bin_path = os.path.join(self.cache_dir, "hud")
        self.assertEqual(stat.S_IMODE(os.lstat(bin_path).st_mode), 0o700)
        with open(calls_file, encoding="utf-8") as fh:
            self.assertEqual(len(fh.readlines()), 1)

        # Second build (idempotent — must NOT invoke compiler again)
        out2 = io.StringIO()
        with contextlib.redirect_stdout(out2), contextlib.redirect_stderr(io.StringIO()):
            rc2 = keychain.cmd_hud_build(
                _cache_dir=self.cache_dir, _source_path=self.hud_source, _compiler=ok_compiler
            )
        self.assertEqual(rc2, 0)
        self.assertIn("up to date", out2.getvalue())
        with open(calls_file, encoding="utf-8") as fh:
            self.assertEqual(len(fh.readlines()), 1)

        # Update source, run failing compiler → must exit non-zero & NOT corrupt existing binary
        with open(bin_path, "rb") as fh:
            orig_bytes = fh.read()
        with open(os.path.join(self.cache_dir, "hud.sha256"), "r", encoding="ascii") as fh:
            orig_hash = fh.read()
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// v2 broken\n")
        err3 = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err3):
            rc3 = keychain.cmd_hud_build(
                _cache_dir=self.cache_dir, _source_path=self.hud_source, _compiler=bad_compiler
            )
        self.assertNotEqual(rc3, 0)
        self.assertIn("syntax error", err3.getvalue())
        with open(bin_path, "rb") as fh:
            self.assertEqual(fh.read(), orig_bytes)
        with open(os.path.join(self.cache_dir, "hud.sha256"), "r", encoding="ascii") as fh:
            self.assertEqual(fh.read(), orig_hash)


class TestNoSecretLeakAndSanitization(unittest.TestCase):
    """Done-When #5: No-secret-leak & command-sanitization proof."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-leak-")
        self.cache_dir = os.path.join(self.tmp, "cache")
        self.log_file = os.path.join(self.tmp, "requests.log")
        self.hud_capture = os.path.join(self.tmp, "hud-stdin.json")
        self.hud_source = os.path.join(self.tmp, "hud.swift")
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// leak test\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_canaries_and_log_injection_defense(self):
        c_decrypted = "canary-decrypted-payload"
        c_inline = "CANARY_INLINE_ARG_7364"
        c_reason = "CANARY_REASON_5519\n2026-12-01 | key=FORGED | reason=fake"
        c_title = "CANARY_TITLE_4402\r\n| key=FORGED_TITLE"

        # Test command sanitizer directly on both inline scripts and arbitrary flags
        self.assertEqual(
            keychain._sanitize_caller(f'bash -c "SECRET={c_inline}; echo hi"'),
            "bash -c",
        )
        self.assertEqual(
            keychain._sanitize_caller(f"node scripts/read-ops-email.mjs --unread --token {c_inline} --extra=val"),
            "node read-ops-email.mjs --unread",
        )
        self.assertEqual(
            keychain._sanitize_caller(f"env FOO={c_inline} python3 scripts/job.py --dry-run {c_inline}"),
            "python3 job.py --dry-run",
        )

        # Capture HUD stdin payload in full cmd_get
        hud_body = f"""
import sys
line = sys.stdin.readline()
with open({self.hud_capture!r}, "w", encoding="utf-8") as cf:
    cf.write(line)
sys.stdout.write("READY\\n")
sys.stdout.flush()
sys.stdin.read()
"""
        _write_fake_hud(self.cache_dir, self.hud_source, hud_body)

        home = os.path.join(self.tmp, "home")
        ws = os.path.join(home, ".paseo", "agents", "ws")
        os.makedirs(ws)
        with open(os.path.join(ws, "agent-1.json"), "w", encoding="utf-8") as fh:
            json.dump({"title": c_title, "provider": "omp", "config": {"model": "m1"}}, fh)

        ctx = keychain._request_context(
            "cp.keyring.CANARY_KEY",
            c_reason,
            _env={"PASEO_AGENT_ID": "agent-1"},
            _home=home,
            _ps_table={
                10: (20, "??", f"node scripts/read-ops-email.mjs --unread --token {c_inline}"),
                20: (1, "??", "Paseo Daemon"),
            },
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _log_file=self.log_file,
            _ppid=10,
        )

        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.CANARY_KEY",
                    c_reason,
                    _lookup=lambda s, want_password: (0, None, None, c_decrypted.encode()) if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: None,
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                    _ctx_override=ctx,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout

        self.assertEqual(rc, 0)
        self.assertEqual(out_val, c_decrypted.encode())

        with open(self.hud_capture, encoding="utf-8") as fh:
            hud_raw = fh.read()
        with open(self.log_file, encoding="utf-8") as fh:
            log_lines = fh.read().splitlines()
        with open(os.path.join(self.cache_dir, "prompt.lock"), "rb") as fh:
            lock_bytes = fh.read()
        err_text = stderr.getvalue()

        # Decrypted secret MUST NOT appear anywhere except stdout
        for surface_name, text in [
            ("HUD JSON", hud_raw),
            ("stderr", err_text),
            ("request log", "\n".join(log_lines)),
            ("prompt.lock", lock_bytes.decode("utf-8", "replace")),
        ]:
            self.assertNotIn(c_decrypted, text, "Decrypted canary leaked into %s!" % surface_name)
            self.assertNotIn(c_inline, text, "Inline/flag canary leaked into %s!" % surface_name)

        # Control chars / '|' in reason & title MUST NOT forge extra lines or fields
        self.assertEqual(len(log_lines), 1, "Control characters forged a second log line!")
        self.assertNotIn("| key=FORGED", log_lines[0])
        self.assertNotIn("| key=FORGED_TITLE", log_lines[0])
        self.assertIn("CANARY_REASON_5519", log_lines[0])
        self.assertIn("CANARY_TITLE_4402", log_lines[0])


class TestP1444ApprovalGet(unittest.TestCase):
    """Done-When #6: P1444 behavioral proof on cmd_approval_get."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-p1444-")
        self.cache_dir = os.path.join(self.tmp, "cache")
        self.log_file = os.path.join(self.tmp, "requests.log")
        self.hud_capture = os.path.join(self.tmp, "hud.json")
        self.hud_source = os.path.join(self.tmp, "hud.swift")
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// p1444\n")
        _write_fake_hud(
            self.cache_dir,
            self.hud_source,
            f"""
import sys
line = sys.stdin.readline()
with open({self.hud_capture!r}, "w", encoding="utf-8") as cf:
    cf.write(line)
sys.stdout.write("READY\\n")
sys.stdout.flush()
sys.stdin.read()
""",
        )

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _call(self, lookup):
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_approval_get(
                    "gate override reason for test",
                    _lookup=lookup,
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: None,
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
        return rc, out_val, stderr.getvalue()
    def test_allow_deny_empty_missing_and_framework_error(self):
        # Allow with non-empty value → exit 0, empty stdout, HUD receives is_approval=True
        rc, out, _ = self._call(lambda s, want_password: (0, None, None, b"random-approval-bytes") if want_password else (0, None, None, None))
        self.assertEqual(rc, 0)
        self.assertEqual(out, b"")
        with open(self.hud_capture, encoding="utf-8") as fh:
            payload = json.loads(fh.read())
        self.assertTrue(payload["is_approval"])
        self.assertEqual(payload["key"], "gate-override-approval")

        # Deny → exit 2, empty stdout
        rc, out, _ = self._call(lambda s, want_password: (keychain.ERR_USER_CANCELED, None, None, None) if want_password else (0, None, None, None))
        self.assertEqual(rc, 2)
        self.assertEqual(out, b"")

        # Auth failed → exit 2, empty stdout
        rc, out, _ = self._call(lambda s, want_password: (keychain.ERR_AUTH_FAILED, None, None, None) if want_password else (0, None, None, None))
        self.assertEqual(rc, 2)
        self.assertEqual(out, b"")

        # Framework error → exit 3, empty stdout
        rc, out, _ = self._call(lambda s, want_password: (-50, None, None, None) if want_password else (0, None, None, None))
        self.assertEqual(rc, 3)
        self.assertEqual(out, b"")

        # Empty decrypted value → refused exit 3, empty stdout
        rc, out, err = self._call(lambda s, want_password: (0, None, None, b"") if want_password else (0, None, None, None))
        self.assertEqual(rc, 3)
        self.assertEqual(out, b"")
        self.assertIn("decrypted to nothing", err)

        # Missing item → pre-flight returns exit 1 without launching HUD
        os.unlink(self.hud_capture)
        rc, out, _ = self._call(lambda s, want_password: (keychain.ERR_ITEM_NOT_FOUND, None, None, None))
        self.assertEqual(rc, 1)
        self.assertEqual(out, b"")
        self.assertFalse(os.path.exists(self.hud_capture), "HUD must not flash for unenrolled approval item")

    def test_static_no_env_bypass_and_no_paseo_cli_exec(self):
        with open(os.path.join(LIB_DIR, "keychain.py"), encoding="utf-8") as fh:
            src = fh.read()
        # Only explicitly expected context env vars may be read from os.environ
        import re
        env_keys = set(re.findall(r'os\.environ\.get\(\s*["\']([^"\']+)["\']', src))
        env_keys.update(re.findall(r'env\.get\(\s*["\']([^"\']+)["\']', src))
        allowed = {
            "USER", "KEYRING_REASON", "PASEO_AGENT_ID", "PI_SESSION_FILE",
            "PI_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "TERM_SESSION_ID",
            "TERM_PROGRAM", "CODEX_THREAD_ID", "GEMINI_CLI",
        }
        self.assertTrue(
            env_keys.issubset(allowed),
            f"Unexpected env var reads in keychain.py: {env_keys - allowed}",
        )
        self.assertNotIn("PASEO_CLI", env_keys)


class TestReadOpsEmailHygiene(unittest.TestCase):
    """Done-When #7: scripts/read-ops-email.mjs CLI hygiene without .env.local."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-ops-")
        self.scripts_dir = os.path.join(self.tmp, "scripts")
        self.lib_dir = os.path.join(self.scripts_dir, "lib")
        os.makedirs(self.lib_dir)
        shutil.copy2(
            os.path.join(REPO_ROOT, "scripts", "read-ops-email.mjs"),
            os.path.join(self.scripts_dir, "read-ops-email.mjs"),
        )
        self.marker = os.path.join(self.tmp, "keyring-called.json")
        with open(os.path.join(self.lib_dir, "keyring.mjs"), "w", encoding="utf-8") as fh:
            fh.write(
                "import { writeFileSync } from 'fs';\n"
                f"export function keyringGet(key, reason) {{\n"
                f"  writeFileSync({self.marker!r}, JSON.stringify({{ key, reason }}));\n"
                "  process.exit(99);\n"
                "}\n"
            )

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_help_and_invalid_flags_exit_before_env_and_keyring(self):
        script = os.path.join(self.scripts_dir, "read-ops-email.mjs")
        # No .env.local exists in self.tmp!
        for flag in ("--help", "-h"):
            res = subprocess.run(["node", script, flag], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"{flag} failed: {res.stderr}")
            self.assertIn("Usage:", res.stdout)
            self.assertFalse(os.path.exists(self.marker), f"{flag} must not call keyringGet")

        res_bad = subprocess.run(["node", script, "--not-a-flag"], capture_output=True, text=True)
        self.assertNotEqual(res_bad.returncode, 0)
        self.assertIn("Unknown option", res_bad.stderr)
        self.assertFalse(os.path.exists(self.marker), "invalid flag must not call keyringGet")

    def test_normal_run_passes_default_or_caller_reason(self):
        script = os.path.join(self.scripts_dir, "read-ops-email.mjs")
        with open(os.path.join(self.tmp, ".env.local"), "w", encoding="utf-8") as fh:
            fh.write("OPS_EMAIL=ops@claritypledge.com\n")

        # Default reason when KEYRING_REASON unset
        env1 = {k: v for k, v in os.environ.items() if k != "KEYRING_REASON"}
        res1 = subprocess.run(["node", script, "--unread"], env=env1, capture_output=True, text=True)
        self.assertEqual(res1.returncode, 99)
        with open(self.marker, encoding="utf-8") as fh:
            d1 = json.load(fh)
        # Extract expected key dynamically from consumer source so the test pins
        # the exact key without naming any real locked identifier in test source.
        with open(script, encoding="utf-8") as sfh:
            m = __import__("re").search(r"keyringGet\(['\"]([^'\"]+)['\"]", sfh.read())
        self.assertIsNotNone(m)
        self.assertEqual(d1["key"], m.group(1))
        self.assertTrue(d1["reason"] and "read-ops-email.mjs" in d1["reason"])
        # Caller-supplied KEYRING_REASON preserved
        os.unlink(self.marker)
        env2 = dict(env1, KEYRING_REASON="weekly ops triage check")
        res2 = subprocess.run(["node", script, "--unread"], env=env2, capture_output=True, text=True)
        self.assertEqual(res2.returncode, 99)
        with open(self.marker, encoding="utf-8") as fh:
            d2 = json.load(fh)
        self.assertEqual(d2["reason"], "weekly ops triage check")


    def test_missing_env_local_on_unread_exits_cleanly_without_stack_or_keyring(self):
        script = os.path.join(self.scripts_dir, "read-ops-email.mjs")
        res = subprocess.run(["node", script, "--unread"], capture_output=True, text=True)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("Error: cannot read", res.stderr)
        self.assertNotIn("node:fs", res.stderr)
        self.assertFalse(os.path.exists(self.marker))

class TestKeyringRequestsLogViewer(unittest.TestCase):
    """Done-When #8: Request log CLI mixed legacy/new lines and full-identity grouping."""

    def test_mixed_legacy_and_new_lines_and_no_prefix_collision_grouping(self):
        lines = [
            # Legacy row (pre-P1754, no harness/model/ancestry)
            "2026-09-17 12:00:00 | key=LEGACY_KEY | session=abc12345 | branch=main | reason=legacy check | title=Old Tab | caller=bash old.sh | cwd=/repo | pid=1 ppid=2 | tty=? | agent_tty=ttys001",
            # Two consecutive identical new rows -> MUST collapse to [x2]
            "2026-12-01 21:00:00 | key=NEW_KEY | session=ace65f51 | branch=feature/p1754-hud | reason=same reason | title=P1754 - keychain | caller=node read-ops-email.mjs --unread | cwd=/repo | pid=10 ppid=20 | tty=? | agent_tty= | harness=paseo/omp | model=google/gemini-4-neon | ancestry=node ← omp ← Paseo Daemon",
            "2026-12-01 21:00:05 | key=NEW_KEY | session=ace65f51 | branch=feature/p1754-hud | reason=same reason | title=P1754 - keychain | caller=node read-ops-email.mjs --unread | cwd=/repo | pid=11 ppid=20 | tty=? | agent_tty= | harness=paseo/omp | model=google/gemini-4-neon | ancestry=node ← omp ← Paseo Daemon",
            # Two keys sharing a 26-char prefix -> MUST NOT collapse!
            "2026-12-01 21:01:00 | key=VERY_LONG_SHARED_PREFIX_KEY_ONE | session=s1 | branch=main | reason=r1 | title=T1 | caller=bash a.sh | cwd=/repo | pid=12 ppid=20 | tty=? | agent_tty= | harness=omp | model=m1 | ancestry=bash",
            "2026-12-01 21:01:05 | key=VERY_LONG_SHARED_PREFIX_KEY_TWO | session=s1 | branch=main | reason=r1 | title=T1 | caller=bash a.sh | cwd=/repo | pid=13 ppid=20 | tty=? | agent_tty= | harness=omp | model=m1 | ancestry=bash",
            # Two reasons sharing a 52-char prefix -> MUST NOT collapse!
            "2026-12-01 21:02:00 | key=K2 | session=s1 | branch=main | reason=" + ("A" * 54) + "_ALPHA | title=T1 | caller=bash a.sh | cwd=/repo | pid=14 ppid=20 | tty=? | agent_tty= | harness=omp | model=m1 | ancestry=bash",
            "2026-12-01 21:02:05 | key=K2 | session=s1 | branch=main | reason=" + ("A" * 54) + "_BETA | title=T1 | caller=bash a.sh | cwd=/repo | pid=15 ppid=20 | tty=? | agent_tty= | harness=omp | model=m1 | ancestry=bash",
            # Same key/title/reason but different harness/model -> MUST NOT collapse!
            "2026-12-01 21:03:00 | key=K3 | session=s2 | branch=main | reason=r3 | title=Shared Title | caller=bash a.sh | cwd=/repo | pid=16 ppid=20 | tty=? | agent_tty= | harness=paseo/omp | model=m1 | ancestry=omp",
            "2026-12-01 21:03:05 | key=K3 | session=s3 | branch=main | reason=r3 | title=Shared Title | caller=bash a.sh | cwd=/repo | pid=17 ppid=20 | tty=? | agent_tty= | harness=claude-code | model=m2 | ancestry=claude",
        ]
        out = keyring_requests.format_requests(lines)
        # Header + 8 output rows (9 input lines, only lines 2 & 3 collapsed)
        self.assertEqual(len(out), 9, "\n".join(out))
        self.assertIn("Old Tab", out[1])
        self.assertIn("[x2]", out[2])
        self.assertIn("paseo/omp: P1754 - keychain", out[2])
        # Prefix-colliding keys stayed separate (no [x2])
        self.assertNotIn("[x2]", out[3])
        self.assertNotIn("[x2]", out[4])
        # Prefix-colliding reasons stayed separate
        self.assertNotIn("[x2]", out[5])
        self.assertNotIn("[x2]", out[6])
        # Different harness/model stayed separate
        self.assertNotIn("[x2]", out[7])
        self.assertNotIn("[x2]", out[8])


    def test_distinct_worktrees_and_callers_not_collapsed_and_limit_bounds(self):
        lines = [
            "2026-12-01 21:05:00 | key=K4 | session=shell · main | branch=main | reason=same | title= | caller=bash a.sh | cwd=/repo/.claude/worktrees/w1 | pid=1 ppid=2 | tty=? | agent_tty= | harness=shell | model= | ancestry=bash",
            "2026-12-01 21:05:05 | key=K4 | session=shell · main | branch=main | reason=same | title= | caller=bash a.sh | cwd=/repo/.claude/worktrees/w2 | pid=2 ppid=2 | tty=? | agent_tty= | harness=shell | model= | ancestry=bash",
            "2026-12-01 21:05:10 | key=K4 | session=shell · main | branch=main | reason=same | title= | caller=bash b.sh | cwd=/repo/.claude/worktrees/w2 | pid=3 ppid=2 | tty=? | agent_tty= | harness=shell | model= | ancestry=bash",
        ]
        out = keyring_requests.format_requests(lines)
        self.assertEqual(len(out), 4, "\n".join(out))
        for row in out[1:]:
            self.assertNotIn("[x2]", row)

        # limit=0 must not dump the entire file, and bad CLI arg exits 2
        res_zero = subprocess.run(
            [sys.executable, os.path.join(LIB_DIR, "keyring-requests.py"), "/nonexistent", "0"],
            capture_output=True, text=True,
        )
        self.assertEqual(res_zero.returncode, 0)
        res_bad = subprocess.run(
            [sys.executable, os.path.join(LIB_DIR, "keyring-requests.py"), "/nonexistent", "abc"],
            capture_output=True, text=True,
        )
        self.assertEqual(res_bad.returncode, 2)


class TestRound1SecurityHardening(unittest.TestCase):
    """Regression tests for Round 1 review findings."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="p1754-r1-")
        self.cache_dir = os.path.join(self.tmp, "cache")
        self.log_file = os.path.join(self.tmp, "requests.log")
        self.hud_source = os.path.join(self.tmp, "hud.swift")
        with open(self.hud_source, "w", encoding="utf-8") as fh:
            fh.write("// r1\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_hud_does_not_inherit_exported_parent_credentials(self):
        env_dump = os.path.join(self.tmp, "hud-env.json")
        hud_body = f"""
import json, os, sys
_ = sys.stdin.readline()
with open({env_dump!r}, "w", encoding="utf-8") as ef:
    json.dump(dict(os.environ), ef)
sys.stdout.write("READY\\n")
sys.stdout.flush()
sys.stdin.read()
"""
        _write_fake_hud(self.cache_dir, self.hud_source, hud_body)
        canary_var = "P1754_EXPORTED_CRED_CANARY"
        canary_val = "exported-value-must-not-reach-hud"
        os.environ[canary_var] = canary_val
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.ENV_ISO_KEY",
                    "env isolation check",
                    _lookup=lambda s, want_password: (0, None, None, b"val") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: None,
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
            os.environ.pop(canary_var, None)
        self.assertEqual(rc, 0)
        self.assertEqual(out_val, b"val")
        with open(env_dump, encoding="utf-8") as fh:
            child_env = json.load(fh)
        self.assertNotIn(canary_var, child_env)
        self.assertNotIn(canary_val, json.dumps(child_env))

    def test_fifo_at_hash_sidecar_and_request_log_never_blocks(self):
        os.makedirs(self.cache_dir, mode=0o700, exist_ok=True)
        bin_path = os.path.join(self.cache_dir, "hud")
        with open(bin_path, "wb") as fh:
            fh.write(b"#!/bin/sh\necho READY\n")
        os.chmod(bin_path, 0o700)
        os.mkfifo(os.path.join(self.cache_dir, "hud.sha256"))
        fifo_log = os.path.join(self.tmp, "fifo-requests.log")
        os.mkfifo(fifo_log)

        notified = []
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        t0 = time.monotonic()
        try:
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.FIFO_KEY",
                    "fifo nonblock check",
                    _lookup=lambda s, want_password: (0, None, None, b"ok-fifo") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: notified.append(c["key"]),
                    _ring_fn=lambda t: None,
                    _log_file=fifo_log,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
        self.assertLess(time.monotonic() - t0, 2.0)
        self.assertEqual(rc, 0)
        self.assertEqual(out_val, b"ok-fifo")
        self.assertEqual(notified, ["FIFO_KEY"])

    def test_exe_label_and_sanitizer_hardening_and_unicode_clean(self):
        # Positional args after .app/Contents/MacOS/ MUST NOT leak into ancestry
        self.assertEqual(
            keychain._exe_label("/Applications/Helper.app/Contents/MacOS/Helper CANARY_POS_123"),
            "Helper",
        )
        self.assertEqual(
            keychain._exe_label('bash -c "/Applications/Ghostty.app/Contents/MacOS/ghostty CANARY_POS_123"'),
            "bash",
        )
        # Wrapper flags with value arguments & combined inline flags
        self.assertEqual(
            keychain._sanitize_caller("env -u HIDDEN_VAR -C /tmp/dir node scripts/job.mjs --unread"),
            "node job.mjs --unread",
        )
        self.assertEqual(
            keychain._sanitize_caller("timeout -k 5 30 node scripts/job.mjs --check"),
            "node job.mjs --check",
        )
        self.assertEqual(
            keychain._sanitize_caller('bash -ec "TOKEN=CANARY_INLINE; cat secret.sh"'),
            "bash",
        )
        self.assertEqual(
            keychain._sanitize_caller("node --require ./preload.cjs scripts/deploy.mjs --dry-run"),
            "node --dry-run",
        )
        self.assertEqual(
            keychain._sanitize_caller("curl https://example.com/secret.js --quiet"),
            "curl --quiet",
        )
        # C1 control, Unicode newlines, bidi override, and whitespace-only reason
        dirty = "hello\x9b31m\u2028line2\u2029line3\u202espoof|pipe"
        cleaned = keychain._clean(dirty)
        self.assertNotIn("\x9b", cleaned)
        self.assertNotIn("\u2028", cleaned)
        self.assertNotIn("\u2029", cleaned)
        self.assertNotIn("\u202e", cleaned)
        self.assertNotIn("|", cleaned)
        ctx = keychain._request_context(
            "cp.keyring.WS_KEY",
            "   \t\n  ",
            _env={"KEYRING_REASON": "   "},
            _home=self.tmp,
            _ps_table={1: (0, "??", "bash")},
            _cwd="/repo",
            _branch="main",
            _repo="claritypledge",
            _worktree="",
            _ppid=1,
        )
        self.assertEqual(ctx["reason"], "(no reason given)")

    def test_omp_latest_model_change_and_symlink_sessions_root_rejected(self):
        sess_dir = os.path.join(self.tmp, ".omp", "agent", "sessions", "p1")
        os.makedirs(sess_dir)
        sf = os.path.join(sess_dir, "s.jsonl")
        with open(sf, "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"type": "model_change", "modelId": "old-model"}) + "\n")
            fh.write(json.dumps({"type": "model_change", "modelId": "latest-model"}) + "\n")
        meta = keychain._omp_metadata(sf, self.tmp, time.monotonic() + 1.0)
        self.assertEqual(meta["model"], "latest-model")

        # Symlinked ~/.omp/agent/sessions root must be rejected
        sym_home = os.path.join(self.tmp, "sym-home")
        os.makedirs(os.path.join(sym_home, ".omp", "agent"))
        os.symlink(os.path.join(self.tmp, ".omp", "agent", "sessions"), os.path.join(sym_home, ".omp", "agent", "sessions"))
        self.assertEqual(
            keychain._omp_metadata(os.path.join(sym_home, ".omp", "agent", "sessions", "p1", "s.jsonl"), sym_home, time.monotonic() + 1.0),
            {},
        )

    def test_sigkill_with_already_queued_successor_no_overlap(self):
        events_file = os.path.join(self.tmp, "queued-events.jsonl")
        ready_file = os.path.join(self.tmp, "queued-holder.ready")
        hud_body = f"""
import json, os, select, sys, time
init_ppid = os.getppid()
payload = json.loads(sys.stdin.readline())
worker = payload.get("session", "?")
with open({events_file!r}, "a", encoding="utf-8") as ef:
    ef.write(json.dumps({{"event": "hud_start", "worker": worker, "pid": os.getpid(), "t": time.time()}}) + "\\n")
sys.stdout.write("READY\\n")
sys.stdout.flush()
while True:
    if os.getppid() != init_ppid:
        break
    r, _, _ = select.select([sys.stdin], [], [], 0.05)
    if r:
        if not os.read(sys.stdin.fileno(), 64):
            break
with open({events_file!r}, "a", encoding="utf-8") as ef:
    ef.write(json.dumps({{"event": "hud_exit", "worker": worker, "pid": os.getpid(), "t": time.time()}}) + "\\n")
"""
        _write_fake_hud(self.cache_dir, self.hud_source, hud_body)
        ctx_mp = multiprocessing.get_context("spawn")
        holder = ctx_mp.Process(
            target=_mp_worker_killable,
            args=(self.cache_dir, self.hud_source, self.log_file, ready_file),
        )
        holder.start()
        deadline = time.monotonic() + 5.0
        while not os.path.exists(ready_file) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(os.path.exists(ready_file))
        # Start successor BEFORE killing holder so it is actively queued on flock
        successor = ctx_mp.Process(
            target=_mp_worker_serialized,
            args=(self.cache_dir, self.hud_source, self.log_file, events_file, "QUEUED", 0.1),
        )
        successor.start()
        time.sleep(0.25)
        os.kill(holder.pid, signal.SIGKILL)
        holder.join(timeout=5)
        successor.join(timeout=10)
        self.assertEqual(successor.exitcode, 0)
        with open(events_file, encoding="utf-8") as fh:
            evs = [json.loads(l) for l in fh if l.strip()]
        kill_exit = [e["t"] for e in evs if e["worker"] == "kill-1" and e["event"] == "hud_exit"]
        succ_start = [e["t"] for e in evs if e["worker"] == "sess-QUEUED" and e["event"] == "hud_start"]
        self.assertTrue(kill_exit and succ_start)
        self.assertLessEqual(kill_exit[0], succ_start[0], "Successor HUD started before killed holder's HUD exited!")

    def test_round2_hardening_legacy_hash_fallback_ctx_app_spaces_and_cli_exit(self):
        # 1. Legacy single-hash sidecar (missing ':bin_hash') MUST be rejected
        _write_fake_hud(self.cache_dir, self.hud_source, "import sys\nsys.stdout.write('READY\\n')\n")
        src_digest = keychain._hud_source_sha256(self.hud_source)
        with open(os.path.join(self.cache_dir, "hud.sha256"), "w", encoding="ascii") as fh:
            fh.write(src_digest + "\n")
        _, status = keychain._hud_binary_ready(self.cache_dir, source_path=self.hud_source)
        self.assertEqual(status, "stale_hash")

        # 2. _fallback_ctx records stderr + log even if _request_context raises
        orig_rc = keychain._request_context
        stderr = io.StringIO()
        stdout = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            def boom(*_a, **_kw):
                raise RuntimeError("simulated attribution crash")
            keychain._request_context = boom
            sys.stdout = io.TextIOWrapper(stdout)
            with contextlib.redirect_stderr(stderr):
                rc = keychain.cmd_get(
                    "cp.keyring.FALLBACK_CTX_KEY",
                    "fallback audit test",
                    _lookup=lambda s, want_password: (0, None, None, b"ok") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: None,
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_val = stdout.getvalue()
        finally:
            sys.stdout = orig_stdout
            keychain._request_context = orig_rc
        self.assertEqual(rc, 0)
        self.assertEqual(out_val, b"ok")
        self.assertIn("fallback audit test", stderr.getvalue())
        with open(self.log_file, encoding="utf-8") as fh:
            self.assertIn("FALLBACK_CTX_KEY", fh.read())

        # 3. .app bundle with spaces preserved without leaking positional args
        self.assertEqual(
            keychain._exe_label("/Applications/Google Chrome.app/Contents/MacOS/Chrome CANARY_SECRET"),
            "Chrome",
        )
        # 4. timeout -- cmd does not skip cmd; single-dash long flag not treated as inline code
        self.assertEqual(
            keychain._sanitize_caller("timeout -- node scripts/job.mjs --check"),
            "node job.mjs --check",
        )
        self.assertEqual(
            keychain._sanitize_caller("node scripts/job.mjs -force --check"),
            "node job.mjs --check",
        )
        # 5. Internal symlink alias inside allowed root is rejected
        root = os.path.join(self.tmp, "jail")
        sub = os.path.join(root, "real")
        os.makedirs(sub)
        target = os.path.join(sub, "f.json")
        with open(target, "w", encoding="utf-8") as fh:
            fh.write("{}")
        os.symlink(sub, os.path.join(root, "alias"))
        self.assertIsNone(keychain._safe_read_file(os.path.join(root, "alias", "f.json"), root, 1024))

        # 6. keyring.sh requests abc propagates exit code 2 (does not swallow)
        res_kr = subprocess.run(
            ["/bin/bash", os.path.join(REPO_ROOT, "scripts", "keyring.sh"), "requests", "abc"],
            capture_output=True, text=True,
        )
        self.assertEqual(res_kr.returncode, 2)
        # 7. keyring-requests.py with 0 args exits 2 cleanly (no IndexError)
        res_noarg = subprocess.run(
            [sys.executable, os.path.join(LIB_DIR, "keyring-requests.py")],
            capture_output=True, text=True,
        )
        self.assertEqual(res_noarg.returncode, 2)

        # 8. App-bundle regex must NOT cross whitespace into positional arg paths
        self.assertEqual(
            keychain._exe_label("/usr/bin/open /Applications/Google Chrome.app/Contents/MacOS/Chrome"),
            "open",
        )
        # 9. Leading-dot fractional timeout duration (.5s) handled cleanly
        self.assertEqual(
            keychain._sanitize_caller("timeout .5s node scripts/job.mjs --check"),
            "node job.mjs --check",
        )
        # 10. Active hud.build.lock contention degrades _start_hud cleanly to notification fallback
        os.makedirs(self.cache_dir, mode=0o700, exist_ok=True)
        _write_fake_hud(self.cache_dir, self.hud_source, "import sys\nsys.stdout.write('READY\\n')\n")
        bl_path = os.path.join(self.cache_dir, "hud.build.lock")
        blfd = os.open(bl_path, os.O_CREAT | os.O_RDWR, 0o600)
        fcntl.flock(blfd, fcntl.LOCK_EX)
        notified_bl = []
        stderr_bl = io.StringIO()
        stdout_bl = io.BytesIO()
        orig_stdout = sys.stdout
        try:
            sys.stdout = io.TextIOWrapper(stdout_bl)
            with contextlib.redirect_stderr(stderr_bl):
                rc_bl = keychain.cmd_get(
                    "cp.keyring.BUILD_LOCK_KEY",
                    "build contention test",
                    _lookup=lambda s, want_password: (0, None, None, b"ok-bl") if want_password else (0, None, None, None),
                    _cache_dir=self.cache_dir,
                    _hud_source=self.hud_source,
                    _notify_fn=lambda c: notified_bl.append(c["key"]),
                    _ring_fn=lambda t: None,
                    _log_file=self.log_file,
                )
            out_bl = stdout_bl.getvalue()
        finally:
            sys.stdout = orig_stdout
            fcntl.flock(blfd, fcntl.LOCK_UN)
            os.close(blfd)
        self.assertEqual(rc_bl, 0)
        self.assertEqual(out_bl, b"ok-bl")
        self.assertIn("build_in_progress", stderr_bl.getvalue())
        self.assertEqual(notified_bl, ["BUILD_LOCK_KEY"])

        # 11. keyring-requests.py returns exit 1 (not "No requests yet") on unreadable/non-regular file
        fifo_req = os.path.join(self.tmp, "req.fifo")
        os.mkfifo(fifo_req)
        res_fifo = subprocess.run(
            [sys.executable, os.path.join(LIB_DIR, "keyring-requests.py"), fifo_req, "5"],
            capture_output=True, text=True,
        )
        self.assertEqual(res_fifo.returncode, 1)
        self.assertIn("not a regular file", res_fifo.stderr)

if __name__ == "__main__":
    unittest.main(verbosity=2)
