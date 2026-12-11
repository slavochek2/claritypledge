"""P1799 §10: the combine job. One Cloud Run job execution per claimed recording run.

Started by the call-recording edge function (tick) with MANIFEST_B64, the manifest call_recording_combine_claim returned.
Reads segments through the bucket mount (RECORDING_MOUNT, read-only), lists objects and reads their arrival metadata
through the storage JSON API, streams each output (fragmented MP4) straight to the bucket with a resumable upload, and
reports to the edge function (combine-done) with the run id as its credential. Standard library only: the image carries
ffmpeg and Python, nothing else to lock.

Outputs (all under <recording>/out/): combined.mp4, and track-<user>-<device>.mp4 per recording device. A re-run
rewrites them; a track keeps its name whatever devices join it, so a listed download never points at another person's
file while a re-run runs (review r5).
Logs carry ids and counts only, never names.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable, Optional, Protocol

import combine as C

log = logging.getLogger("recording-combine")
PIECE = 8 * 1024 * 1024  # a multiple of 256 KiB, as resumable uploads require for every piece but the last
TIMEOUT = 60
TOKEN_REFRESH_S = 300
# One encode's wall-clock limit (review r2): 10 minutes plus three times the recording's length. The Cost Budget assumes
# 0.5x realtime, so a sound encode ends well inside it; an ffmpeg that never ends (seen locally: the audio encoder spinning
# at the end of the stream) is killed here instead of running to the task's 12 hours on every attempt.
ENCODE_LIMIT_BASE_S = 600
ENCODE_LIMIT_PER_S = 3


class Storage(Protocol):
    def list_meta(self, prefix: str) -> dict[str, tuple[int, Optional[int]]]: ...
    def upload_stream(self, obj: str, read: Callable[[int], bytes], content_type: str) -> int: ...
    def local_path(self, obj: str) -> str: ...


def _http(req: urllib.request.Request, ok=(200, 201)) -> tuple[int, dict, bytes]:
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        if e.code in ok or e.code == 308:
            return e.code, dict(e.headers), e.read()
        raise RuntimeError(f"{req.get_method()} storage returned {e.code}") from None


class GcsStorage:
    """The bucket through the JSON API, with the job's own service account (metadata server token)."""

    def __init__(self, bucket: str, mount: str, now: Callable[[], float] = time.monotonic):
        self.bucket, self.mount = bucket, mount.rstrip("/")
        self._now = now
        self._token: Optional[str] = None
        self._token_expires = 0.0

    def token(self) -> str:
        """The metadata-server token, refetched when fewer than TOKEN_REFRESH_S remain (a combine outlives one token)."""
        if self._token is None or self._now() >= self._token_expires - TOKEN_REFRESH_S:
            req = urllib.request.Request(
                "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
                headers={"Metadata-Flavor": "Google"})
            body = json.loads(_http(req)[2])
            self._token = body["access_token"]
            self._token_expires = self._now() + float(body.get("expires_in") or 0)
        return self._token

    def list_meta(self, prefix: str) -> dict[str, tuple[int, Optional[int]]]:
        out: dict[str, tuple[int, Optional[int]]] = {}
        page = None
        while True:
            q = {"prefix": prefix, "fields": "items(name,size,metadata),nextPageToken", "maxResults": "1000"}
            if page:
                q["pageToken"] = page
            url = f"https://storage.googleapis.com/storage/v1/b/{urllib.parse.quote(self.bucket)}/o?{urllib.parse.urlencode(q)}"
            body = json.loads(_http(urllib.request.Request(url, headers={"Authorization": f"Bearer {self.token()}"}))[2])
            for it in body.get("items") or []:
                arr = (it.get("metadata") or {}).get("arrived_server_ms")
                out[it["name"]] = (int(it.get("size") or 0), int(arr) if arr and arr.isdigit() else None)
            page = body.get("nextPageToken")
            if not page:
                return out

    def local_path(self, obj: str) -> str:
        return f"{self.mount}/{obj}"

    def upload_stream(self, obj: str, read: Callable[[int], bytes], content_type: str) -> int:
        start = urllib.request.Request(
            f"https://storage.googleapis.com/upload/storage/v1/b/{urllib.parse.quote(self.bucket)}/o"
            f"?uploadType=resumable&name={urllib.parse.quote(obj, safe='')}",
            data=json.dumps({"name": obj, "contentType": content_type}).encode(), method="POST",
            headers={"Authorization": f"Bearer {self.token()}", "Content-Type": "application/json",
                     "X-Upload-Content-Type": content_type})
        session = _http(start)[1].get("Location")
        if not session:
            raise RuntimeError("resumable upload did not start")
        sent = 0
        buf = read(PIECE)
        while True:
            nxt = read(PIECE) if len(buf) == PIECE else b""
            last = not nxt
            total = str(sent + len(buf)) if last else "*"
            rng = f"bytes {sent}-{sent + len(buf) - 1}/{total}" if buf else f"bytes */{sent}"
            req = urllib.request.Request(session, data=buf, method="PUT", headers={"Content-Range": rng})
            status = _http(req, ok=(200, 201))[0]
            sent += len(buf)
            if last:
                if status not in (200, 201):
                    raise RuntimeError(f"upload ended with {status}")
                return sent
            buf = nxt


def _read_full(stream) -> Callable[[int], bytes]:
    """A reader that returns exactly n bytes unless the stream ends (pipes return short reads)."""
    def read(n: int) -> bytes:
        parts, got = [], 0
        while got < n:
            b = stream.read(n - got)
            if not b:
                break
            parts.append(b)
            got += len(b)
        return b"".join(parts)
    return read


PROBE_TIMEOUT_S = 5400


def probe_argv(url: str, container: Optional[str], stream: str) -> list[str]:
    """ffprobe for one stream's packets, with the demuxer and protocols pinned (see C.DEMUXER)."""
    pin = ["-f", C.DEMUXER[container]] if container else []
    return ["ffprobe", "-v", "error", "-select_streams", stream, *pin, "-protocol_whitelist", C.PROTOCOLS,
            "-show_entries", "packet=pts_time,duration_time,pos", "-of", "csv=p=0", url]


def probe_packets(url: str, container: Optional[str] = None, track: str = "av") -> list[tuple[float, float, int]]:
    """Packets of ONE stream (audio and video interleaved would skew the first timestamp): the picture of an av
    span, falling back to its sound when it has no picture; the sound of an audio span."""
    out = _probe(url, container, "a:0" if track == "audio" else "v:0")
    if not out and track != "audio":
        out = _probe(url, container, "a:0")
    return out


def _probe(url: str, container: Optional[str], stream: str) -> list[tuple[float, float, int]]:
    # A span can be a whole 180-minute call (about 5.4 GB at 4 Mbit/s) read through the bucket mount: three times the
    # 30 minutes that sized an hour. A probe that times out drops the span from the recording (founder 2026-12-11, r9).
    try:
        r = subprocess.run(probe_argv(url, container, stream), capture_output=True, text=True, timeout=PROBE_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        log.warning("probe timed out after %d s; span dropped: %s", PROBE_TIMEOUT_S, stream)
        return []
    out = []
    for line in r.stdout.splitlines():
        parts = line.split(",")
        if len(parts) < 3:
            continue
        try:
            pts = float(parts[0]) * 1000
        except ValueError:
            continue
        try:
            dur = float(parts[1]) * 1000
        except ValueError:
            dur = 0.0
        try:
            pos = int(parts[2])
        except ValueError:
            pos = -1
        out.append((pts, dur, pos))
    return out


def concat_url(paths: list[str]) -> str:
    # ffmpeg's concat protocol joins the files byte for byte: the span's pieces become its one file again.
    return "concat:" + "|".join(paths)


def short_links(paths: list[str], where: Optional[str]) -> list[str]:
    """A 180-minute span is up to 1200 objects of about 128 characters each: one concat argument over Linux's 128 KiB
    limit for a single argument (MAX_ARG_STRLEN), so ffmpeg would not start. Each object gets a short link in the run's
    temporary folder instead (founder 2026-12-11, review r7). With no folder (unit tests), the paths are used as given."""
    if where is None:
        return paths
    os.makedirs(where, exist_ok=True)
    out = []
    for i, path in enumerate(paths):
        link = os.path.join(where, f"{i}-{os.path.basename(path)}")
        os.symlink(path, link)
        out.append(link)
    return out


RUN_SPAN_STEP = 10_000  # a later run of a span with a missing middle segment is numbered span + step x run (manifest spans are < 10000)


def run_header(storage: Storage, first_object: str, container: str, path: str) -> Optional[str]:
    """Writes the span's container header (from its first segment) to path, for the runs after a gap."""
    with open(storage.local_path(first_object), "rb") as f:
        head = C.container_header(f.read(C.HEADER_READ_MAX), container)
    if head is None:
        return None
    with open(path, "wb") as f:
        f.write(head)
    return path


def place(storage: Storage, rec: str, devices: list[C.Device], started_ms: Optional[int],
          stopped_ms: Optional[int] = None, tmp: Optional[str] = None) -> dict[tuple[int, str, int], str]:
    """Finds each span's objects, fits its timing, and returns the ffmpeg input per placeable span.

    A span whose segments have a gap is split into runs of consecutive segments, each fitted and placed on its own
    (a run is a Span of its own, numbered span + RUN_SPAN_STEP x run); d.spans is replaced by the placed runs.
    """
    inputs: dict[tuple[int, str, int], str] = {}
    window = (started_ms - C.ARRIVAL_SLACK_MS if started_ms is not None else None,
              stopped_ms + C.ARRIVAL_SLACK_MS if stopped_ms is not None else None)
    for di, d in enumerate(devices):
        meta = storage.list_meta(f"{rec}/{d.user_id}/{d.device_id}/")
        placed_spans: list[C.Span] = []
        for s in d.spans:
            count = s.segments if s.segments is not None else C.listed_count(
                meta, C.segment_object(rec, d, s.track, s.span, 0))
            for seq in range(count):
                o = C.segment_object(rec, d, s.track, s.span, seq)
                if o in meta:
                    s.objects.append(o)
                    s.seqs.append(seq)
                    s.sizes.append(meta[o][0])
                    s.arrivals.append(meta[o][1])
            if not s.seqs or s.seqs[0] != 0:
                log.warning("span without its first segment skipped: device %d %s/%d", di, s.track, s.span)
                continue
            prev_end: Optional[float] = None
            prev_last = -1
            header: Optional[str] = None
            for r, (lo, hi) in enumerate(C.split_runs(s.seqs)):
                run = C.Span(s.track, s.span + RUN_SPAN_STEP * r, hi - lo, s.started_server_ms if r == 0 else None,
                             s.objects[lo:hi], s.seqs[lo:hi], s.sizes[lo:hi], s.arrivals[lo:hi])
                paths = [storage.local_path(o) for o in run.objects]
                acc = 0
                if r > 0:
                    # A run after a gap starts mid-file: it decodes only behind the span's header (review r3).
                    if header is None and tmp is not None:
                        header = run_header(storage, s.objects[0], d.container,
                                            os.path.join(tmp, f"header{di}-{s.track}-{s.span}.{d.container}"))
                    if header is None:
                        log.warning("span run has no header to decode with: device %d %s/%d run %d", di, s.track,
                                    s.span, r)
                        continue
                    paths, acc = [header, *paths], os.path.getsize(header)
                links = os.path.join(tmp, f"l{di}-{run.track}-{run.span}") if tmp is not None else None
                url = concat_url(short_links(paths, links))
                bounds = []
                for size in run.sizes:
                    acc += size
                    bounds.append(acc)
                if r == 0:
                    fallback = started_ms if s.span == 0 else None
                elif prev_end is not None:
                    # No usable arrival: continue after the previous run, leaving room for the missing segments.
                    fallback = int(prev_end + (run.seqs[0] - prev_last - 1) * C.SEGMENT_MS)
                else:
                    fallback = None
                C.fit_span(run, C.media_ends(probe_packets(url, d.container, s.track), bounds), fallback, window)
                if run.start_ms is None or run.media_ms <= 0:
                    log.warning("span run not placeable: device %d %s/%d run %d", di, s.track, s.span, r)
                    continue
                prev_end, prev_last = run.start_ms + run.rate * run.media_ms, run.seqs[-1]
                inputs[(di, run.track, run.span)] = url
                placed_spans.append(run)
        d.spans = placed_spans
    return inputs


def encode_limit_s(plan: C.Plan) -> float:
    return ENCODE_LIMIT_BASE_S + ENCODE_LIMIT_PER_S * plan.length_ms / 1000.0


def encode(storage: Storage, obj: str, plan: C.Plan) -> int:
    proc = subprocess.Popen(["ffmpeg", *plan.args], stdout=subprocess.PIPE)
    # The upload reads until ffmpeg closes its output, so a wait after it could never time out: the timer kills it instead,
    # which ends the read, and the non-zero exit below fails this attempt.
    watchdog = threading.Timer(encode_limit_s(plan), proc.kill)
    watchdog.daemon = True
    watchdog.start()
    try:
        size = storage.upload_stream(obj, _read_full(proc.stdout), "video/mp4")
    except BaseException:
        proc.kill()  # an upload that failed leaves nothing to wait for
        raise
    finally:
        watchdog.cancel()
        proc.stdout.close()
        code = proc.wait(timeout=60)
    if code != 0:
        raise RuntimeError(f"ffmpeg exited {code}")
    if size == 0:
        raise RuntimeError("ffmpeg wrote nothing")
    return size


def run(manifest: dict, storage: Storage, font: Optional[str], tmp: str) -> tuple[list[dict], int]:
    rec, _run, started_ms, stopped_ms, devices = C.parse_manifest(manifest)
    inputs = place(storage, rec, devices, started_ms, stopped_ms, tmp)
    placed = [(di, d) for di, d in enumerate(devices) if any(k[0] == di for k in inputs)]
    if not placed:
        raise C.ManifestError("no device has a placeable span")
    t0, length = C.timeline([d for _, d in placed], started_ms, stopped_ms)
    # A person with no placed device (absent, on a phone) still gets a tile: a name card for the whole length.
    cards = C.name_card_devices(C.parse_people(manifest), [d for _, d in placed])
    card_items = [(len(devices) + i, c) for i, c in enumerate(cards)]
    names: dict[int, str] = {}
    for di, d in [*enumerate(devices), *card_items]:
        p = os.path.join(tmp, f"name{di}.txt")
        with open(p, "w", encoding="utf-8") as f:
            f.write(d.tile_name)
        names[di] = p

    def plan_for(sub: list[tuple[int, C.Device]]) -> C.Plan:
        remap = {old: new for new, (old, _) in enumerate(sub)}
        ins = {(remap[k[0]], k[1], k[2]): v for k, v in inputs.items() if k[0] in remap}
        return C.build_ffmpeg([d for _, d in sub], ins, t0, length, C.CANVAS, font,
                              {remap[i]: p for i, p in names.items() if i in remap})

    outputs: list[dict] = []
    plan = plan_for([*placed, *card_items])
    size = encode(storage, f"{rec}/out/combined.mp4", plan)
    outputs.append({"kind": "combined", "object": f"{rec}/out/combined.mp4", "bytes": size})
    for di, d in placed:
        obj = f"{rec}/out/track-{d.user_id}-{d.device_id}.mp4"
        size = encode(storage, obj, plan_for([(di, d)]))
        outputs.append({"kind": "track", "object": obj, "bytes": size, "user_id": d.user_id,
                        "device_id": d.device_id, "label": d.tile_name[:40]})
    log.info("combined recording %s: %d devices, %d outputs", rec, len(placed), len(outputs))
    return outputs, plan.first_frame_ms


def report(url: str, anon_key: str, body: dict) -> None:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "apikey": anon_key,
                                          "Authorization": f"Bearer {anon_key}"})
    status = _http(req, ok=(200,))[0]
    log.info("reported %s: %d", "ok" if body.get("ok") else "failure", status)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    manifest = json.loads(base64.b64decode(os.environ["MANIFEST_B64"]))
    callback = os.environ["RECORDING_CALLBACK_URL"]
    anon = os.environ["SUPABASE_ANON_KEY"]
    storage = GcsStorage(os.environ["GCS_RECORDING_BUCKET"], os.environ.get("RECORDING_MOUNT", "/mnt/rec"))
    font = os.environ.get("FONT_FILE", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
    font = font if os.path.exists(font) else None
    base = {"mode": "combine-done", "recording_id": manifest.get("recording_id"), "run_id": manifest.get("run_id")}
    try:
        with tempfile.TemporaryDirectory() as tmp:
            outputs, first = run(manifest, storage, font, tmp)
        report(callback, anon, {**base, "ok": True, "outputs": outputs, "first_frame_ms": first})
        return 0
    except Exception as e:  # report the failure (retried later, at most 4 tries), then fail the execution
        log.error("combine failed: %s", type(e).__name__ + (f": {e}" if isinstance(e, (RuntimeError, C.ManifestError)) else ""))
        try:
            report(callback, anon, {**base, "ok": False})
        except Exception as e2:
            log.error("could not report the failure: %s", type(e2).__name__)
        return 1


if __name__ == "__main__":
    sys.exit(main())
