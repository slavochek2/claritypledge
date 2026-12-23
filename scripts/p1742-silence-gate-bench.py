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

Keys: GEMINI_API_KEY from the environment. Use a tooling key, never the production ones.
"""
import argparse, base64, concurrent.futures as cf, hashlib, json, os, re, struct, subprocess, sys, threading, time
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
FILLERS = {"um", "uh", "mm", "hmm", "er", "erm", "mmhmm", "uhhuh", "mmm", "uhm"}
AUDIO_USD, OUT_USD, AUDIO_TPS = 2.0e-6, 12.0e-6, 25   # gemini-3.5-transcribe, metered-services.md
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
    text = re.sub(r"<[^>]*>", " ", text.lower().replace("’", "'")).replace("-", "")
    toks = (re.sub(r"[^\w]", "", x.replace("'", "")) for x in text.split())
    return [x for x in toks if x and x not in FILLERS]


def words(cache, m, agent):
    """(start, end, normalised token) of every spoken word of one person, fillers left out"""
    out = []
    for w in ET.parse(cache / f"ann/words/{m}.{agent}.words.xml").getroot().iter("w"):
        if w.get("punc") == "true" or w.get("starttime") is None or w.get("endtime") is None:
            continue
        for tok in norm(w.text or ""):
            out.append((float(w.get("starttime")), float(w.get("endtime")), tok))
    return sorted(out)


def first_words(ws):
    """indexes of words that open an utterance: at least 1 s since the person's previous word"""
    return [i for i, w in enumerate(ws) if i == 0 or w[0] - ws[i - 1][1] >= 1.0]


# ---------- the gate ----------
def spans(p, g):
    """Causal: [(start_s, end_s, seen_s)]. seen_s is when the gate opened, i.e. when a device would know."""
    f, out, i, n = FRAME / SR, [], 0, len(p)
    while i < n:
        if p[i] >= g["on"] and i + g["onset"] <= n and (p[i:i + g["onset"]] >= g["on"]).all():
            last = j = i
            while j < n and (j - last) * f <= g["hang"]:
                if p[j] >= g["off"]:
                    last = j
                j += 1
            s, e = max(0.0, i * f - g["pre"]), min(n * f, (last + 1) * f + g["hang"])
            if out and s <= out[-1][1]:
                out[-1] = (out[-1][0], e, out[-1][2])
            else:
                out.append((s, e, (i + g["onset"]) * f))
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


def pieces_gated(sp, dur, g):
    """same cadence; each tick sends only voiced audio not sent yet, or nothing"""
    out, sent, t, k = [], 0.0, TICK, 0
    while True:
        now, parts, over = min(t, dur), [], False
        for s, e, seen in sp:
            if seen > now or e <= sent:
                continue
            a, b = max(s, sent), min(e, now)
            if b > a:
                if s < sent and not parts:         # speech ran across the last cut
                    a, over = max(0.0, a - LEAD), True
                parts.append((a, b))
        if parts:
            short = g["min_piece"] - sum(b - a for a, b in parts)
            if short > 0 and not over:              # a clip under about 1 s makes the model invent words
                a, b = parts[0]
                parts[0] = (max(sent, a - short, 0.0), b)
            sent = parts[-1][1]
            out.append((now, parts, over))
        if now >= dur:
            return out
        t += TICK


def build(p, dur, arm):
    if arm == "shipped":
        return pieces_shipped(dur)
    if arm == "shifted":
        return pieces_shipped(dur, TICK / 2)
    if arm == "skip":                      # today's pieces, untouched, minus those with no voice in them
        sp = spans(p, GATE)
        return [x for x in pieces_shipped(dur) if any(s < x[1][0][1] and e > x[1][0][0] for s, e, _ in sp)]
    g = {**GATE, **VARIANTS[arm]}
    return pieces_gated(spans(p, g), dur, g)


def mark(cache, m, headsets, n, margin=0.3):
    """frames within `margin` of any sound these people made"""
    keep, ag = np.zeros(n, bool), agents(cache, m)
    for h in headsets:
        for s, e in words_raw(cache, m, ag[h]):
            keep[max(0, int((s - margin) * SR / FRAME)):int((e + margin) * SR / FRAME) + 1] = True
    return keep


def alone(cache, t, p, strict=True):
    """Estimate for a call, where each person sits alone: this track without the neighbours its headset also hears.
    strict: only moments when somebody else speaks and this person does not are silenced, so breath, typing and other
    false alarms still cost money. Not strict: voice counts only near this person's own sounds."""
    m, h = t.split("_")
    own = mark(cache, m, [int(h)], len(p))
    if not strict:
        return np.where(own, p, 0)
    return np.where(own | ~mark(cache, m, [k for k in agents(cache, m) if k != int(h)], len(p)), p, 0)


def pair(cache, m, hs):
    """Estimate for a two-person call: two people of the meeting taken as one, so each side talks about half the time."""
    ps = [alone(cache, f"{m}_{h}", np.load(cache / "prob" / f"{m}_{h}.npy")) for h in hs]
    n = min(map(len, ps))
    return np.maximum(ps[0][:n], ps[1][:n])


def seconds(pieces):
    return sum(b - a for _, parts, _ in pieces for a, b in parts)


def covered(pieces, a, b):
    return any(x <= a and b <= y for _, parts, _ in pieces for x, y in merge(parts))


def merge(parts):
    out = []
    for a, b in sorted(parts):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(b, out[-1][1]))
        else:
            out.append((a, b))
    return out


# ---------- models ----------
def to_wav(pcm):
    d = pcm.astype("<i2").tobytes()
    return (b"RIFF" + struct.pack("<I", 36 + len(d)) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 1, 1, SR, SR * 2, 2, 16) + b"data" + struct.pack("<I", len(d)) + d)


def ask(cache, model, pcm):
    """-> {text, in, out, finish}; an empty answer is a result, a failed call raises"""
    w = to_wav(pcm)
    path = cache / "answers" / (hashlib.sha256(f"{model}|{PROMPT}|".encode() + w).hexdigest() + ".json")
    if path.exists():
        return json.loads(path.read_text())
    parts, body = [{"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(w).decode()}}], {}
    if "transcribe" not in model:          # gemini-3.5-transcribe takes audio and nothing else
        parts.append({"text": PROMPT})
        body["generationConfig"] = {"temperature": 0}
    body["contents"] = [{"parts": parts}]
    err = None
    for i in range(7):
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
        time.sleep(2 ** i)
    else:
        raise RuntimeError(f"gave up: {err}")
    c = (j.get("candidates") or [{}])[0]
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
    """the shipped dedup.ts, run by node: chains of [(text, overlaps_previous)] -> stored text per piece, per chain"""
    js = ("import {dedupeSliceText as d} from '%s';let s='';for await(const c of process.stdin)s+=c;"
          "console.log(JSON.stringify(JSON.parse(s).map(ch=>{let prev='';const out=[];for(const [t,o] of ch){"
          "const x=o?d(prev,t).text:t;out.push(x);if(x)prev=x;else if(!t)prev='';}return out})))"
          % (REPO / "supabase/functions/transcribe-slice/dedup.ts").as_uri())
    r = subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(chains), capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stderr)
    return json.loads(r.stdout)


def in_window(pieces):
    return [x for x in pieces if WINDOW[0] < x[0] <= WINDOW[1] + TICK and x[1][0][0] < WINDOW[1]]


def cut(a, parts):
    return np.concatenate([a[int(x * SR):int(y * SR)] for x, y in parts])


def transcripts(cache, ts, arm, model, workers):
    """track -> [(token, start, end of its piece)] for the scored window, plus token totals"""
    jobs, chains, when = [], {}, {}
    for t in ts:
        a, p = audio(cache, t), np.load(cache / "prob" / f"{t}.npy")
        for i, (_, parts, over) in enumerate(in_window(build(p, len(a) / SR, arm))):
            jobs.append((t, i, over, cut(a, parts)))
            when.setdefault(t, []).append((parts[0][0], parts[-1][1]))
    with cf.ThreadPoolExecutor(workers) as ex:
        res = list(ex.map(lambda j: ask(cache, model, j[3]), jobs))
    bad = [r["finish"] for r in res if r["finish"] != "STOP"]
    for (t, i, over, _), r in zip(jobs, res):
        chains.setdefault(t, []).append([r["text"], over])
    text = {t: [(tok, *span) for piece, span in zip(texts, when.get(t, [])) for tok in norm(piece)]
            for t, texts in zip(ts, dedupe([chains.get(t, []) for t in ts]))}
    return text, dict(calls=len(jobs), audio_s=round(sum(len(j[3]) for j in jobs) / SR), tok_in=sum(r["in"] for r in res),
                      tok_out=sum(r["out"] for r in res), not_stop=bad)


# ---------- scoring ----------
def align(ref, hyp):
    """Levenshtein. -> (hit per ref word, substitutions, deletions, indexes of inserted hyp words)"""
    n, m = len(ref), len(hyp)
    d = np.zeros((n + 1, m + 1), np.int32)
    d[:, 0], d[0] = np.arange(n + 1), np.arange(m + 1)
    H = np.array(hyp, dtype=object)
    for i in range(1, n + 1):
        base = np.minimum(d[i - 1, 1:] + 1, d[i - 1, :-1] + (H != ref[i - 1]) if m else 0)
        row = d[i]
        for j in range(1, m + 1):
            row[j] = min(base[j - 1], row[j - 1] + 1)
    hit, s, x, ins, i, j = [False] * n, 0, 0, [], n, m
    while i or j:
        if i and j and d[i, j] == d[i - 1, j - 1] + (ref[i - 1] != hyp[j - 1]):
            hit[i - 1] = ref[i - 1] == hyp[j - 1]
            s += not hit[i - 1]
            i, j = i - 1, j - 1
        elif i and d[i, j] == d[i - 1, j] + 1:
            x, i = x + 1, i - 1
        else:
            j -= 1
            ins.append(j)
    return hit, s, x, ins


def scored_words(cache, t):
    m, h = t.split("_")
    ws = words(cache, m, agents(cache, m)[int(h)])
    firsts = set(first_words(ws))
    keep = [i for i, w in enumerate(ws) if WINDOW[0] <= w[0] and w[1] <= WINDOW[1]]
    return [ws[i] for i in keep], [k for k, i in enumerate(keep) if i in firsts]


def split_inserted(cache, t, hyp, ins):
    """Inserted words a neighbour said during that piece (their voice reached this headset) against words nobody said."""
    m, h = t.split("_")
    other = [w for k, ag in agents(cache, m).items() if k != int(h) for w in words(cache, m, ag)]
    near = {}
    for i in ins:
        tok, a, b = hyp[i]
        if (a, b) not in near:
            near[a, b] = {w[2] for w in other if w[1] > a - 1 and w[0] < b + 1}
    heard = sum(hyp[i][0] in near[hyp[i][1:]] for i in ins)
    return heard, len(ins) - heard


def boot(pairs, n=4000):
    """95% range of sum(a)/sum(b), resampling whole tracks"""
    a = np.array(pairs, float)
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
            own = seconds([(0, merge([(s, e) for s, e, _ in words(a.cache, m, agents(a.cache, m)[int(t[-1])])]), 0)])
            row += [dur, (p < 0.5).mean() * dur, own, seconds(pieces_shipped(dur)), *(seconds(build(p, dur, v)) for v in VARIANTS),
                    seconds(build(alone(a.cache, t, p), dur, "gated")), seconds(build(alone(a.cache, t, p, False), dur, "gated")), 0,
                    seconds(build(p, dur, "skip")), seconds(build(alone(a.cache, t, p), dur, "skip")), 0]
        if len([t for t in have(a) if t.startswith(m)]) == 4:
            for hs in ((0, 1), (2, 3)):
                q = pair(a.cache, m, hs)
                row[-4] += 2 * seconds(build(q, len(q) * FRAME / SR, "gated"))   # two sides against four tracks
                row[-1] += 2 * seconds(build(q, len(q) * FRAME / SR, "skip"))
        tot += row
        show(m, row)
    show("ALL", tot)


def show(name, r):
    if r[0]:
        print(f"{name:9}{r[0] / 60:6.0f}{r[1] / r[0]:8.1%}{r[2] / r[0]:11.1%}" + "".join(f"{1 - x / r[3]:9.1%}" for x in r[4:]))


def c_arms(a):
    for arm in a.arms:
        _, u = transcripts(a.cache, have(a), arm, a.model, a.workers)
        print(arm, a.model, json.dumps(u), flush=True)


def c_score(a):
    ts = have(a)
    base, _ = transcripts(a.cache, ts, "shipped", a.model, a.workers)
    ref = {t: scored_words(a.cache, t) for t in ts}
    hits = {t: align([w[2] for w in ref[t][0]], [w[0] for w in base[t]])[0] for t in ts}
    nf = sum(len(ref[t][1]) for t in ts)
    print(f"{len(ts)} tracks, {sum(len(r[0]) for r in ref.values())} words, {nf} utterances; model {a.model}")
    print(f"{'arm':9}{'own-word error':>15}{'sub':>6}{'del':>6}{'nobody said':>13}{'neighbour':>11}{'first ok':>10}{'lost':>12}{'gained':>8}{'lost 95%':>14}{'audio cut':>11}")
    for arm in a.arms:
        txt, _ = transcripts(a.cache, ts, arm, a.model, a.workers)
        S = D = I = B = N = ok = gain = cutn = 0
        pairs = []
        for t in ts:
            ws, fi = ref[t]
            h, s, d, ins = align([w[2] for w in ws], [w[0] for w in txt[t]])
            near, none = split_inserted(a.cache, t, txt[t], ins)
            S, D, I, B, N = S + s, D + d, I + none, B + near, N + len(ws)
            lost = [k for k in fi if hits[t][k] and not h[k]]
            ok += sum(h[k] for k in fi)
            gain += sum(h[k] and not hits[t][k] for k in fi)
            pairs.append((len(lost), len(fi)))
            p = np.load(a.cache / "prob" / f"{t}.npy")
            pc = build(p, len(p) * FRAME / SR, arm)
            cutn += sum(not covered(pc, *ws[k][:2]) for k in fi)
            if a.show:
                for k in lost:
                    print("   ", t, f"{ws[k][0]:.2f}", "AUDIO CUT" if not covered(pc, *ws[k][:2]) else "sent",
                          " ".join(w[2] for w in ws[k:k + 5]))
        L = sum(x for x, _ in pairs)
        lo, hi = boot(pairs)
        print(f"{arm:9}{(S + D + I) / N:15.1%}{S:6}{D:6}{I:13}{B:11}{ok:10}{L:5} {L / nf:6.1%}{gain:8}{lo:7.1%}-{hi:.1%}{cutn:5} {cutn / nf:5.1%}")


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


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["fetch", "vad", "share", "arms", "score", "invented", "bill"])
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
