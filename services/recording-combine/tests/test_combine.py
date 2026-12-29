"""P1799 combine job tests. Run: cd services/recording-combine && python3 -m unittest discover -s tests -v

Standard library only. The end-to-end cases need ffmpeg and ffprobe on PATH and are skipped without them.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import combine as C  # noqa: E402
import main as M  # noqa: E402

REC = "11111111-1111-4111-8111-111111111111"
RUN = "22222222-2222-4222-8222-222222222222"
UA = "33333333-3333-4333-8333-333333333333"
UB = "44444444-4444-4444-8444-444444444444"
S0 = 1_765_270_000_000  # a server time, ms


def manifest(devices):
    return {"recording_id": REC, "run_id": RUN, "started_at": "2025-12-09T08:46:40Z", "stopped_at": None,
            "devices": devices, "people": []}


def dev(uid, did, spans, label="laptop", name="Ann"):
    return {"user_id": uid, "device_id": did, "label": label, "container": "webm", "name": name, "finished": True,
            "spans": spans}


class ManifestTests(unittest.TestCase):
    def test_rejects_ids_that_would_escape_the_recording(self):
        for bad in ({"user_id": "../x"}, {"device_id": "a/b/../../c"}, {"container": "mkv"}):
            d = dev(UA, "devAAAAAAAA", [])
            d.update(bad)
            with self.assertRaises(C.ManifestError):
                C.parse_manifest(manifest([d]))
        with self.assertRaises(C.ManifestError):
            C.parse_manifest({**manifest([]), "run_id": "nope"})

    def test_unreported_spans_are_kept_to_count_from_the_bucket_and_second_device_is_labelled(self):
        # Review r3: the 24 h combine uses what was uploaded ("with what exists"), so an unreported span stays.
        m = manifest([dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": None}]),
                      dev(UA, "devBBBBBBBB", [{"track": "audio", "span": 0, "segments": 3}], label="desktop")])
        _, _, _, _, ds = C.parse_manifest(m)
        self.assertEqual([(s.track, s.segments) for s in ds[0].spans], [("av", None)])
        self.assertEqual(ds[1].tile_name, "Ann (desktop)")
        self.assertEqual(C.segment_object(REC, ds[1], "audio", 2, 7), f"{REC}/{UA}/devBBBBBBBB/audio/0002/000007.webm")


class FitTests(unittest.TestCase):
    def span(self, arrivals):
        s = C.Span("av", 0, len(arrivals), None)
        s.arrivals = arrivals
        return s

    def test_start_is_the_lowest_line_under_every_arrival(self):
        ends = [10_000.0 * (i + 1) for i in range(6)]
        jitter = [40, 5, 120, 15, 60, 30]
        s = self.span([S0 + e + j for e, j in zip(ends, jitter)])
        C.fit_span(s, ends, None)
        self.assertEqual(s.rate, 1.0)
        self.assertAlmostEqual(s.start_ms, S0 + 5, delta=1)

    def test_drift_over_20ms_is_kept_and_under_is_ignored(self):
        ends = [10_000.0 * (i + 1) for i in range(30)]  # 300 s
        s = self.span([S0 + 1.0005 * e for e in ends])  # 150 ms over the span
        C.fit_span(s, ends, None)
        self.assertAlmostEqual(s.rate, 1.0005, places=6)
        small = self.span([S0 + 1.00005 * e for e in ends])  # 15 ms
        C.fit_span(small, ends, None)
        self.assertEqual(small.rate, 1.0)

    def test_without_arrivals_the_reported_server_start_then_the_recording_start(self):
        s = C.Span("av", 1, 2, S0 + 777)
        s.arrivals = [None, None]
        C.fit_span(s, [10_000.0, 20_000.0], S0)
        self.assertEqual(s.start_ms, S0 + 777)
        t = C.Span("av", 0, 2, None)
        t.arrivals = [None, None]
        C.fit_span(t, [10_000.0, 20_000.0], S0)
        self.assertEqual(t.start_ms, S0)

    def test_media_ends_follows_byte_boundaries_and_skips_empty_pieces(self):
        packets = [(0, 20, 100), (20, 20, 500), (40, 20, 900), (60, 20, 1500)]
        self.assertEqual(C.media_ends(packets, [600, 800, 2000]), [40, None, 80])

    def test_grid(self):
        self.assertEqual([C.grid(n) for n in (1, 2, 3, 4, 5, 9, 10)], [(1, 1), (2, 1), (2, 2), (2, 2), (3, 2), (3, 3), (4, 3)])


class _LocalStorage:
    """The bucket as a directory: <root>/<object>, arrivals from a side table."""

    def __init__(self, root, arrivals):
        self.root, self.arrivals = root, arrivals

    def list_meta(self, prefix):
        out = {}
        for dirpath, _, files in os.walk(os.path.join(self.root, prefix)):
            for f in files:
                p = os.path.join(dirpath, f)
                o = os.path.relpath(p, self.root)
                out[o] = (os.path.getsize(p), self.arrivals.get(o))
        return out

    def local_path(self, obj):
        return os.path.join(self.root, obj)

    def upload_stream(self, obj, read, content_type):
        p = os.path.join(self.root, obj)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        n = 0
        with open(p, "wb") as f:
            while True:
                b = read(1 << 20)
                if not b:
                    return n
                f.write(b)
                n += len(b)


def _duration(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return float(r.stdout.strip())


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg not installed")
class EndToEndTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "bucket")
        self.arrivals = {}

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def make_span(self, uid, did, track, span, seconds, start_ms, pieces, drop=()):
        """A recorder's file, cut into byte pieces as MediaRecorder hands them over, each with its arrival."""
        src = os.path.join(self.tmp, f"{did}-{track}-{span}.webm")
        if track == "av":
            cmd = ["-f", "lavfi", "-i", f"testsrc=s=640x360:r=30:d={seconds}", "-f", "lavfi", "-i",
                   f"sine=f=440:d={seconds}", "-c:v", "libvpx", "-b:v", "500k", "-g", "60", "-c:a", "libopus"]
        else:
            cmd = ["-f", "lavfi", "-i", f"sine=f=660:d={seconds}", "-c:a", "libopus"]
        subprocess.run(["ffmpeg", "-v", "error", "-y", *cmd, src], check=True)
        with open(src, "rb") as f:
            data = f.read()
        cut = [len(data) * (i + 1) // pieces for i in range(pieces)]
        packets = M.probe_packets(src)
        ends = C.media_ends(packets, cut)
        prev = 0
        for i, end in enumerate(cut):
            o = f"{REC}/{uid}/{did}/{track}/{span:04d}/{i:06d}.webm"
            if i not in drop:
                p = os.path.join(self.root, o)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "wb") as f:
                    f.write(data[prev:end])
                if ends[i] is not None:
                    self.arrivals[o] = int(start_ms + ends[i] + 30)
            prev = end
        return {"track": track, "span": span, "segments": pieces, "started_server": None}

    def test_two_people_side_by_side_first_frame_and_tracks(self):
        a = [self.make_span(UA, "devAAAAAAAA", "av", 0, 12, S0, 4),
             self.make_span(UA, "devAAAAAAAA", "audio", 0, 12, S0, 4)]
        # B started 3 s later, and one middle piece of its picture never arrived.
        b = [self.make_span(UB, "devBBBBBBBB", "av", 0, 9, S0 + 3000, 4, drop=(2,)),
             self.make_span(UB, "devBBBBBBBB", "audio", 0, 9, S0 + 3000, 3)]
        m = manifest([dev(UA, "devAAAAAAAA", a, name="Ann"), dev(UB, "devBBBBBBBB", b, name="Bo")])
        outputs, first = M.run(m, _LocalStorage(self.root, self.arrivals), None, self.tmp)
        self.assertEqual([o["kind"] for o in outputs], ["combined", "track", "track"])
        self.assertEqual(outputs[0]["object"], f"{REC}/out/combined.mp4")
        self.assertEqual({o.get("user_id") for o in outputs[1:]}, {UA, UB})
        # The first frame is A's start in server time, within the hand-over delay the fit removes.
        self.assertLess(abs(first - S0), 60)
        combined = os.path.join(self.root, outputs[0]["object"])
        self.assertAlmostEqual(_duration(combined), 12.0, delta=0.6)
        self.assertEqual(os.path.getsize(combined), outputs[0]["bytes"])
        r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "json", combined], capture_output=True, text=True)
        self.assertEqual(json.loads(r.stdout)["streams"][0], {"width": 1920, "height": 1080})

    def test_a_span_without_its_first_piece_is_skipped_not_fatal(self):
        a = [self.make_span(UA, "devAAAAAAAA", "audio", 0, 6, S0, 3)]
        b = [self.make_span(UB, "devBBBBBBBB", "audio", 0, 6, S0, 3, drop=(0,))]
        m = manifest([dev(UA, "devAAAAAAAA", a), dev(UB, "devBBBBBBBB", b, name="Bo")])
        outputs, _ = M.run(m, _LocalStorage(self.root, self.arrivals), None, self.tmp)
        self.assertEqual([o.get("user_id") for o in outputs[1:]], [UA])


class _FakeStorage:
    """Objects listed with fixed sizes and arrivals; no files."""

    def __init__(self, objs):
        self.objs = objs  # name -> (size, arrival)

    def list_meta(self, prefix):
        return {k: v for k, v in self.objs.items() if k.startswith(prefix)}

    def local_path(self, obj):
        return "/mnt/rec/" + obj

    def upload_stream(self, obj, read, content_type):
        return 0


def _ten_second_packets(url, container=None, track="av"):
    """One packet per media piece of the concat url: 10 s each, at the byte position the 1000-byte pieces give.

    A span header put in front of a run after a gap (review r3) is 1000 bytes too and holds no packet.
    """
    pieces = url[len("concat:"):].split("|")
    out = []
    for i, piece in enumerate(pieces):
        if "header" not in os.path.basename(piece):
            out.append((len(out) * 10_000.0, 10_000.0, i * 1000 + 1))
    return out


class _HeaderStub:
    """Stands in for run_header over a bucket with no bytes: a 1000-byte header file in a temp folder."""

    def __enter__(self):
        self.tmp, self.real = tempfile.mkdtemp(), M.run_header

        def fake(storage, first_object, container, path):
            with open(path, "wb") as f:
                f.write(b"H" * 1000)
            return path
        M.run_header = fake
        return self.tmp

    def __exit__(self, *exc):
        M.run_header = self.real
        shutil.rmtree(self.tmp)


class TokenTests(unittest.TestCase):
    def test_token_is_refetched_when_under_300s_remain(self):
        clock = [0.0]
        calls = []
        real = M._http

        def fake_http(req, ok=(200, 201)):
            calls.append(req.full_url)
            return 200, {}, json.dumps({"access_token": f"t{len(calls)}", "expires_in": 3600}).encode()

        M._http = fake_http
        try:
            st = M.GcsStorage("b", "/mnt/rec", now=lambda: clock[0])
            self.assertEqual(st.token(), "t1")
            clock[0] = 3000.0  # 600 s left: cached
            self.assertEqual(st.token(), "t1")
            self.assertEqual(len(calls), 1)
            clock[0] = 3301.0  # 299 s left: refetch
            self.assertEqual(st.token(), "t2")
            self.assertEqual(len(calls), 2)
        finally:
            M._http = real


class TimelineOutlierTests(unittest.TestCase):
    def test_an_arrival_in_2020_does_not_move_the_fit(self):
        ends = [10_000.0 * (i + 1) for i in range(4)]
        arr = [S0 + e + 20 for e in ends]
        arr[1] = 1_600_000_000_000
        s = C.Span("av", 0, 4, None)
        s.arrivals = arr
        C.fit_span(s, ends, S0, (S0 - 60_000, S0 + 600_000))
        self.assertAlmostEqual(s.start_ms, S0 + 20, delta=1)

    def test_all_arrivals_outside_fall_back(self):
        s = C.Span("av", 0, 1, None)
        s.arrivals = [1_600_000_000_000]
        C.fit_span(s, [10_000.0], S0, (S0 - 60_000, S0 + 600_000))
        self.assertEqual(s.start_ms, S0)

    def test_timeline_start_is_clamped_to_the_recording(self):
        s = C.Span("av", 0, 1, None)
        s.objects, s.start_ms, s.media_ms = ["x"], 1_600_000_000_000.0, 10_000.0
        d = C.Device(UA, "devAAAAAAAA", "", "webm", "Ann", [s])
        t0, length = C.timeline([d], S0, S0 + 30_000)
        self.assertEqual(t0, S0 - C.SEGMENT_MS)
        self.assertGreaterEqual(length, 1000.0)

    def test_place_ignores_outlier_arrival(self):
        objs = {f"{REC}/{UA}/devAAAAAAAA/av/0000/{i:06d}.webm": (1000, S0 + 10_000 * (i + 1) + 20) for i in range(3)}
        objs[f"{REC}/{UA}/devAAAAAAAA/av/0000/000001.webm"] = (1000, 1_600_000_000_000)
        d = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": 3}])
        _, _, st, sp, ds = C.parse_manifest({**manifest([d]), "stopped_at": "2025-12-09T08:48:40Z"})
        real = M.probe_packets
        M.probe_packets = _ten_second_packets
        try:
            M.place(_FakeStorage(objs), REC, ds, st, sp)
        finally:
            M.probe_packets = real
        t0, length = C.timeline(ds, st, sp)
        self.assertAlmostEqual(ds[0].spans[0].start_ms, S0 + 20, delta=1)
        self.assertLess(length, 60_000)


class ArgvPinningTests(unittest.TestCase):
    def test_every_input_has_demuxer_and_protocol_whitelist_before_it(self):
        a = C.Device(UA, "devAAAAAAAA", "", "webm", "Ann", [C.Span("av", 0, 1, None)])
        b = C.Device(UB, "devBBBBBBBB", "", "mp4", "Bo", [C.Span("audio", 0, 1, None)])
        for d in (a, b):
            d.spans[0].start_ms, d.spans[0].media_ms = float(S0), 10_000.0
            d.spans[0].objects = ["x"]
        plan = C.build_ffmpeg([a, b], {(0, "av", 0): "concat:/mnt/rec/a", (1, "audio", 0): "concat:/mnt/rec/b"},
                              float(S0), 10_000.0, C.CANVAS, None, {})
        args = plan.args
        idx = [i for i, x in enumerate(args) if x == "-i"]
        self.assertEqual(len(idx), 2)
        self.assertEqual([args[i - 4:i] for i in idx],
                         [["-f", "matroska", "-protocol_whitelist", "file,concat"],
                          ["-f", "mp4", "-protocol_whitelist", "file,concat"]])

    def test_ffprobe_pins_demuxer_protocols_and_one_stream(self):
        argv = M.probe_argv("concat:/mnt/rec/a", "webm", "v:0")
        self.assertEqual(argv[argv.index("-select_streams") + 1], "v:0")
        self.assertEqual(argv[argv.index("-f") + 1], "matroska")
        self.assertEqual(argv[argv.index("-protocol_whitelist") + 1], "file,concat")
        self.assertEqual(argv[-1], "concat:/mnt/rec/a")

    def test_a_probe_that_times_out_drops_the_span_not_the_run(self):
        real = subprocess.run

        def slow(argv, **kw):
            raise subprocess.TimeoutExpired(argv, kw.get("timeout"))

        subprocess.run = slow
        try:
            self.assertEqual(M.probe_packets("u", "webm", "audio"), [])
        finally:
            subprocess.run = real

    def test_probe_packets_reads_one_stream_with_audio_fallback(self):
        seen = []
        real = subprocess.run

        class R:
            def __init__(self, out):
                self.stdout = out

        def fake_run(argv, **kw):
            stream = argv[argv.index("-select_streams") + 1]
            seen.append(stream)
            return R("" if stream == "v:0" else "0.0,0.02,10\n")

        subprocess.run = fake_run
        try:
            self.assertEqual(M.probe_packets("u", "webm", "av"), [(0.0, 20.0, 10)])
            self.assertEqual(seen, ["v:0", "a:0"])
            seen.clear()
            M.probe_packets("u", "webm", "audio")
            self.assertEqual(seen, ["a:0"])
        finally:
            subprocess.run = real


class MissingMiddleSegmentTests(unittest.TestCase):
    def test_a_gap_splits_the_span_and_seq3_lands_30s_after_seq0(self):
        base = f"{REC}/{UA}/devAAAAAAAA/av/0000/"
        objs = {f"{base}{i:06d}.webm": (1000, None) for i in (0, 1, 3, 4)}
        d = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": 5}])
        _, _, st, sp, ds = C.parse_manifest(manifest([d]))
        real = M.probe_packets
        M.probe_packets = _ten_second_packets
        try:
            with _HeaderStub() as tmp:
                inputs = M.place(_FakeStorage(objs), REC, ds, S0, None, tmp)
        finally:
            M.probe_packets = real
        runs = ds[0].spans
        self.assertEqual(len(runs), 2)
        self.assertEqual(runs[0].start_ms, S0)
        self.assertEqual(runs[1].start_ms - runs[0].start_ms, 30_000)
        self.assertEqual(len(inputs), 2)
        self.assertEqual(C.split_runs([0, 1, 3, 4]), [(0, 2), (2, 4)])

    def test_an_unreported_span_places_the_segments_the_bucket_holds(self):
        base = f"{REC}/{UA}/devAAAAAAAA/av/0000/"
        objs = {f"{base}{i:06d}.webm": (1000, None) for i in (0, 1, 2)}
        d = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": None}])
        _, _, _, _, ds = C.parse_manifest(manifest([d]))
        real = M.probe_packets
        M.probe_packets = _ten_second_packets
        try:
            inputs = M.place(_FakeStorage(objs), REC, ds, S0, None)
        finally:
            M.probe_packets = real
        self.assertEqual(len(inputs), 1)
        self.assertEqual(ds[0].spans[0].seqs, [0, 1, 2])
        self.assertEqual(C.listed_count({}, f"{base}000000.webm"), 0)

    def test_a_run_with_its_own_arrivals_uses_them(self):
        base = f"{REC}/{UA}/devAAAAAAAA/av/0000/"
        objs = {f"{base}{i:06d}.webm": (1000, S0 + 10_000 * (i + 1) + 25) for i in (0, 1, 3, 4)}
        d = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": 5}])
        _, _, st, sp, ds = C.parse_manifest(manifest([d]))
        real = M.probe_packets
        M.probe_packets = _ten_second_packets
        try:
            with _HeaderStub() as tmp:
                M.place(_FakeStorage(objs), REC, ds, S0, None, tmp)
        finally:
            M.probe_packets = real
        self.assertAlmostEqual(ds[0].spans[1].start_ms - ds[0].spans[0].start_ms, 30_000, delta=1)


class RunHeaderTests(unittest.TestCase):
    """Review r3: a run after a missing middle segment decodes, with real recorder-shaped bytes."""

    def test_the_run_after_a_gap_decodes_behind_the_span_header(self):
        tmp = tempfile.mkdtemp()
        try:
            src = os.path.join(tmp, "full.webm")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=40", "-c:a", "libopus",
                            "-cluster_time_limit", "5000", "-f", "webm", src], check=True)
            data = open(src, "rb").read()
            clusters = [i for i in range(len(data)) if data.startswith(C.WEBM_CLUSTER, i)]
            # Four pieces cut inside clusters, the way a recorder's 10 s slices fall; the second one is lost.
            cuts = [0, clusters[2] + 9, clusters[4] + 9, clusters[6] + 9, len(data)]
            root = os.path.join(tmp, "bucket")
            base = f"{REC}/{UA}/devAAAAAAAA/audio/0000/"
            os.makedirs(os.path.join(root, base))
            for i in (0, 2, 3):
                with open(os.path.join(root, f"{base}{i:06d}.webm"), "wb") as f:
                    f.write(data[cuts[i]:cuts[i + 1]])
            d = dev(UA, "devAAAAAAAA", [{"track": "audio", "span": 0, "segments": 4}])
            _, _, _, _, ds = C.parse_manifest(manifest([d]))
            work = os.path.join(tmp, "work")
            os.makedirs(work)
            inputs = M.place(_LocalStorage(root, {}), REC, ds, S0, None, work)
            self.assertEqual(len(inputs), 2, "the run after the gap is placed")
            self.assertGreater(ds[0].spans[1].media_ms, 5_000)
        finally:
            shutil.rmtree(tmp)

    def test_the_mp4_header_is_every_box_before_the_first_moof(self):
        box = lambda kind, body=b"": (8 + len(body)).to_bytes(4, "big") + kind + body
        head = box(b"ftyp", b"isom") + box(b"moov", b"x" * 20)
        self.assertEqual(C.container_header(head + box(b"moof", b"y") + box(b"mdat", b"z"), "mp4"), head)
        self.assertIsNone(C.container_header(head, "mp4"))
        self.assertIsNone(C.container_header(b"no cluster here", "webm"))


class NameCardTests(unittest.TestCase):
    def test_a_phone_only_person_gets_a_name_card_tile(self):
        a = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": 1}])
        m = {**manifest([a]), "people": [{"user_id": UA, "name": "Ann", "on_phone": False},
                                         {"user_id": UB, "name": "Bo", "on_phone": True}]}
        _, _, st, sp, ds = C.parse_manifest(m)
        ds[0].spans[0].start_ms, ds[0].spans[0].media_ms, ds[0].spans[0].objects = float(S0), 10_000.0, ["x"]
        cards = C.name_card_devices(C.parse_people(m), ds)
        self.assertEqual([c.user_id for c in cards], [UB])
        plan = C.build_ffmpeg([*ds, *cards], {(0, "av", 0): "concat:/mnt/rec/a"}, float(S0), 10_000.0, C.CANVAS,
                              "/font.ttf", {0: "/t/name0.txt", 1: "/t/name1.txt"})
        graph = plan.args[plan.args.index("-filter_complex") + 1]
        self.assertIn("textfile=/t/name1.txt", graph)
        self.assertIn("[tile1c0]", graph)
        self.assertEqual(graph.count("overlay=x="), 2)  # two tiles on the canvas
        self.assertEqual(plan.args.count("-i"), 1)  # the card has no input

    def test_every_name_is_drawn_as_written(self):
        # P1970: with drawtext's default expansion a lone "%" in one person's name fails the encode for everyone.
        a = dev(UA, "devAAAAAAAA", [{"track": "av", "span": 0, "segments": 1}])
        m = {**manifest([{**a, "name": "Ann 100%"}]), "people": [{"user_id": UB, "name": "%{pts} Bo", "on_phone": True}]}
        plans = {}

        def place(_storage, _rec, devices, *_):
            devices[0].spans[0].start_ms, devices[0].spans[0].media_ms = float(S0), 10_000.0
            devices[0].spans[0].objects = ["x"]
            return {(0, "av", 0): "concat:/mnt/rec/a"}

        real_place, real_encode = M.place, M.encode
        M.place, M.encode = place, lambda _storage, obj, plan: plans.update({obj: plan}) or 1
        try:
            with tempfile.TemporaryDirectory() as tmp:
                M.run(m, None, "/font.ttf", tmp)
                drawn = {}
                for obj, plan in plans.items():
                    graph = plan.args[plan.args.index("-filter_complex") + 1]
                    for f in re.findall(r"drawtext=[^,\[]*", graph):
                        self.assertIn(":expansion=none:", f)
                        with open(re.search(r"textfile=([^:]*)", f).group(1), encoding="utf-8") as fh:
                            drawn.setdefault(obj.split("/")[-1], []).append(fh.read())
        finally:
            M.place, M.encode = real_place, real_encode
        self.assertEqual(drawn, {"combined.mp4": ["Ann 100%", "%{pts} Bo"], f"track-{UA}-devAAAAAAAA.mp4": ["Ann 100%"]})

    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg not installed")
    def test_run_adds_the_card_to_combined_only(self):
        tmp = tempfile.mkdtemp()
        try:
            root = os.path.join(tmp, "bucket")
            src = os.path.join(tmp, "s.webm")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=660:d=3", "-c:a", "libopus", src],
                           check=True)
            o = f"{REC}/{UA}/devAAAAAAAA/audio/0000/000000.webm"
            os.makedirs(os.path.dirname(os.path.join(root, o)))
            shutil.copy(src, os.path.join(root, o))
            m = {**manifest([dev(UA, "devAAAAAAAA", [{"track": "audio", "span": 0, "segments": 1}])]),
                 "people": [{"user_id": UB, "name": "Bo", "on_phone": True}]}
            outputs, _ = M.run(m, _LocalStorage(root, {}), None, tmp)
            self.assertEqual([x["kind"] for x in outputs], ["combined", "track"])
            # Review r5: named by person and device, never by position, so a re-run cannot swap two people's files.
            self.assertEqual(outputs[1]["object"], f"{REC}/out/track-{UA}-devAAAAAAAA.mp4")
        finally:
            shutil.rmtree(tmp)



class EncodeLimitTests(unittest.TestCase):
    """Review r2: an encode that never ends is killed at its limit, so the read ends and the attempt fails."""

    def test_an_encode_past_its_limit_is_killed_and_fails(self):
        tmp = tempfile.mkdtemp()
        real_popen, real_base = M.subprocess.Popen, M.ENCODE_LIMIT_BASE_S
        # ffmpeg stand-in that writes a little and then never ends (the runaway seen locally).
        forever = [sys.executable, "-c", "import sys,time; sys.stdout.buffer.write(b'x'*10); sys.stdout.flush(); time.sleep(60)"]
        M.subprocess.Popen = lambda argv, **kw: real_popen(forever, **kw)
        M.ENCODE_LIMIT_BASE_S = 1
        try:
            started = time.monotonic()
            with self.assertRaises(RuntimeError) as e:
                M.encode(_LocalStorage(tmp, {}), "out/combined.mp4", C.Plan([], 0, 0.0))
            self.assertIn("ffmpeg exited", str(e.exception))
            self.assertLess(time.monotonic() - started, 20)
        finally:
            M.subprocess.Popen, M.ENCODE_LIMIT_BASE_S = real_popen, real_base
            shutil.rmtree(tmp)

    def test_the_limit_grows_with_the_recording(self):
        self.assertEqual(M.encode_limit_s(C.Plan([], 0, 3_600_000.0)), 600 + 3 * 3600)


if __name__ == "__main__":
    unittest.main()


class ShortLinksTest(unittest.TestCase):
    """Founder 2026-12-11, review r7: a 180-minute span's concat argument must stay under Linux's 128 KiB per argument."""

    def test_a_long_span_fits_one_argument_and_reads_the_same_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            deep = os.path.join(d, "mnt", "rec", "a" * 36, "b" * 36, "c" * 22, "audio", "0000")
            os.makedirs(deep)
            paths = []
            for i in range(1200):
                p = os.path.join(deep, f"{i:06d}.webm")
                with open(p, "wb") as f:
                    f.write(bytes([i % 256]))
                paths.append(p)
            self.assertGreater(len(M.concat_url(paths)), 131072)  # the long form is over the limit
            links = M.short_links(paths, os.path.join(d, "l0-audio-0"))
            url = M.concat_url(links)
            self.assertLess(len(url), 131072)
            self.assertEqual([open(x, "rb").read() for x in links[:3]], [b"\x00", b"\x01", b"\x02"])

    def test_no_folder_keeps_the_paths(self):
        self.assertEqual(M.short_links(["/x/1", "/x/2"], None), ["/x/1", "/x/2"])
