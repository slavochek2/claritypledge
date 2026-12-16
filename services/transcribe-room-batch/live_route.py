"""
P1861: can a finished session post its live text as it is, or must it be cleaned?

The cleanup keeps only the loudest microphone in every second. It exists for people around one table, whose phones hear each
other. When every microphone hears only its own person there is nothing to remove, and the live text is already there.

Two halves:
  * pure: `evaluate` (is every microphone's live text complete, and do the microphones repeat each other?) and `blocks` (the text
    per speaker per minute, in the shape the cleanup posts). No I/O, all tested in tests/test_live_route.py.
  * `try_live`: reads what they need, saves the route BEFORE posting, and posts through the job's own post step.

The rule everywhere: any doubt, and any error in the check, is the cleanup. Logs and the saved record hold numbers and codes only.
All times are server-clock milliseconds.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from bisect import bisect_left
from dataclasses import dataclass, field
from datetime import datetime

import audio
import incomplete
import round_clean
import storage
from config import CHUNK_SECONDS, GCS_BUCKET

logger = logging.getLogger(__name__)


def _ms(value: str) -> int:
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)


# ── The bounds ──────────────────────────────────────────────────────────────────
OVERLAP_MAX_PCT = 5.0            # provisional: Decision Criteria 2 confirms or changes it before the switch goes on
RUN_WORDS = 4                    # a match is this many consecutive words ...
MATCH_WINDOW_MS = 20_000         # ... also said on another microphone within this time
# The share is over the whole session, so a few minutes of leaking in a long call would disappear in it. Two more checks, both
# provisional like the share, see a leak that is local or made of short sentences.
LOCAL_WORDS = 40                 # in any stretch of this many words of one microphone ...
LOCAL_MAX_MATCHED = 20           # ... this many repeated by another is a leak (a repeated-back sentence is shorter)
ECHO_MIN_WORDS = 3               # a piece that is nothing but this many words another microphone also has is an echo ...
ECHO_MAX = 1                     # ... one can be a real reply ("see you tomorrow"); more than that is a leak
JOIN_TOLERANCE_MS = 100          # two pieces of one run must meet; the device counts samples, so only rounding is allowed
SHORT_TAIL_MS = 200              # slice-recorder.ts FINAL_SLICE_MIN_MS (150) plus rounding: too short for a word, so not sent
ARCHIVE_TOLERANCE_MS = 300       # both count the same samples, so only rounding may make the saved audio longer
LIVE_CADENCE_MS = 13_000         # slice-recorder.ts SLICE_INTERVAL_MS
CADENCE_SLACK_MS = 7_000
TWO_DEVICES_MS = 3_000           # two runs of one person side by side for longer than this are two devices
# How wrong a piece's estimated time can be, for who may read it. Late: the device's request time limit (15 s) and a little; on a
# slow line every piece of a run can be late alike. Early: an audio clock that runs fast, a device clock that was set.
LATE_ALLOWANCE_MS = 16_000
EARLY_ALLOWANCE_MS = 2_000
STATS_MAX_MICS = 40              # the record keeps one number per microphone for this many; the database takes 4000 characters
# A late piece is admitted for 2 minutes after a Stop (transcribe-slice LATE_PIECE_GRACE_MS, gcs-signed-url the same for saved audio).
LATE_BOUND_MS = 130_000
WAV_HEADER_BYTES = 44

# Scripts written without spaces: the phrase check would see no matches and call the microphones separate. Read from the
# characters; nothing about a language is stored. Thai, Lao, Burmese, Khmer, Japanese kana, Chinese characters.
_SPACELESS = re.compile(
    "[฀-໿က-႟ꧠ-꧿ꩠ-ꩿក-៿᧠-᧿"
    "぀-ヿㇰ-ㇿ㐀-䶿一-鿿豈-﫿ｦ-ﾟ\U0001b000-\U0001b16f\U00020000-\U0003ffff]")


@dataclass(frozen=True)
class Piece:
    """One row of transcribe_live_pieces, with the text of its line."""
    member_id: str
    run_id: str
    sequence: int
    end_ms: int
    audio_ms: int
    is_last: bool
    outcome: str
    received_ms: int
    text: str | None = None       # None on a 'stored' piece: the line is gone


@dataclass
class Session:
    """Everything the decision reads."""
    window_start: int
    window_end: int
    members: list[str]
    joined: dict[str, int | None]
    ended: dict[str, int | None]
    pieces: list[Piece]
    archive_ms: dict[str, int | None]      # None: the saved audio's length cannot be read
    unlinked: int = 0                      # live lines with no piece behind them
    flushed: dict[str, bool] = field(default_factory=dict)   # did the device say it has sent everything? (not listed: yes)


@dataclass
class Decision:
    route: str                              # 'live' | 'cleanup' | 'wait'
    reason: str
    stats: dict = field(default_factory=dict)


# ── Time ────────────────────────────────────────────────────────────────────────

def runs_of(pieces: list[Piece]) -> list[list[Piece]]:
    """One member's pieces as runs, each in sequence order; the runs in the order they were started, which is not
    always the order they arrived in: a long piece uploads longer than the short run after it."""
    by_run: dict[str, list[Piece]] = {}
    for p in pieces:
        by_run.setdefault(p.run_id, []).append(p)
    return sorted((sorted(r, key=lambda p: p.sequence) for r in by_run.values()),
                  key=lambda r: (piece_times(r)[0][0], r[0].run_id))


def piece_times(run: list[Piece]) -> list[tuple[int, int]]:
    """(start, end) of each piece of a run on the server's clock.

    A piece cannot arrive before it was spoken, so received - end_ms is never earlier than the run's true start. The smallest
    such value over this piece and every later one is the closest bound, and it stays right when the device's audio stood
    still for a while (a sleeping phone): that only ever moves the start later.
    """
    out: list[tuple[int, int]] = []
    origin: int | None = None
    for p in reversed(run):
        bound = p.received_ms - p.end_ms
        origin = bound if origin is None else min(origin, bound)
        out.append((origin + p.end_ms - p.audio_ms, origin + p.end_ms))
    return out[::-1]


# ── Was anything lost? ──────────────────────────────────────────────────────────

def _run_fault(run: list[Piece]) -> str | None:
    """Why a run's pieces do not cover everything from its start to its last piece."""
    covered = 0
    for i, p in enumerate(run):
        if p.sequence != i:
            return "lost_piece"
        if p.outcome == "stored" and p.text is None:
            return "lost_piece"
        if p.is_last and i != len(run) - 1:
            return "lost_piece"                 # something came after the piece that said it was the last
        allowed = SHORT_TAIL_MS if p.outcome == "end" else JOIN_TOLERANCE_MS
        if p.end_ms < covered or p.end_ms - p.audio_ms > covered + allowed:
            return "lost_piece"                 # a late timer: the device had already overwritten the audio in between
        covered = p.end_ms
    return None


def member_fault(s: Session, member: str, settled: bool) -> str | None:
    """None: this microphone's live text is complete. 'wait': only the closing piece is missing and may still come.
    Anything else is the reason it is not known to be complete."""
    pieces = [p for p in s.pieces if p.member_id == member]
    if not pieces:
        return "no_answer"
    runs = runs_of(pieces)
    for run in runs:
        fault = _run_fault(run)
        if fault:
            return fault
    times = [piece_times(run) for run in runs]
    for a, b in zip(times, times[1:]):
        if a[-1][1] - b[0][0] > TWO_DEVICES_MS:
            return "two_devices"
    if any(not run[-1].is_last for run in runs[:-1]):
        return "not_closed"
    if not runs[-1][-1].is_last:
        if not settled:
            return "wait"
        # The device never said it had finished. Known complete only if no piece was due after the last one, and (below) the
        # saved audio holds nothing more.
        ended = s.ended.get(member)
        until = s.window_end if ended is None else min(ended, s.window_end)
        if until - times[-1][-1][1] > LIVE_CADENCE_MS + CADENCE_SLACK_MS:
            return "not_closed"
    saved = s.archive_ms.get(member)
    if saved is None:
        return "no_answer"
    if saved > sum(run[-1].end_ms for run in runs) + ARCHIVE_TOLERANCE_MS:
        return "archive_longer"                 # a whole run, or a tail, that only the saved audio has
    return None


# ── Do the microphones repeat each other? ───────────────────────────────────────

def words_of(text: str) -> list[str]:
    """Lower case, no punctuation, apostrophes joined ("don't" = "dont"), anything else between letters a space."""
    t = unicodedata.normalize("NFKC", text).casefold()
    t = re.sub(r"(?<=\w)['’ʼ](?=\w)", "", t)
    return re.findall(r"[^\W_]+", t)


def timed_lines(pieces: list[Piece]) -> list[list[tuple[str, int]]]:
    """One microphone's words, piece by piece in the order they were said. A word's time is its share of the way through its
    piece."""
    out: list[list[tuple[str, int]]] = []
    for run in runs_of(pieces):
        for (a, b), p in zip(piece_times(run), run):
            ws = words_of(p.text or "")
            if ws:
                out.append([(w, a + (b - a) * i // len(ws)) for i, w in enumerate(ws)])
    return out


def timed_words(pieces: list[Piece]) -> list[tuple[str, int]]:
    """The same as one sequence, so a phrase split across two pieces still matches."""
    return [w for line in timed_lines(pieces) for w in line]


def _near(times: list[int] | None, at: int) -> bool:
    if not times:
        return False
    k = bisect_left(times, at - MATCH_WINDOW_MS)
    return k < len(times) and times[k] <= at + MATCH_WINDOW_MS


def matched_words(own: list[tuple[str, int]], others: list[list[tuple[str, int]]]) -> set[int]:
    """Which of `own` words are inside a run of RUN_WORDS that another microphone also has within MATCH_WINDOW_MS."""
    heard: dict[tuple[str, ...], list[int]] = {}
    for other in others:
        for i in range(len(other) - RUN_WORDS + 1):
            heard.setdefault(tuple(w for w, _ in other[i:i + RUN_WORDS]), []).append(other[i][1])
    for times in heard.values():
        times.sort()
    matched: set[int] = set()
    for i in range(len(own) - RUN_WORDS + 1):
        if _near(heard.get(tuple(w for w, _ in own[i:i + RUN_WORDS])), own[i][1]):
            matched.update(range(i, i + RUN_WORDS))
    return matched


def overlap_pct(own: list[tuple[str, int]], others: list[list[tuple[str, int]]]) -> float:
    """Percent of `own` words another microphone repeats."""
    return 100.0 * len(matched_words(own, others)) / len(own) if own else 0.0


def densest(matched: set[int]) -> int:
    """The most matched words in any LOCAL_WORDS consecutive words."""
    order = sorted(matched)
    return max((bisect_left(order, i + LOCAL_WORDS) - k for k, i in enumerate(order)), default=0)


def echoes(lines: list[list[tuple[str, int]]], others: list[list[tuple[str, int]]]) -> int:
    """How many pieces are nothing but words another microphone also has, in the same order, at about the same time. Finds the
    short leaked sentences a run of RUN_WORDS cannot."""
    found = 0
    for line in lines:
        ws = [w for w, _ in line]
        if len(ws) < ECHO_MIN_WORDS:
            continue
        if any([w for w, _ in other[i:i + len(ws)]] == ws and abs(other[i][1] - line[0][1]) <= MATCH_WINDOW_MS
               for other in others for i in range(len(other) - len(ws) + 1) if other[i][0] == ws[0]):
            found += 1
    return found


# ── Who may read which minute ───────────────────────────────────────────────────

def crosses_a_readers_line(s: Session) -> bool:
    """May a piece with words lie on both sides of the minute another person's history starts or stops at?

    History is cut at whole minutes: a reader sees from the minute they joined in to the minute they left in. The cleanup cuts
    the audio at exactly that point. A live piece is up to 14 s of words with one time, so a piece across the line would hide
    words from someone who was there, or show words from before they came.
    """
    size = round_clean.CHUNK_S * 1000
    lines: set[int] = set()
    for reader in s.members:
        joined, ended = s.joined.get(reader), s.ended.get(reader)
        if joined is not None:
            lines.add(s.window_start + (joined - s.window_start) // size * size)
        if ended is not None:
            lines.add(s.window_start - (s.window_start - ended) // size * size)
    lines = {at for at in lines if s.window_start < at < s.window_end}
    if not lines:
        return False
    for member in s.members:
        came, left = s.joined.get(member), s.ended.get(member)
        for run in runs_of([p for p in s.pieces if p.member_id == member]):
            for (start, end), p in zip(piece_times(run), run):
                if not (p.text or "").strip():
                    continue
                low, high = start - LATE_ALLOWANCE_MS, end + EARLY_ALLOWANCE_MS
                # within the speaker's own stay, so their own lines never count
                low, high = max(low, came if came is not None else low), min(high, left if left is not None else high)
                if any(low < at < high for at in lines):
                    return True
    return False


# ── The decision ────────────────────────────────────────────────────────────────

def evaluate(s: Session, now_ms: int) -> Decision:
    """live only when every microphone's live text is known complete, can be compared by words, has words, and does not repeat
    another microphone. `wait` only when something may still come: a closing piece, or a device that has not said it is done (it
    may be sending a run the server has not seen any piece of)."""
    settled = now_ms >= s.window_end + LATE_BOUND_MS
    stats: dict = {"mics": len(s.members), "pieces": len(s.pieces),
                   "live_s": sum(r[-1].end_ms for m in s.members for r in runs_of([p for p in s.pieces if p.member_id == m])) // 1000,
                   "saved_s": sum(v or 0 for v in s.archive_ms.values()) // 1000}
    if not s.members:
        return Decision("cleanup", "no_answer", stats)
    faults = [member_fault(s, m, settled) for m in s.members]
    stats["mics_incomplete"] = sum(1 for f in faults if f)
    hard = [f for f in faults if f and f != "wait"]
    if hard:
        return Decision("cleanup", hard[0], stats)
    if s.unlinked:
        stats["unlinked"] = s.unlinked
        if settled:
            return Decision("cleanup", "no_answer", stats)      # lines nobody accounts for: a client from before the pieces
    if any(faults) or s.unlinked or (not settled and not all(s.flushed.get(m, True) for m in s.members)):
        return Decision("wait", "last_piece", stats)
    if any(_SPACELESS.search(p.text or "") for p in s.pieces):
        return Decision("cleanup", "script", stats)
    lines = [timed_lines([p for p in s.pieces if p.member_id == m]) for m in s.members]
    said = [[w for line in own for w in line] for own in lines]
    stats["words"] = [len(w) for w in said]
    if not any(said):
        return Decision("cleanup", "no_words", stats)
    others = [said[:i] + said[i + 1:] for i in range(len(said))]
    matched = [matched_words(own, rest) for own, rest in zip(said, others)]
    pct = [100.0 * len(hit) / len(own) if own else 0.0 for hit, own in zip(matched, said)]
    stats["overlap_pct"] = [round(v, 1) for v in pct]
    stats["densest"] = [densest(hit) for hit in matched]
    stats["echoes"] = [echoes(own, rest) for own, rest in zip(lines, others)]
    if max(pct) >= OVERLAP_MAX_PCT or max(stats["densest"]) >= LOCAL_MAX_MATCHED or max(stats["echoes"]) > ECHO_MAX:
        return Decision("cleanup", "overlap", stats)
    if crosses_a_readers_line(s):
        return Decision("cleanup", "late_join", stats)
    return Decision("live", "separate", stats)


def blocks(s: Session) -> list[dict]:
    """The live text in the cleanup's shape: at most one block per speaker per minute, counted from the window's start.

    A block carries the time the words were SPOKEN: the piece's start, kept inside the speaker's own stay so their first and last words stay in
    their own history. A session where that could move words across another reader's line never gets here
    (`crosses_a_readers_line`). Within a block the words keep the order of the runs and their numbers, never of arrival.
    """
    size = round_clean.CHUNK_S * 1000
    found: dict[tuple[int, str], list[str]] = {}
    for member in s.members:
        joined, ended = s.joined.get(member), s.ended.get(member)
        low = max(s.window_start, joined if joined is not None else s.window_start)
        high = max(low, min(s.window_end, ended if ended is not None else s.window_end) - 1)
        for run in runs_of([p for p in s.pieces if p.member_id == member]):
            for (start, _), p in zip(piece_times(run), run):
                if not (p.text or "").strip():
                    continue
                at = min(max(start, low), high)
                chunk = s.window_start + (at - s.window_start) // size * size
                found.setdefault((chunk, member), []).append(p.text.strip())
    return [{"member_id": member, "chunk_ms": chunk, "text": " ".join(said)}
            for (chunk, member), said in sorted(found.items())]


def missing_tail(s: Session) -> list[str]:
    """Who the cleanup would name as incomplete (P1604 decision 4): their last audio is well before their own end. The saved
    audio has no more than the live text, so cleaning would bring nothing back, but the mark is still owed."""
    last = {m: max(piece_times(run)[-1][1] for run in runs_of(own)) for m in s.members if (own := [p for p in s.pieces if p.member_id == m])}
    return incomplete.incomplete_member_ids(s.members, last, s.ended, s.window_end, {m: j for m, j in s.joined.items() if j is not None})


# ── Reading, saving, posting ────────────────────────────────────────────────────

def saved_audio_ms(refs_sizes: list[tuple[int, str, int | None]]) -> int | None:
    """How much audio one microphone saved, from (number, object name, bytes): every chunk is its own 16 kHz 16-bit mono WAV.
    A missing number counts as a whole chunk (the longest it can have been). None when a chunk is in another format."""
    total = 0
    expected = 0
    for number, name, size in sorted(refs_sizes):
        if size is None or not name.endswith(".wav"):
            return None
        total += (number - expected) * CHUNK_SECONDS * 1000
        total += max(0, size - WAV_HEADER_BYTES) * 1000 // (audio.TARGET_SAMPLE_RATE * audio.BYTES_PER_SAMPLE)
        expected = number + 1
    return total


def load_session(segment: dict, room_id: str, code: str | None) -> Session:
    members = sorted(segment["member_ids"])
    # First: a device that has said it is done had sent everything, so all of it is in what is read after this.
    flushed = storage.load_flushed(members)
    # Pieces first: a line is stored before its piece, so every piece read here has its line below. A line that lands in between
    # is counted as unlinked, which only makes the job look again.
    rows = storage.load_live_pieces(members)
    lines = {r["id"]: r["text"] for r in storage.load_live_lines(room_id, members)}
    pieces = [Piece(member_id=r["member_id"], run_id=r["run_id"], sequence=r["sequence"], end_ms=r["end_ms"], audio_ms=r["audio_ms"],
                    is_last=r["is_last"], outcome=r["outcome"], received_ms=_ms(r["received_at"]),
                    text=lines.get(r.get("message_id"))) for r in rows]
    if not audio.validate_room_code(code):
        saved: dict[str, int | None] = {m: None for m in members}
    else:
        objects = audio.list_room_objects_sized(GCS_BUCKET, code)
        sizes = {name: size for name, _, size in objects}
        listing = [(name, created) for name, created, _ in objects]
        saved = {m: saved_audio_ms([(c.number, c.object_name, sizes.get(c.object_name))
                                    for c in audio.select_member_chunks(listing, code, m)]) for m in members}
    joined = storage.load_joined(members)
    ended = storage.load_capture_ended(members)
    linked = {r.get("message_id") for r in rows}
    return Session(window_start=segment["start_ms"], window_end=segment["end_ms"], members=members,
                   joined={m: _ms(joined[m]) if joined.get(m) else None for m in members},
                   ended={m: _ms(ended[m]) if ended.get(m) else None for m in members},
                   pieces=pieces, archive_ms=saved, unlinked=sum(1 for i in lines if i not in linked), flushed=flushed)


def _whole_session(job: dict, segments: list[dict]) -> dict | None:
    """The one stretch of a session without rounds: everyone's words, everyone compared. Anything else had rounds."""
    if job.get("kind") != "room" or job.get("place") not in ("session", "end") or len(segments) != 1:
        return None
    seats = {s["member_id"] for s in (job.get("seats") or [])}
    seg = segments[0]
    return seg if set(seg["member_ids"]) == set(seg["compare_ids"]) == seats else None


def _decide(job: dict, segments: list[dict], codes: dict, now_ms: int) -> tuple[Decision, Session | None]:
    segment = _whole_session(job, segments)
    if segment is None:
        return Decision("cleanup", "rounds"), None
    if not storage.live_route_enabled():
        return Decision("cleanup", "switched_off"), None
    session = load_session(segment, job["room_id"], codes.get(job["room_id"]))
    return evaluate(session, now_ms), session


def try_live(job: dict, attempts: int, segments: list[dict], codes: dict, now_ms: int) -> str:
    """'posted' (the live text is in and the job can finish), 'wait' (a closing piece may still come), or 'cleanup'.

    The route is saved before anything is posted. A retry is checked again from the start: a saved cleanup stays one, text that is
    already posted is left alone, and a saved live route with nothing posted yet may still become the cleanup (a line was
    deleted meanwhile, the switch went off). An error while CHECKING is the cleanup; an error while SAVING or POSTING raises, and
    the job retries as any other failure does.
    """
    if "route" not in job:
        return "cleanup"                        # a database from before routes
    job_id = job["id"]
    saved = job.get("route")
    if saved == "cleanup":
        return "cleanup"
    if saved == "live":
        told = storage.decide_clean_route(job_id, attempts, "live", "separate", {})
        if told["posted"]:
            logger.info("round job %s: live text was already posted, nothing added", job_id)
            return "posted"
    try:
        decision, session = _decide(job, segments, codes, now_ms)
        items = blocks(session) if decision.route == "live" else []
        missing = missing_tail(session) if decision.route == "live" else []
    except Exception as err:  # noqa: BLE001 - any error in the check is the cleanup
        logger.warning("round job %s: route check failed with %s", job_id, type(err).__name__)
        decision, items, missing = Decision("cleanup", "check_error"), [], []
    if decision.route == "wait":
        logger.info("round job %s: waiting for a closing piece", job_id)
        return "wait"
    stats = {k: v[:STATS_MAX_MICS] if isinstance(v, list) else v for k, v in decision.stats.items()}
    told = storage.decide_clean_route(job_id, attempts, decision.route, decision.reason, stats)
    logger.info("round job %s: route=%s reason=%s stats=%s", job_id, told["route"], told["reason"], stats)
    if told["route"] != "live":
        return "cleanup"
    extra = {"incomplete_ids": missing} if missing else {}
    posted = storage.post_clean_round(job_id, attempts, items, route="live", **extra)
    logger.info("round job %s: posted the live text (blocks=%d, posted=%s)", job_id, len(items), posted)
    return "posted"
