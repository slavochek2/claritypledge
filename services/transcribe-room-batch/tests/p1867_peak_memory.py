"""P1867: run the REAL job code over synthetic WAV uploads and print the process's peak memory. Not a test file: the test starts
it as a child, because a peak is per process and never goes down.

    python p1867_peak_memory.py <mics> <minutes>

Only the edges are fake: storage, the bucket, ffmpeg (the uploads are WAVs, so reading the frames is the same decode) and the
transcriber, which holds each request for a moment as a network call does. Prints one JSON line.
"""

import io
import json
import os
import resource
import sys
import time
import types
import wave
from datetime import datetime, timezone

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

SR = 16_000
CHUNK_S = 30
T0 = 1_780_000_000_000
ROOM = "11111111-1111-4111-8111-111111111111"
CODE = "ABC234"


class TranscriptionError(Exception):
    pass


def peak_mib() -> float:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / (1024 ** 2 if sys.platform == "darwin" else 1024)   # bytes on macOS, KiB on Linux


def iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat()


def main(mics: int, minutes: int) -> None:
    gem = types.ModuleType("gemini_client")
    gem.TranscriptionError = TranscriptionError
    gem.transcribe_segment = gem.transcribe_verbatim_argon = lambda wav: ""
    sys.modules["gemini_client"] = gem
    sys.modules["storage"] = types.ModuleType("storage")

    import numpy as np

    import audio
    import pipeline

    ids = [f"{n:08x}-aaaa-4aaa-8aaa-aaaaaaaaaaaa" for n in range(1, mics + 1)]
    end = T0 + minutes * 60_000
    noise = np.random.default_rng(7).normal(0, 1, 60 * SR).astype(np.float32)
    uploads = minutes * 60 // CHUNK_S

    def download(_bucket, ref):
        """A distinct 30 s WAV each time, so no two chunks share memory. Mics take turns being the loud one."""
        who = ids.index(ref.object_name.split("name-")[1][:36])
        gain = 6000 if (ref.number + who) % mics == 0 else 600
        x = np.roll(noise, ref.number * 977 + who)[: CHUNK_S * SR] * gain
        return audio.encode_wav(np.round(x).astype("<i2").tobytes())

    def decode(blob: bytes) -> bytes:
        with wave.open(io.BytesIO(blob)) as w:
            return w.readframes(w.getnframes())

    audio.list_room_objects = lambda b, c: [
        (f"rooms/{CODE}/name-{m}/chunk_{n:03d}.wav", T0 + (n + 1) * CHUNK_S * 1000) for m in ids for n in range(uploads)]
    audio.peek_headers = lambda b, refs: {r.number: "wav" for r in refs}
    audio.download_one, audio.decode_bytes_to_pcm = download, decode

    out: dict = {}
    st = pipeline.storage
    st.clean_enabled = lambda: True
    st.load_room_codes = lambda i: {ROOM: CODE}
    st.load_capture_ended = lambda i: {m: iso(end) for m in ids}
    st.load_joined = lambda i: {m: iso(T0) for m in ids}
    st.finish_round_job = lambda jid, **kw: out.update(finished=kw)
    st.defer_round_job = lambda *a: out.update(deferred=True)
    st.post_clean_round = lambda jid, attempt, items, **kw: out.update(posted=len(items)) or len(items)
    pipeline.live_route.try_live = lambda *a: "cleanup"

    def transcribe(wav: bytes) -> str:
        time.sleep(0.02)
        return f"{len(wav)}"

    baseline = peak_mib()
    pipeline.process_round_job({
        "id": "job", "kind": "room", "room_id": ROOM, "attempts": 1,
        "seats": [{"member_id": m, "room_id": ROOM} for m in ids],
        "segments": [{"start": iso(T0), "end": iso(end), "member_ids": ids}],
        "window_start": iso(T0), "window_end": iso(end)}, transcribe=transcribe, now_ms=end + 600_000)
    print(json.dumps({"mics": mics, "minutes": minutes, "baseline_mib": round(baseline), "peak_mib": round(peak_mib()), **out}))


if __name__ == "__main__":
    main(int(sys.argv[1]), int(sys.argv[2]))
