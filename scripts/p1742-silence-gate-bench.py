#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "onnxruntime", "silero-vad"]
# ///
"""
P1742: what a per-device silence gate saves on call transcription, and what it loses.

Method and pass rule: features/p1742_cheaper_call_transcription.md, "Method" (fixed before any result).
Audio: the AMI Meeting Corpus (https://groups.inf.ed.ac.uk/ami/corpus/, CC BY 4.0), one headset track per
person plus the human transcript with a time for every word. No participant's audio is used, and no audio
enters this repository: tracks, voice probabilities and model answers live in --cache.

  fetch            download the headset tracks and the annotations (the mirror answers 503 when busy: retried)
  vad              Silero speech probability for every 32 ms of every track
  share            silent share and billed minutes, full length of every track (no model call)
  arms             send the scored window through a model, one arm at a time (costs money; answers cached)
  score            lost first words, word error rate, controls
  invented         words a model returns for pieces in which nobody speaks
  bill             tokens billed for speech, a quiet microphone and digital silence
  channels         one upload with four people on four channels: what it bills and what comes back
  selftest         checks of the simulation and the scoring, no model call
  runaway          the pieces whose answer hit the output limit, asked again with and without a cap

Keys: GEMINI_API_KEY from the environment. Use a tooling key, never the production ones.
"""
import argparse, base64, collections, concurrent.futures as cf, hashlib, json, os, random, re, struct, subprocess, sys, threading, time
import urllib.error, urllib.request, wave, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np

REPO = Path(__file__).resolve().parent.parent
TEST = ["ES2004b", "ES2011c", "IS1009b", "IS1009c", "TS3003b", "EN2002a", "EN2002b", "EN2002d"]
DEV = ["TS3010c"]                      # settings are chosen here and never scored
SR, FRAME = 16000, 512                 # Silero's frame: 32 ms
TICK, LEAD = 13.0, 1.0                 # slice-recorder.ts SLICE_INTERVAL_MS / LEAD_IN_MS
WINDOW = (600.0, 900.0)                # scored minutes 10 to 15
FILLERS = {"um", "uh", "mm", "hmm", "er", "erm", "huh", "mmm", "uhm"}   # mm-hmm and uh-huh are split at the hyphen
OUT_USD = 12.0e-6                      # gemini-3.5-transcribe, metered-services.md
ANN = "https://groups.inf.ed.ac.uk/ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip"
AUDIO = "https://groups.inf.ed.ac.uk/ami/AMICorpusMirror/amicorpus/{m}/audio/{m}.Headset-{h}.wav"
PROMPT = ("Transcribe the speech in this audio verbatim. Output only the transcript, with no commentary, "
          "labels or timestamps. If nobody speaks, output nothing.")

# threshold/exit: Silero's own defaults. The rest was chosen on TS3010c only.
GATE = dict(on=0.5, off=0.35, onset=1, pre=0.5, hang=1.0, min_piece=3.0)
VARIANTS = {
    "gated": {}, "open": dict(on=-1, off=-1), "closed": dict(on=2, off=2),
    "nopre": dict(pre=-0.3),           # opens 0.3 s late: a gate that must score worse
}


# ---------- corpus ----------
def tracks(meetings):
    return [f"{m}_{h}" for m in meetings for h in range(4)]


def audio(cache, t):
    m, h = t.split("_")
    with wave.open(str(cache / "audio" / f"{m}.Headset-{h}.wav")) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (SR, 1, 2), t
        return np.frombuffer(w.readframes(w.getnframes()), np.int16)


def agents(cache, m):
    """headset number -> annotation agent letter, from the corpus's own meetings.xml (never assumed A=0)"""
    ns = "{http://nite.sourceforge.net/}"
    for mt in ET.parse(cache / "ann/corpusResources/meetings.xml").getroot().iter("meeting"):
        if mt.get("observation") == m:
            return {int(s.get("channel")): s.get(ns + "agent") or s.get("nxt_agent") for s in mt.iter("speaker")}
    raise SystemExit(f"no meeting {m}")


def norm(text):
    text = re.sub(r"<[^>]*>", " ", text.lower()).replace("-", " ")
    toks = (re.sub(r"[\W_]", "", x) for x in text.split())
    return [x for x in toks if x and x not in FILLERS]


Word = collections.namedtuple("Word", "start end tok opens")   # opens: first real word of an utterance


def words(cache, m, agent):
    """one person's spoken words, fillers left out. An utterance starts after 1 s without any word of theirs, fillers
    included, because a gate is already open while somebody says "um"."""
    out, prev, fresh = [], -9.0, True
    raw = [(float(w.get("starttime")), float(w.get("endtime")), w.text or "")
           for w in ET.parse(cache / f"ann/words/{m}.{agent}.words.xml").getroot().iter("w")
           if w.get("punc") != "true" and w.get("starttime") and w.get("endtime")]
    for a, b, text in sorted(raw):
        fresh = fresh or a - prev >= 1.0
        for tok in norm(text):
            out.append(Word(a, b, tok, fresh))
            fresh = False
        prev = max(prev, b)
    return out


# ---------- the gate ----------
def bursts(p, g):
    """[(start_s, end_s, seen_s)] of voice, with pre-roll and hold. seen_s is when a device knows the burst began.
    Kept apart even when they touch: joining them here would tell an earlier tick about later speech."""
    f, out, i, n = FRAME / SR, [], 0, len(p)
    while i < n:
        if p[i] >= g["on"] and i + g["onset"] <= n and (p[i:i + g["onset"]] >= g["on"]).all():
            last = j = i
            while j < n and (j - last) * f <= g["hang"]:
                if p[j] >= g["off"]:
                    last = j
                j += 1
            out.append((max(0.0, i * f - g["pre"]), min(n * f, (last + 1) * f + g["hang"]), (i + g["onset"]) * f))
            i = j
        else:
            i += 1
    return out


def pieces_shipped(dur, shift=0.0):
    """today's recorder: every 13 s, with 1 s of lead-in. [(tick, [(a, b)], overlaps_previous)]"""
    out, t, prev = [], TICK - shift, 0.0
    while prev < dur:
        end = min(t, dur)
        out.append((end, [(max(0.0, prev - LEAD), end)], prev > 0))
        prev, t = end, t + TICK
    return out


def pieces_gated(bs, dur, g):
    """Same cadence; each tick sends the voiced audio it knows about and has not sent, or nothing. Speech running across a
    cut starts the next piece 1 s earlier, as today. A piece shorter than min_piece is lengthened backwards with the
    real sound before it, as far as the last audio sent; a continued one is not (its lead-in is already a repeat)."""
    out, sent, last, t = [], 0.0, 0.0, TICK
    while True:
        now, parts, over = min(t, dur), [], False
        for s, e, seen in bs:
            if seen > now or e <= sent or min(e, now) <= s:
                continue
            if seen <= last < e and s < last:       # was still open, and being sent, at the previous cut
                over = True
                parts.append((max(0.0, last - LEAD), min(e, now)))
            else:
                over = over or s < sent             # pre-roll reaching into the last piece is a repeat too
                parts.append((s, min(e, now)))
        if parts:
            parts = merge(parts)
            short = g["min_piece"] - sum(b - a for a, b in parts)
            if short > 0 and not over:              # a clip under about 1 s makes the model invent words
                a, b = parts[0]
                parts[0] = (min(a, max(sent, a - short, 0.0)), b)
            sent = parts[-1][1]
            out.append((now, parts, over))
        if now >= dur:
            return out
        last, t = now, t + TICK


def build(p, dur, arm):
    if arm == "shipped":
        return pieces_shipped(dur)
    if arm == "shifted":
        return pieces_shipped(dur, TICK / 2)
    if arm == "skip":                       # today's pieces, untouched, minus those with no voice in them
        out, prev = [], True
        for now, [(s, e)], over in pieces_shipped(dur):
            voice = bool((p[int(s * SR / FRAME):int(e * SR / FRAME)] >= GATE["on"]).any())
            if voice:
                out.append((now, [(s, e)], over and prev))
            prev = voice
        return out
    g = {**GATE, **VARIANTS[arm]}
    return pieces_gated(bursts(p, g), dur, g)


def mark(cache, m, headsets, n, margin=0.3):
    """frames within `margin` of any sound these people made"""
    keep, ag = np.zeros(n, bool), agents(cache, m)
    for h in headsets:
        for s, e in words_raw(cache, m, ag[h]):
            keep[max(0, int((s - margin) * SR / FRAME)):int((e + margin) * SR / FRAME) + 1] = True
    return keep


def alone(cache, t, p, noise=True, turn=0.0):
    """Estimate for a call, where each person sits alone: this track without the neighbours its headset also hears.
    While somebody else speaks and this person does not, their own room is unknown, so those moments are filled with the
    detector's readings from the same track's moments when nobody speaks: breath, typing and other false alarms keep
    costing money at their measured rate. noise=False fills with nothing, which is the best case; turn starts the filling
    elsewhere in those moments, to see how much the choice matters."""
    m, h = t.split("_")
    others = mark(cache, m, [k for k in agents(cache, m) if k != int(h)], len(p))
    own = mark(cache, m, [int(h)], len(p))
    q, gap, room = p.copy(), others & ~own, p[~others & ~own]
    if noise and len(room) * FRAME / SR < 30:
        raise SystemExit(f"{t}: under 30 s with nobody speaking, no estimate possible")
    q[gap] = np.resize(np.roll(room, -int(turn * len(room))), gap.sum()) if noise else 0
    return q


def pair(cache, m, hs):
    """Stand-in for one side of a two-person call: the first person's microphone, with the second person's speech added, so
    a side talks about half the time and has one room's noise. Not a real caller: moments when both talk count once."""
    a, b = (alone(cache, f"{m}_{h}", np.load(cache / "prob" / f"{m}_{h}.npy")) for h in hs)
    n = min(len(a), len(b))
    return np.where(mark(cache, m, [hs[1]], n), np.maximum(a[:n], b[:n]), a[:n])


def seconds(pieces):
    return sum(b - a for _, parts, _ in pieces for a, b in parts)


def covered(pieces):
    """-> test: was all of [a, b] sent, in one piece or across several?"""
    iv = merge([x for _, parts, _ in pieces for x in parts])
    return lambda a, b: any(x <= a + 1e-6 and b <= y + 1e-6 for x, y in iv)


def merge(parts):
    out = []
    for a, b in sorted(parts):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(b, out[-1][1]))
        else:
            out.append((a, b))
    return out


# ---------- models ----------
def to_wav(pcm, ch=1):
    d = pcm.astype("<i2").tobytes()
    return (b"RIFF" + struct.pack("<I", 36 + len(d)) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 1, ch, SR, SR * 2 * ch, 2 * ch, 16) + b"data" + struct.pack("<I", len(d)) + d)


CALLS, MAX_CALLS = [], 6000                 # requests of this run, retries included; more than this is a mistake, not a measurement


def ask(cache, model, pcm, channels=1, cap=0, again=False):
    """-> {text, in, out, finish}; an empty answer is a result, a failed call raises"""
    w = to_wav(pcm, channels)
    tag = f"{model}|{PROMPT}|" + (f"cap{cap}|" if cap else "") + ("again|" if again else "")
    path = cache / "answers" / (hashlib.sha256(tag.encode() + w).hexdigest() + ".json")
    if path.exists():
        return json.loads(path.read_text())
    parts, body = [{"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(w).decode()}}], {}
    if "transcribe" not in model:          # gemini-3.5-transcribe takes audio and nothing else
        parts.append({"text": PROMPT})
        body["generationConfig"] = {"temperature": 0}
    if cap:
        body.setdefault("generationConfig", {})["maxOutputTokens"] = cap
    body["contents"] = [{"parts": parts}]
    err = None
    for i in range(7):
        CALLS.append(1)
        if len(CALLS) > MAX_CALLS:
            raise SystemExit(f"over {MAX_CALLS} requests in one run, stopping")
        try:
            r = urllib.request.Request(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                json.dumps(body).encode(),
                {"Content-Type": "application/json", "x-goog-api-key": os.environ["GEMINI_API_KEY"]})
            j = json.loads(urllib.request.urlopen(r, timeout=90).read())
            break
        except urllib.error.HTTPError as e:
            err = f"{e.code} {e.read()[:200]}"
            if e.code not in (429, 500, 502, 503, 504):
                raise RuntimeError(err)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = repr(e)
        time.sleep(2 ** i * random.uniform(0.5, 1.5))
    else:
        raise RuntimeError(f"gave up: {err}")
    if not j.get("candidates"):
        raise RuntimeError(f"no answer: {str(j)[:200]}")          # never read as silence
    c = j["candidates"][0]
    ps = (c.get("content") or {}).get("parts") or []
    u = j.get("usageMetadata") or {}
    out = dict(text=" ".join((q.get("audioTranscription") or {}).get("text") or q.get("text") or "" for q in ps).strip(),
               **{"in": u.get("promptTokenCount") or 0, "out": u.get("candidatesTokenCount") or 0}, finish=c.get("finishReason"))
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")   # arms may run side by side
    tmp.write_text(json.dumps(out))
    os.replace(tmp, path)
    return out


def dedupe(chains):
    """the shipped dedup.ts, run by node, fed as piece-ledger.ts feeds it: only the text of the piece right before, and
    nothing when the shared second is silent. chains of [(text, shares_a_second)] -> stored text per piece, per chain"""
    js = ("import {dedupeSliceText as d} from '%s';let s='';for await(const c of process.stdin)s+=c;"
          "console.log(JSON.stringify(JSON.parse(s).map(ch=>{let prev=null;return ch.map(([t,o])=>{"
          "const x=o?d(prev,t).text:t;prev=x||null;return x})})))"
          % (REPO / "supabase/functions/transcribe-slice/dedup.ts").as_uri())
    r = subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(chains), capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stderr)
    return json.loads(r.stdout)


def lead_in_silent(pcm):
    """lead-in.ts leadInIsSilent: the shared second stays 20 dB under the loudest 50 ms of the piece"""
    lv = [np.sqrt(np.mean(pcm[i:i + 800].astype(float) ** 2)) for i in range(0, len(pcm), 800)]
    return max(lv[:20]) < max(lv) * 0.1


def in_window(pieces):
    return [x for x in pieces if x[0] > WINDOW[0] and x[1][0][0] < WINDOW[1]]


def cut(a, parts):
    return np.concatenate([a[int(x * SR):int(y * SR)] for x, y in parts])


def transcripts(cache, ts, arm, model, workers):
    """track -> [(token, spans of its piece)] for the scored window, plus token totals. An answer cut at the output limit
    counts as no text: it is one phrase repeated thousands of times."""
    jobs, chains, when = [], {}, {}
    for t in ts:
        a, p = audio(cache, t), np.load(cache / "prob" / f"{t}.npy")
        for i, (_, parts, over) in enumerate(in_window(build(p, len(a) / SR, arm))):
            x = cut(a, parts)
            jobs.append((t, i, over and not lead_in_silent(x), x))
            when.setdefault(t, []).append(tuple(parts))
    with cf.ThreadPoolExecutor(workers) as ex:
        res = list(ex.map(lambda j: ask(cache, model, j[3]), jobs))
    bad = [r["finish"] for r in res if r["finish"] != "STOP"]
    for (t, i, over, _), r in zip(jobs, res):
        chains.setdefault(t, []).append([r["text"] if r["finish"] == "STOP" else "", over])
    text = {t: [(tok, span) for piece, span in zip(texts, when.get(t, [])) for tok in norm(piece)]
            for t, texts in zip(ts, dedupe([chains.get(t, []) for t in ts]))}
    return text, dict(calls=len(jobs), audio_s=round(sum(len(j[3]) for j in jobs) / SR), tok_in=sum(r["in"] for r in res),
                      tok_out=sum(r["out"] for r in res), not_stop=bad)


# ---------- scoring ----------
def align(ref, hyp, late=False):
    """Levenshtein in which a returned word may only stand for a word spoken in audio its piece contains (0.5 s slack).
    Of equally short matchings it takes the one crediting the later of two repeated words, or the earlier with late=True.
    ref: Words, hyp: [(token, spans)]. -> (hit per ref word, error per ref word, indexes of inserted hyp words)"""
    n, m, far = len(ref), len(hyp), 10 ** 6
    tok = np.array([h[0] for h in hyp], dtype=object)
    k = max([len(h[1]) for h in hyp], default=1)            # spans per piece, padded with an empty one
    lo, hi = (np.array([[x[e] for x in h[1]] + [pad] * (k - len(h[1])) for h in hyp]).reshape(m, k) for e, pad in ((0, 1e9), (1, -1e9)))
    cost = np.empty((n, m), np.int32)
    for i, w in enumerate(ref):
        cost[i] = np.where(((w.start < hi + 0.5) & (w.end > lo - 0.5)).any(1), (tok != w.tok).astype(np.int32), far)
    d = np.zeros((n + 1, m + 1), np.int32)
    d[:, 0], d[0] = np.arange(n + 1), np.arange(m + 1)
    for i in range(1, n + 1):
        base = np.minimum(d[i - 1, 1:] + 1, d[i - 1, :-1] + cost[i - 1])
        for j in range(1, m + 1):
            d[i, j] = min(base[j - 1], d[i, j - 1] + 1)
    hit, err, ins, i, j = [False] * n, ["del"] * n, [], n, m
    while i or j:
        if late and i and d[i, j] == d[i - 1, j] + 1:
            i -= 1
        elif late and j and d[i, j] == d[i, j - 1] + 1:
            j -= 1
            ins.append(j)
        elif i and j and d[i, j] == d[i - 1, j - 1] + cost[i - 1, j - 1]:
            i, j = i - 1, j - 1
            hit[i], err[i] = cost[i, j] == 0, "" if cost[i, j] == 0 else "sub"
        elif i and d[i, j] == d[i - 1, j] + 1:
            i -= 1
        else:
            j -= 1
            ins.append(j)
    return hit, err, ins


def scored_words(cache, t):
    """words around the window, so speech sent at its edges has something to match, and which of them are scored"""
    m, h = t.split("_")
    ws = [w for w in words(cache, m, agents(cache, m)[int(h)]) if WINDOW[0] - 15 <= w.start and w.end <= WINDOW[1] + 15]
    return ws, [WINDOW[0] <= w.start and w.end <= WINDOW[1] for w in ws]


def split_inserted(cache, t, hyp, ins):
    """Extra words inside the window: those a neighbour said while the piece was recorded (their voice reached this
    headset; each spoken word excuses one) and those nobody said."""
    m, h = t.split("_")
    other = [w for k, ag in agents(cache, m).items() if k != int(h) for w in words(cache, m, ag)]
    left, heard, none = {}, 0, 0
    for i in ins:
        tok, sp = hyp[i]
        if not WINDOW[0] <= (sp[0][0] + sp[-1][1]) / 2 <= WINDOW[1]:
            continue
        if sp not in left:
            left[sp] = collections.Counter(w.tok for w in other if any(w.end > a - 0.5 and w.start < b + 0.5 for a, b in sp))
        if left[sp][tok] > 0:
            left[sp][tok] -= 1
            heard += 1
        else:
            none += 1
    return heard, none


def boot(pairs, n=4000):
    """95% range of sum(a)/sum(b), resampling whole meetings (four microphones share a room)"""
    by = {}
    for m, x, y in pairs:
        by[m] = by.get(m, 0) + np.array([x, y], float)
    a = np.array(list(by.values()))
    r = np.random.default_rng(1742).integers(0, len(a), (n, len(a)))
    v = a[r, 0].sum(1) / np.maximum(1, a[r, 1].sum(1))
    return np.percentile(v, [2.5, 97.5])


# ---------- commands ----------
def c_fetch(a):
    (a.cache / "audio").mkdir(parents=True, exist_ok=True)
    if not (a.cache / "ann/words").exists():
        z = a.cache / "ann.zip"
        subprocess.run(["curl", "-sSfL", "--retry", "8", "--retry-all-errors", "-o", str(z), ANN], check=True)
        zipfile.ZipFile(z).extractall(a.cache / "ann")

    def one(t):
        m, h = t.split("_")
        out = a.cache / "audio" / f"{m}.Headset-{h}.wav"
        for _ in range(80):
            if out.exists():
                return
            part = str(out) + ".part"
            if subprocess.run(["curl", "-sfL", "--connect-timeout", "15", "-C", "-", "-o", part, AUDIO.format(m=m, h=h)]).returncode == 0:
                os.replace(part, out)
            else:
                time.sleep(8)
        raise SystemExit(f"could not fetch {t}")
    with cf.ThreadPoolExecutor(3) as ex:
        list(ex.map(one, tracks(a.meetings)))


def _vad(job):
    cache, t = job
    out = cache / "prob" / f"{t}.npy"
    if out.exists():
        return t
    import onnxruntime as ort, silero_vad
    o = ort.SessionOptions()
    o.intra_op_num_threads = o.inter_op_num_threads = 1
    net = ort.InferenceSession(str(Path(silero_vad.__file__).parent / "data/silero_vad.onnx"), o, providers=["CPUExecutionProvider"])
    a = audio(cache, t).astype(np.float32) / 32768
    p = np.empty(len(a) // FRAME, np.float32)
    st, ctx, sr = np.zeros((2, 1, 128), np.float32), np.zeros(64, np.float32), np.array(SR, np.int64)
    for i in range(len(p)):
        x = a[i * FRAME:(i + 1) * FRAME]
        r, st = net.run(None, {"input": np.concatenate([ctx, x])[None], "state": st, "sr": sr})
        p[i], ctx = r[0, 0], x[-64:]
    out.parent.mkdir(exist_ok=True)
    np.save(out, p)
    return t


def c_vad(a):
    from multiprocessing import Pool
    with Pool(7) as pool:
        for t in pool.imap_unordered(_vad, [(a.cache, t) for t in have(a)]):
            print(t, flush=True)


def have(a):
    ts = [t for t in tracks(a.meetings) if (a.cache / "audio" / f"{t.split('_')[0]}.Headset-{t.split('_')[1]}.wav").exists()]
    missing = len(a.meetings) * 4 - len(ts)
    if missing:
        print(f"WARNING: {missing} of {len(a.meetings) * 4} tracks are not on disk; results cover {len(ts)}", file=sys.stderr)
    return ts


def c_share(a):
    print(f"{'meeting':9}{'min':>6}{'silent':>8}{'own words':>11}" + "".join(f"{v:>9}" for v in [*VARIANTS, "alone", "own only", "2-person", "skip", "sk.alone", "sk.2-per"]) + "   billed minutes removed")
    tot = np.zeros(10 + len(VARIANTS))
    for m in a.meetings:
        row = np.zeros(10 + len(VARIANTS))
        for t in [t for t in have(a) if t.startswith(m)]:
            p = np.load(a.cache / "prob" / f"{t}.npy")
            dur = len(p) * FRAME / SR
            own = seconds([(0, merge([(w.start, w.end) for w in words(a.cache, m, agents(a.cache, m)[int(t[-1])])]), 0)])
            row += [dur, (p < 0.5).mean() * dur, own, seconds(pieces_shipped(dur)), *(seconds(build(p, dur, v)) for v in VARIANTS),
                    seconds(build(alone(a.cache, t, p), dur, "gated")), seconds(build(alone(a.cache, t, p, False), dur, "gated")), 0,
                    seconds(build(p, dur, "skip")), seconds(build(alone(a.cache, t, p), dur, "skip")), 0]
        if len([t for t in have(a) if t.startswith(m)]) != 4:
            row[-4] = row[-1] = np.nan                                           # no pair without all four tracks
        else:
            for hs in ((0, 1), (1, 0), (2, 3), (3, 2)):                          # four sides against four tracks
                q = pair(a.cache, m, hs)
                row[-4] += seconds(build(q, len(q) * FRAME / SR, "gated"))
                row[-1] += seconds(build(q, len(q) * FRAME / SR, "skip"))
        tot += row
        show(m, row)
    show("ALL", tot)
    probs = {t: np.load(a.cache / "prob" / f"{t}.npy") for t in have(a)}
    base = sum(seconds(pieces_shipped(len(p) * FRAME / SR)) for p in probs.values())
    v = [1 - sum(seconds(build(alone(a.cache, t, p, turn=k / 8), len(p) * FRAME / SR, "gated")) for t, p in probs.items()) / base for k in range(8)]
    print(f"alone, filling started at 8 different points: {min(v):.1%} to {max(v):.1%}")


def show(name, r):
    if r[0]:
        print(f"{name:9}{r[0] / 60:6.0f}{r[1] / r[0]:8.1%}{r[2] / r[0]:11.1%}" + "".join(f"{1 - x / r[3]:9.1%}" for x in r[4:]))


def c_arms(a):
    for arm in a.arms:
        _, u = transcripts(a.cache, have(a), arm, a.model, a.workers)
        print(arm, a.model, json.dumps(u), flush=True)


def c_score(a):
    ts = have(a)
    ref = {t: scored_words(a.cache, t) for t in ts}
    base, _ = transcripts(a.cache, ts, "shipped", a.model, a.workers)
    hits = {t: align(ref[t][0], base[t])[0] for t in ts}
    hits2 = {t: align(ref[t][0], base[t], late=True)[0] for t in ts}
    first = {t: [k for k, w in enumerate(ref[t][0]) if w.opens and ref[t][1][k]] for t in ts}
    nf, N = sum(map(len, first.values())), sum(sum(r[1]) for r in ref.values())
    print(f"{len(ts)} tracks, {N} words, {nf} utterances; model {a.model}")
    print(f"{'arm':9}{'own-word error':>15}{'all errors':>12}{'sub':>6}{'del':>6}{'nobody said':>13}{'neighbour':>11}{'first ok':>10}"
          f"{'lost':>12}{'other tie':>11}{'gained':>8}{'lost 95%':>14}{'not sent':>11}{'cut answers':>13}")
    for arm in a.arms:
        txt, use = transcripts(a.cache, ts, arm, a.model, a.workers)
        n, ok, gain, cutn, tie, pairs = collections.Counter(), 0, 0, 0, 0, []
        for t in ts:
            ws, inside = ref[t]
            h, err, ins = align(ws, txt[t])
            n.update(e for e, x in zip(err, inside) if x)
            near, none = split_inserted(a.cache, t, txt[t], ins)
            n.update({"near": near, "none": none})
            lost = [k for k in first[t] if hits[t][k] and not h[k]]
            h2 = align(ws, txt[t], late=True)[0]
            tie += sum(hits2[t][k] and not h2[k] for k in first[t])
            ok += sum(h[k] for k in first[t])
            gain += sum(h[k] and not hits[t][k] for k in first[t])
            pairs.append((t.split('_')[0], len(lost), len(first[t])))
            p = np.load(a.cache / "prob" / f"{t}.npy")
            sent = covered(build(p, len(p) * FRAME / SR, arm))
            cutn += sum(not sent(ws[k].start, ws[k].end) for k in first[t])
            if a.show:
                for k in lost:
                    print("   ", t, f"{ws[k].start:.2f}", "sent" if sent(ws[k].start, ws[k].end) else "NOT SENT",
                          " ".join(w.tok for w in ws[k:k + 5]))
        L, e = sum(x for _, x, _ in pairs), n["sub"] + n["del"] + n["none"]
        lo, hi = boot(pairs)
        print(f"{arm:9}{e / N:15.1%}{(e + n['near']) / N:12.1%}{n['sub']:6}{n['del']:6}{n['none']:13}{n['near']:11}{ok:10}{L:5} {L / nf:6.1%}"
              f"{tie:11}{gain:8}{lo:7.1%}-{hi:.1%}{cutn:5} {cutn / nf:5.1%}{len(use['not_stop']):13}")


def c_invented(a):
    """14 s pieces in which no human transcript has anyone speaking, whole length of every meeting"""
    jobs = []
    for m in a.meetings:
        ts = [t for t in have(a) if t.startswith(m)]
        every = [w for ag in agents(a.cache, m).values() for w in words_raw(a.cache, m, ag)]
        lo, hi = min(w[0] for w in every), max(w[1] for w in every)   # outside this nobody transcribed the room
        for t in ts:
            x = audio(a.cache, t)
            p = np.load(a.cache / "prob" / f"{t}.npy")
            for now, [(s, e)], _ in pieces_shipped(len(x) / SR):
                if e - s >= 5 and lo < s and e < hi and not any(w0 < e + 0.5 and w1 > s - 0.5 for w0, w1 in every):
                    jobs.append((t, s, x[int(s * SR):int(e * SR)], float(p[int(s * SR / FRAME):int(e * SR / FRAME)].max())))
    with cf.ThreadPoolExecutor(a.workers) as ex:
        res = list(ex.map(lambda j: ask(a.cache, a.model, j[2]), jobs))
    said = [(len(norm(r["text"])), j, r["text"]) for j, r in zip(jobs, res)]
    print(f"{a.model}: {len(jobs)} pieces with nobody speaking; {sum(n > 0 for n, _, _ in said)} got words, {sum(n for n, _, _ in said)} words in all")
    for n, j, txt in sorted(said, key=lambda z: -z[0])[:a.top]:
        if n:
            print(f"   {j[0]} {j[1]:.0f}s vad_max={j[3]:.2f} {n}w: {txt[:90]!r}")


def words_raw(cache, m, agent):
    """every annotated sound a mouth makes (fillers, laughter, coughs included): the strictest 'nobody speaks'"""
    return [(float(w.get("starttime")), float(w.get("endtime"))) for w in ET.parse(cache / f"ann/words/{m}.{agent}.words.xml").getroot()
            if w.get("starttime") and w.get("endtime") and w.get("punc") != "true"]


def c_bill(a):
    x = audio(a.cache, have(a)[0])
    n = 14 * SR
    rms = [np.abs(x[i:i + n].astype(float)).mean() for i in range(0, len(x) - n, n)]
    q, s = (x[int(f(rms)) * n:][:n] for f in (np.argmin, np.argmax))
    for k, v in {"speech 14 s": s, "quiet microphone 14 s": q, "digital silence 14 s": np.zeros(n, np.int16),
                 "speech 7 s": s[:n // 2], "speech 1 s": s[:SR], "speech 0.5 s": s[:SR // 2]}.items():
        r = ask(a.cache, a.model, v)
        print(f"{a.model} | {k:22} | in {r['in']:4} | out {r['out']:3} | {r['text'][:60]!r}")


def c_selftest(a):
    """no model call. Each check fails on the defect a review found in the first version."""
    f = FRAME / SR
    for t in have(a)[:6]:
        p = np.load(a.cache / "prob" / f"{t}.npy")
        for arm in ("gated", "skip"):
            full = build(p, len(p) * f, arm)
            for tick in range(13, 1300, 91):          # what was sent by a tick must not depend on what came later
                cutp = p[:int(tick / f)]
                early = [x for x in build(cutp, tick, arm) if x[0] <= tick - 13]
                assert early == [x for x in full if x[0] <= tick - 13], (t, arm, tick)
                q = p.copy()
                q[int(tick / f) + 1:] = 1.0            # loud speech right after the tick
                now = [x for x in build(q, len(q) * f, arm) if x[0] <= tick]
                assert now == [x for x in full if x[0] <= tick], (t, arm, tick, "saw the future")
        assert covered(pieces_shipped(100))(12.0, 14.5) and not covered([(13, [(0, 5)], False)])(4.9, 5.1)
    go = [Word(10, 10.2, "go", True), Word(200, 200.2, "go", True)]
    assert align(go, [("go", ((5.0, 19.0),))])[0] == [True, False] and align(go, [("go", ((190.0, 204.0),))])[0] == [False, True]
    yes = [Word(10, 10.2, "yes", True), Word(10.5, 10.7, "yes", False)]        # one answer, two readings
    assert [align(yes, [("yes", ((5.0, 19.0),))], late=x)[0] for x in (False, True)] == [[False, True], [True, False]]
    assert align([Word(615, 615.2, "yes", True)], [("yes", ((610, 611), (619, 620)))])[0] == [False]
    late = pieces_gated([(1, 12.84, 1.5), (12.492, 20, 13.024)], 26, GATE)      # known just after a cut: a marked repeat
    assert late[1][1][0][0] < late[0][1][-1][1] and late[1][2]
    assert pieces_gated([(13.26, 18, 12.992)], 26, GATE)[0][1][0][0] >= 10 and not pieces_gated([(13.26, 18, 12.992)], 26, GATE)[0][2]
    assert align(go, [])[1] == ["del", "del"]
    assert dedupe([[["we reached the actual", False], ["the actual screen on", False]], [["a b c d", False], ["c d e", True], ["", False], ["e f", True]]]) \
        == [["we reached the actual", "the actual screen on"], ["a b c d", "e", "", "e f"]]
    assert norm("Uh-huh, twenty-five L_C_D_ mm-hmm") == ["twenty", "five", "lcd"]
    print("selftest ok")


def c_channels(a):
    """four people, each at their own busiest 14 s, as four files and then as one file with four channels"""
    m = a.meetings[0]
    seg = []
    for h, ag in sorted(agents(a.cache, m).items()):
        x = [w.start for w in words(a.cache, m, ag)]
        s = max(range(60, int(max(x)) - 14, 7), key=lambda v: sum(v <= y < v + 14 for y in x))
        seg.append(audio(a.cache, f"{m}_{h}")[s * SR:(s + 14) * SR])
    for name, x, ch in [*((f"person {i} alone", x, 1) for i, x in enumerate(seg)), ("all four, 4 channels", np.stack(seg, 1).ravel(), 4)]:
        r = ask(a.cache, a.model, x, channels=ch)
        print(f"{name:22} | in {r['in']:4} | {len(norm(r['text'])):3} words | {r['text'][:70]!r}")


def c_runaway(a):
    for t in have(a):
        x, p = audio(a.cache, t), np.load(a.cache / "prob" / f"{t}.npy")
        for now, parts, _ in in_window(build(p, len(x) / SR, "shifted")):
            pcm = cut(x, parts)
            if ask(a.cache, a.model, pcm)["finish"] != "STOP":
                for cap, again in ((0, False), (0, True), (400, False)):
                    r = ask(a.cache, a.model, pcm, cap=cap, again=again)
                    print(f"{t} {parts[0][0]:.1f} s | cap {cap or 'none':>4} | out {r['out']:5} tokens ${r['out'] * OUT_USD:.3f} | {r['finish']}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["fetch", "vad", "share", "arms", "score", "invented", "bill", "channels", "runaway", "selftest"])
    ap.add_argument("--cache", type=Path, default=Path("~/.cache/cp-p1742-ami").expanduser())
    ap.add_argument("--dev", action="store_true", help="the settings meeting instead of the scored ones")
    ap.add_argument("--arms", nargs="+", default=["shipped", "gated", "shifted"], choices=["shipped", "shifted", "skip", *VARIANTS])
    ap.add_argument("--model", default="gemini-3.5-transcribe")
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--set", nargs="*", default=[], help="override gate settings, e.g. pre=0.3 (settings meeting only)")
    ap.add_argument("--show", action="store_true", help="print every lost first word")
    ap.add_argument("--top", type=int, default=12)
    a = ap.parse_args()
    if a.set and not a.dev:
        sys.exit("--set works with --dev only: the scored meetings run the frozen settings")
    GATE.update({k: float(v) for k, v in (x.split("=") for x in a.set)})
    GATE["onset"] = int(GATE["onset"])
    a.meetings = DEV if a.dev else TEST
    globals()[f"c_{a.cmd}"](a)
