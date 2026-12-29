"""P1799 §9-10: the pure half of the combine job: manifest checks, the clock fit, the layout and the ffmpeg arguments.

Nothing here touches the network or the bucket (main.py does), so every rule is unit-tested (tests/test_combine.py).

Timing (spec §9). Each segment object carries `arrived_server_ms`: the database server's time, measured by the device,
when the recorder handed that segment over. A span's segments are consecutive pieces of one file, so the media time at
the end of segment i is read from the joined file itself (the last packet that starts before segment i's last byte).
Fitting arrival = start + k x media_end over the span gives the span's start in server time (the recorder's start delay
drops out) and its drift k. Arrival is never earlier than the media it carries, so the start is the fit's lowest line
(every point on or above it). A drift under 20 ms over the whole span is treated as none. Client wall clocks are never
used: without arrivals the span falls back to the start the device reported (server time), then to the recording's.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Optional

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
DEVICE_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
TRACKS = ("av", "audio")
CONTAINERS = ("webm", "mp4")
SEGMENT_MS = 10_000
# Arrivals this far outside [started, stopped] are not trusted (they are client-supplied).
ARRIVAL_SLACK_MS = 60_000
DEMUXER = {"webm": "matroska", "mp4": "mp4"}
PROTOCOLS = "file,concat"
# A drift this small over a whole span is left alone (spec §9).
DRIFT_TOLERANCE_MS = 20
# Real crystal drift is parts per million; anything past 1 % is a bad fit, not a clock.
MAX_DRIFT = 0.01
CANVAS = (1920, 1080)


class ManifestError(ValueError):
    pass


@dataclass
class Span:
    track: str
    span: int
    segments: Optional[int]  # None: never reported, counted from the bucket's listing (review r3)
    started_server_ms: Optional[int]
    # Filled from the bucket: the objects present, in order, with their sizes and arrivals.
    objects: list[str] = field(default_factory=list)
    seqs: list[int] = field(default_factory=list)
    sizes: list[int] = field(default_factory=list)
    arrivals: list[Optional[int]] = field(default_factory=list)
    # Filled by the fit.
    start_ms: Optional[float] = None
    rate: float = 1.0
    media_ms: float = 0.0


@dataclass
class Device:
    user_id: str
    device_id: str
    label: str
    container: str
    name: str
    spans: list[Span]

    @property
    def tile_name(self) -> str:
        """The tile's name: the person, plus the device label when it is not their only device (spec §10)."""
        return self.name or "Guest"


def _ms(iso: Optional[str]) -> Optional[int]:
    if not iso:
        return None
    from datetime import datetime

    return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000)


def parse_manifest(m: dict) -> tuple[str, str, Optional[int], Optional[int], list[Device]]:
    """The claimed manifest, checked. Every id that becomes part of a path is validated here."""
    rec, run = m.get("recording_id"), m.get("run_id")
    if not isinstance(rec, str) or not UUID_RE.match(rec) or not isinstance(run, str) or not UUID_RE.match(run):
        raise ManifestError("recording_id or run_id is not a uuid")
    devices: list[Device] = []
    for d in m.get("devices") or []:
        uid, dev, cont = d.get("user_id"), d.get("device_id"), d.get("container")
        if not isinstance(uid, str) or not UUID_RE.match(uid) or not isinstance(dev, str) or not DEVICE_RE.match(dev):
            raise ManifestError("device ids are malformed")
        if cont not in CONTAINERS:
            raise ManifestError("container is not webm or mp4")
        spans = []
        for s in d.get("spans") or []:
            if s.get("track") not in TRACKS or not isinstance(s.get("span"), int) or not 0 <= s["span"] <= 9999:
                raise ManifestError("span is malformed")
            seg = s.get("segments")
            # Never reported (the device did not finish, e.g. it never came back): the 24 h combine uses what was
            # uploaded (spec Risks, "Combine after 24 h with what exists"), counted from the bucket (review r3).
            if seg is not None and (not isinstance(seg, int) or not 0 <= seg <= MAX_SEGMENTS):
                raise ManifestError("segment count is malformed")
            spans.append(Span(s["track"], s["span"], seg, _ms(s.get("started_server"))))
        devices.append(Device(uid, dev, str(d.get("label") or "")[:40], cont, str(d.get("name") or "")[:80], spans))
    # Two devices of one person are two tiles, the second named with its device (spec §10).
    seen: dict[str, int] = {}
    for d in devices:
        seen[d.user_id] = seen.get(d.user_id, 0) + 1
    for d in devices:
        if seen[d.user_id] > 1 and d.label:
            d.name = f"{d.name or 'Guest'} ({d.label})"
    return rec, run, _ms(m.get("started_at")), _ms(m.get("stopped_at")), devices


@dataclass
class Person:
    user_id: str
    name: str
    on_phone: bool = False


def parse_people(m: dict) -> list[Person]:
    """Everyone the recording saw in the call (manifest `people`), phones included. Malformed entries are skipped."""
    out: list[Person] = []
    seen: set[str] = set()
    for p in m.get("people") or []:
        uid = p.get("user_id") if isinstance(p, dict) else None
        if not isinstance(uid, str) or not UUID_RE.match(uid) or uid in seen:
            continue
        seen.add(uid)
        out.append(Person(uid, str(p.get("name") or "")[:80], bool(p.get("on_phone"))))
    return out


def name_card_devices(people: list[Person], placed: list[Device]) -> list[Device]:
    """A span-less stand-in device per person with no placed device: its tile is the name card for the whole length."""
    have = {d.user_id for d in placed}
    return [Device(p.user_id, "", "", "webm", p.name, []) for p in people if p.user_id not in have]


def segment_object(rec: str, d: Device, track: str, span: int, seq: int) -> str:
    """Same shape as the client's segmentObjectName and the signer's segmentObject."""
    return f"{rec}/{d.user_id}/{d.device_id}/{track}/{span:04d}/{seq:06d}.{d.container}"


MAX_SEGMENTS = 100_000


def listed_count(meta: dict, first_object: str) -> int:
    """For a span its device never reported: one past the highest segment listed under it, 0 when none is."""
    prefix = first_object.rsplit("/", 1)[0] + "/"
    best = -1
    for o in meta:
        if o.startswith(prefix):
            name = o[len(prefix):].split(".", 1)[0]
            if name.isdigit():
                best = max(best, int(name))
    return min(best + 1, MAX_SEGMENTS)


WEBM_CLUSTER = b"\x1f\x43\xb6\x75"
HEADER_READ_MAX = 4 << 20


def container_header(data: bytes, container: str) -> Optional[bytes]:
    """The container header at the front of a span's first segment, or None when it has no media after it.

    Review r3: a run after a missing middle segment starts mid-file, so it decodes only with this in front of it
    (WebM: everything before the first Cluster; fragmented MP4: every top-level box before the first moof).
    """
    if container == "webm":
        i = data.find(WEBM_CLUSTER)
        return data[:i] if i > 0 else None
    pos = 0
    while pos + 8 <= len(data):
        size = int.from_bytes(data[pos:pos + 4], "big")
        kind = data[pos + 4:pos + 8]
        if kind == b"moof":
            return data[:pos] if pos > 0 else None
        if size == 1 and pos + 16 <= len(data):
            size = int.from_bytes(data[pos + 8:pos + 16], "big")
        if size < 8:
            return None
        pos += size
    return None


def media_ends(packets: list[tuple[float, float, int]], boundaries: list[int]) -> list[Optional[float]]:
    """Per segment, the media time (ms, from the joined file's first packet) at its end.

    `packets` are (pts_ms, duration_ms, byte_pos) in file order; `boundaries` the cumulative byte ends of the segments
    present. A segment that holds no packet start gets None.
    """
    packets = [p for p in packets if p[2] >= 0]
    if not packets:
        return [None] * len(boundaries)
    t0 = min(p[0] for p in packets)
    ordered = sorted(packets, key=lambda p: p[2])
    out: list[Optional[float]] = []
    i = 0
    best: Optional[float] = None
    for end in boundaries:
        started_here = False
        while i < len(ordered) and ordered[i][2] < end:
            e = ordered[i][0] + ordered[i][1] - t0
            best = e if best is None else max(best, e)
            started_here = True
            i += 1
        out.append(best if started_here else None)
    return out


def split_runs(seqs: list[int]) -> list[tuple[int, int]]:
    """(first index, end index) slices of `seqs` (ascending) that are runs of consecutive numbers."""
    runs, lo = [], 0
    for i in range(1, len(seqs) + 1):
        if i == len(seqs) or seqs[i] != seqs[i - 1] + 1:
            runs.append((lo, i))
            lo = i
    return runs


def fit_span(span: Span, ends: list[Optional[float]], fallback_ms: Optional[int],
             window: tuple[Optional[int], Optional[int]] = (None, None)) -> None:
    """Sets span.start_ms and span.rate from (media end, arrival) pairs (spec §9).

    `window` is (earliest, latest) server time an arrival may have: arrivals are client-supplied, so one outside the
    recording (plus slack) is ignored rather than fitted.
    """
    lo, hi = window
    pts = [(m, a) for m, a in zip(ends, span.arrivals) if m is not None and a is not None
           and (lo is None or a >= lo) and (hi is None or a <= hi)]
    total = max((m for m in ends if m is not None), default=0.0)
    span.media_ms = total
    if not pts:
        span.start_ms = float(span.started_server_ms) if span.started_server_ms is not None else (
            float(fallback_ms) if fallback_ms is not None else None)
        span.rate = 1.0
        return
    k = 1.0
    xs = [p[0] for p in pts]
    if len(pts) >= 3 and max(xs) - min(xs) >= 2 * SEGMENT_MS:
        mx = sum(xs) / len(xs)
        my = sum(p[1] for p in pts) / len(pts)
        sxx = sum((x - mx) ** 2 for x in xs)
        if sxx > 0:
            k = sum((x - mx) * (y - my) for x, y in pts) / sxx
        k = min(max(k, 1 - MAX_DRIFT), 1 + MAX_DRIFT)
        if abs(k - 1) * total <= DRIFT_TOLERANCE_MS:
            k = 1.0
    span.rate = k
    # Arrival never precedes the media it carries: the start is the lowest line under every point.
    span.start_ms = min(a - k * m for m, a in pts)


def grid(n: int) -> tuple[int, int]:
    """Columns and rows: side by side for 2, a grid for 3 or more (spec §10)."""
    if n <= 1:
        return 1, 1
    if n == 2:
        return 2, 1
    cols = math.ceil(math.sqrt(n))
    return cols, math.ceil(n / cols)


def timeline(devices: list[Device], started_ms: Optional[int], stopped_ms: Optional[int]) -> tuple[float, float]:
    """The output's start (its first frame, in server time) and length, both ms."""
    starts = [s.start_ms for d in devices for s in d.spans if s.start_ms is not None and s.objects]
    ends = [s.start_ms + s.rate * s.media_ms for d in devices for s in d.spans if s.start_ms is not None and s.objects]
    if not starts:
        raise ManifestError("nothing to place")
    t0 = min(starts)
    if started_ms is not None:
        # A span cannot start before the recording did (one segment of slack): a wild start must not stretch the output.
        t0 = max(t0, started_ms - SEGMENT_MS)
    t1 = max(ends)
    t1 = max(t1, t0)
    if stopped_ms is not None:
        # Nothing after the stop belongs to the recording (plus one segment of slack for the last hand-over).
        t1 = min(t1, stopped_ms + SEGMENT_MS)
    return t0, max(t1 - t0, 1000.0)


def _even(v: float) -> int:
    return max(2, int(v) // 2 * 2)


@dataclass
class Plan:
    args: list[str]
    first_frame_ms: int
    length_ms: float = 0.0


def build_ffmpeg(devices: list[Device], inputs: dict[tuple[int, str, int], str], t0: float, length_ms: float,
                 size: tuple[int, int], font: Optional[str], name_files: dict[int, str], threads: int = 0) -> Plan:
    """One output: every device in `devices` as a tile of a `size` canvas, its sound mixed in.

    `inputs` maps (device index, track, span) to the ffmpeg input URL (a concat: of the span's objects).
    `name_files` maps device index to a text file holding its tile name (drawtext reads the file: names are never
    spliced into the filter graph).
    """
    w, h = size
    cols, rows = grid(len(devices))
    tw, th = _even(w / cols), _even(h / rows)
    dur = length_ms / 1000.0
    args: list[str] = ["-hide_banner", "-loglevel", "error", "-y"]
    order: list[tuple[int, str, int]] = []
    for key, url in inputs.items():
        order.append(key)
        # Pin the demuxer and the protocols: the input is a concat of our own files, never auto-detected.
        args += ["-f", DEMUXER[devices[key[0]].container], "-protocol_whitelist", PROTOCOLS, "-i", url]
    graph: list[str] = []
    graph.append(f"color=c=black:s={w}x{h}:r=30:d={dur:.3f}[base0]")
    last = "base0"
    audio_labels: list[str] = []
    for di, d in enumerate(devices):
        x, y = (di % cols) * tw, (di // cols) * th
        tile = f"tile{di}"
        card = f"color=c=0x1f2937:s={tw}x{th}:r=30:d={dur:.3f}"
        if font and di in name_files:
            # expansion=none: a name is drawn as written. By default drawtext reads "%" as a command and a lone one fails the encode.
            card += (f",drawtext=fontfile={font}:textfile={name_files[di]}:expansion=none:fontcolor=white:fontsize={max(18, th // 14)}"
                     f":x=(w-text_w)/2:y=(h-text_h)/2")
        graph.append(f"{card}[{tile}c0]")
        cur = f"{tile}c0"
        for s in sorted((s for s in d.spans if s.track == "av"), key=lambda s: s.span):
            key = (di, "av", s.span)
            if key not in inputs or s.start_ms is None:
                continue
            idx = order.index(key)
            off = (s.start_ms - t0) / 1000.0
            v = f"v{di}_{s.span}"
            graph.append(f"[{idx}:v]setpts={s.rate:.6f}*(PTS-STARTPTS)+{off:.3f}/TB,"
                         f"scale={tw}:{th}:force_original_aspect_ratio=decrease,"
                         f"pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[{v}]")
            nxt = f"{tile}c{s.span + 1}x"
            graph.append(f"[{cur}][{v}]overlay=eof_action=pass:repeatlast=0[{nxt}]")
            cur = nxt
        nxt = f"base{di + 1}"
        graph.append(f"[{last}][{cur}]overlay=x={x}:y={y}[{nxt}]")
        last = nxt
        # Sound: the sound recorder runs for the whole recording; picture-and-sound spans only when it has none.
        sound = [s for s in d.spans if s.track == "audio" and (di, "audio", s.span) in inputs and s.start_ms is not None]
        src = "audio"
        if not sound:
            sound = [s for s in d.spans if s.track == "av" and (di, "av", s.span) in inputs and s.start_ms is not None]
            src = "av"
        for s in sorted(sound, key=lambda s: s.span):
            idx = order.index((di, src, s.span))
            delay = max(0, int(round(s.start_ms - t0)))
            a = f"a{di}_{src}_{s.span}"
            tempo = f"atempo={1 / s.rate:.6f}," if s.rate != 1.0 else ""
            graph.append(f"[{idx}:a]asetpts=PTS-STARTPTS,{tempo}adelay={delay}:all=1[{a}]")
            audio_labels.append(a)
    graph.append(f"[{last}]trim=duration={dur:.3f},format=yuv420p[vout]")
    if audio_labels:
        mix = "".join(f"[{a}]" for a in audio_labels)
        # Review r2: after the mix, number the sound by its samples and let apad stop itself at the length. With only
        # apad then atrim, ffmpeg 9 at times sent the encoder timestamps it could not order and never ended (5 of 40 local
        # runs with a late picture and late sound; 0 of 40 with this tail).
        graph.append(f"{mix}amix=inputs={len(audio_labels)}:normalize=0:dropout_transition=0,"
                     f"asetpts=N/SR/TB,apad=whole_dur={dur:.3f},atrim=duration={dur:.3f}[aout]")
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={dur:.3f}[aout]")
    args += ["-filter_complex", ";".join(graph), "-map", "[vout]", "-map", "[aout]",
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k",
             "-ar", "48000"]
    if threads:
        args += ["-threads", str(threads)]
    # Fragmented MP4 to the output stream: uploaded as it is produced, never held whole (spec §10).
    args += ["-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]
    return Plan(args, int(round(t0)), length_ms)
