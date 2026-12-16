"""P1867: an hour-long call's cleanup must fit the worker. It once needed 2.3 GiB for two people and 62 minutes, the worker has
2 GiB, and it was killed on all three attempts."""

import hashlib
import json
import logging
import pathlib
import subprocess
import sys
import types

import numpy as np
import pytest

sys.modules.setdefault("storage", types.ModuleType("storage"))
if "gemini_client" not in sys.modules:
    gem = types.ModuleType("gemini_client")
    gem.TranscriptionError = type("TranscriptionError", (Exception,), {})
    gem.transcribe_segment = gem.transcribe_verbatim_argon = lambda wav: ""
    sys.modules["gemini_client"] = gem

import audio  # noqa: E402
import pipeline  # noqa: E402
import round_clean as rc  # noqa: E402
from round_clean import SR  # noqa: E402

# The worker has 2048 MiB. The rest is for what this process does not load (web server, database and bucket clients) and for the
# same call's whole-recording jobs, which run beside the cleanup and hold each person's uploads.
BUDGET_MIB = 1100


@pytest.mark.parametrize("mics, minutes", [(2, 62), (2, 176), (4, 90)])
def test_the_cleanup_of_a_long_call_fits_the_worker(mics, minutes):
    script = pathlib.Path(__file__).parent / "p1867_peak_memory.py"
    run = subprocess.run([sys.executable, str(script), str(mics), str(minutes)], capture_output=True, text=True, timeout=300)
    assert run.returncode == 0, run.stderr[-2000:]
    out = json.loads(run.stdout.splitlines()[-1])
    assert out["finished"] == {"attempts": 1} and out["posted"] >= minutes   # it did the work, so the peak means something
    recorded_mib = mics * minutes * 60 * SR * 2 / 2 ** 20
    assert out["peak_mib"] > recorded_mib                                    # the probe sees at least the audio itself
    assert out["peak_mib"] < BUDGET_MIB, out


def _pcm(x):
    return np.clip(np.round(x), -32768, 32767).astype("<i2").tobytes()


def _name(wav):
    return hashlib.sha256(wav).hexdigest()


def _whole_session(members, a_ms, b_ms):
    """What the cleanup sends, worked out the old way: one array per mic for the whole window."""
    tracks = {m: rc.place_on_timeline(p, a_ms - 5000, b_ms + 5000) for m, p in members.items()}
    tracks = rc.apply_offsets(tracks, rc.refine_offsets(tracks, rc.MAX_SHIFT_S))
    cut = {m: rc._cut(t, a_ms, b_ms) for m, t in tracks.items()}
    masks = rc.loudest_masks(cut)
    step = rc.CHUNK_S * SR
    sent = {m: [rc.ChunkText(a_ms + a * 1000 // SR, min(a_ms + (a + step) * 1000 // SR, b_ms), _name(rc._wav((cut[m] * masks[m])[a:a + step])))
                for a in range(0, len(cut[m]), step) if np.any((cut[m] * masks[m])[a:a + step])] for m in cut}
    return sent, rc.suppression_stats(cut)


def test_minute_by_minute_sends_exactly_what_the_whole_session_would():
    rng = np.random.default_rng(11)
    total = int(187.4 * SR)                       # the last minute and the last second are both partial
    voice = np.zeros((3, total), np.float32)
    at = 0
    while at < total:                             # turns of uneven length, so owners change on both sides of every minute edge
        n = int(rng.uniform(0.4, 3.0) * SR)
        voice[rng.integers(3), at:at + n] = rng.normal(0, rng.uniform(1500, 6000), min(n, total - at))
        at += n + int(rng.uniform(0, 1.5) * SR)   # pauses: the shape the alignment reads
    for edge, (before, after) in {60: (0, 2), 120: (2, 0)}.items():   # somebody else starts exactly on the minute
        voice[:, (edge - 3) * SR:(edge + 3) * SR] = 0
        voice[before, (edge - 3) * SR:edge * SR] = rng.normal(0, 4000, 3 * SR)
        voice[after, edge * SR:(edge + 3) * SR] = rng.normal(0, 4000, 3 * SR)
    base, members = 7_000_000, {}
    for m in range(3):
        x = voice[m] + 0.6 * (voice.sum(axis=0) - voice[m])
        late = 1300 if m == 1 else 0              # one mic placed late, so the alignment has something to move
        pieces = [(base + (i + 30 * SR) * 1000 // SR + late, _pcm(x[i:i + 30 * SR])) for i in range(0, total - 30 * SR, 30 * SR)]
        members[f"m{m}"] = [p for n, p in enumerate(pieces) if (m, n) != (2, 3)]   # and one with a lost piece
    res = rc.clean_round(members, base, base + 187_400, _name)     # each block's text names the exact audio it came from
    want, stats = _whole_session(members, base, base + 187_400)
    assert res.offsets["m1"].refined and sum(map(len, want.values())) >= 9
    assert res.texts == want                                       # same audio, person and times
    assert (res.masked_audible_seconds, res.dominant_member_id) == stats


def test_a_later_piece_wins_where_two_overlap_and_gaps_are_silent():
    t = rc.place_on_timeline([(4000, _pcm(np.full(2 * SR, 5.0))), (5000, _pcm(np.full(2 * SR, 9.0))), (9000, _pcm(np.full(SR, 3.0)))])
    x = t.samples[:]
    assert len(x) == len(t.samples) == 7 * SR
    assert np.all(x[:SR] == 5) and np.all(x[SR:3 * SR] == 9) and not np.any(x[3 * SR:6 * SR]) and np.all(x[6 * SR:] == 3)
    assert t.samples[-1] == 3 and np.array_equal(t.samples[SR - 5:SR + 5], x[SR - 5:SR + 5])


def test_a_failed_call_stops_the_rest_of_the_session_from_being_sent():
    calls = []

    def fail(wav):
        calls.append(1)
        raise RuntimeError("quota")

    pcm = _pcm(np.full(60 * 60 * SR, 900.0))
    with pytest.raises(RuntimeError):
        rc.clean_round({"m": [(3_600_000, pcm)]}, 0, 3_600_000, fail)
    assert len(calls) <= 2 * rc.MAX_PARALLEL_CALLS   # of 60


def test_an_undecodable_run_header_is_downloaded_once():
    refs = [audio.ChunkRef(n, f"o{n}", (n + 1) * 30_000) for n in range(5)]
    fetched = []

    def decode(_blob):
        raise RuntimeError("bad header")

    pieces, stats = audio.chunk_pieces(refs, 0, 150_000, {0: "webm"}, lambda r: fetched.append(r.number) or b"x", decode)
    assert pieces == [] and stats["missing"] == 5 and fetched == [0]


def test_a_run_survives_one_failed_decode_of_its_header():
    refs = [audio.ChunkRef(n, f"o{n}", (n + 1) * 30_000) for n in range(4)]
    tries = []

    def decode(blob):
        tries.append(blob)
        if len(tries) == 1:
            raise RuntimeError("once")
        return b"\1\0" * 480_000 * len(blob)

    pieces, stats = audio.chunk_pieces(refs, 0, 120_000, {0: "webm"}, lambda r: b"x", decode)
    assert stats["missing"] == 1 and len(pieces) == 3


def test_overdue_jobs_are_the_ones_claimed_longer_ago_than_the_limit(monkeypatch):
    import importlib.util
    from datetime import datetime, timedelta, timezone
    spec = importlib.util.spec_from_file_location("storage_p1867", pathlib.Path(__file__).parent.parent / "storage.py")
    real = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(real)
    asked = []

    class Query:
        data = [{"id": "j"}]

        def __getattr__(self, name):
            return lambda *a: asked.append((name, *a)) or self

    monkeypatch.setattr(real, "_db", Query)
    assert real.overdue_round_jobs() == [{"id": "j"}]
    assert asked[:3] == [("table", "transcribe_round_clean_jobs"), ("select", "id, attempts, claimed_at"), ("eq", "status", "processing")]
    name, column, cutoff = asked[3]
    age = datetime.now(timezone.utc) - datetime.fromisoformat(cutoff)
    assert (name, column) == ("lt", "claimed_at") and abs(age - timedelta(minutes=real.ROUND_OVERDUE_MINUTES)) < timedelta(minutes=1)


def _sweep(monkeypatch, overdue):
    st = pipeline.storage
    monkeypatch.setattr(st, "clean_enabled", lambda: True, raising=False)
    monkeypatch.setattr(st, "overdue_round_jobs", overdue, raising=False)
    monkeypatch.setattr(st, "reset_stale_round_jobs", lambda: 0, raising=False)
    monkeypatch.setattr(st, "oldest_due_round_job_id", lambda seen: None if seen else "next", raising=False)
    monkeypatch.setattr(st, "claim_round_job", lambda jid: {"id": jid}, raising=False)
    return pipeline.drain_round_jobs(lambda job: None)


def test_the_sweep_names_a_job_whose_worker_died(monkeypatch, caplog):
    row = {"id": "job-77", "attempts": 2, "claimed_at": "2026-12-16T11:01:00+00:00"}
    with caplog.at_level(logging.ERROR):
        assert _sweep(monkeypatch, lambda: [row]) == ["next"]
    assert [r.getMessage() for r in caplog.records if "job-77" in r.getMessage() and "attempt 2 of 3" in r.getMessage()]


def test_the_sweep_goes_on_when_overdue_jobs_cannot_be_read(monkeypatch, caplog):
    def down():
        raise OSError("db")

    assert _sweep(monkeypatch, down) == ["next"]
    assert any("could not be read" in r.getMessage() for r in caplog.records)
    caplog.clear()
    assert _sweep(monkeypatch, lambda: []) == ["next"]
    assert not caplog.records          # nothing overdue: nothing said
