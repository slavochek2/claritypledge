"""P1861: which way a finished session goes. Storage, audio listing and Gemini are stubs; nothing leaves the process.

The invariant behind every case: any doubt, and any error in the check, is the cleanup."""

import json
import sys
import types
from dataclasses import replace

import pytest

sys.modules.setdefault("storage", types.ModuleType("storage"))
gem = types.ModuleType("gemini_client")


class TranscriptionError(Exception):
    def __init__(self, status=0, retryable=False):
        self.status, self.retryable = status, retryable


gem.TranscriptionError = TranscriptionError
gem.transcribe_segment = lambda wav: ""
gem.transcribe_verbatim_argon = lambda wav: ""
sys.modules.setdefault("gemini_client", gem)

import live_route  # noqa: E402
import pipeline  # noqa: E402
from live_route import Piece, Session, blocks, evaluate, overlap_pct, piece_times, saved_audio_ms, timed_words, words_of  # noqa: E402

A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
ROOM = "11111111-1111-4111-8111-111111111111"
START = 1_800_000_000_000
LATENCY = 300

SAY_A = ["good morning it is lovely to finally see you", "i wanted to ask about the garden plans you drew",
         "the tall fence on the north side worries me", "my neighbour said the wood would rot within years"]
SAY_B = ["hello there thanks for making the time today", "the drawing shows three beds and a small pond",
         "we could use stone there instead of any timber", "stone costs more but it never needs replacing again"]


def run_of(member, texts, run="r1", at=START, tail_ms=5_000, closed=True, outcome=None):
    """A healthy run: 13 s pieces with 1 s of lead-in, then a shorter closing piece."""
    out, end = [], 0
    for i, text in enumerate(texts):
        final = i == len(texts) - 1
        new = tail_ms if final else 13_000
        audio_ms = new + (1_000 if i else 0)
        end += new
        out.append(Piece(member, run, i, end, audio_ms, final and closed, outcome or ("stored" if text else "silent"),
                         at + end + LATENCY, text or None))
    return out


def session(pieces, **kw):
    end = max((p.received_ms for p in pieces), default=START + 60_000)
    members = kw.pop("members", sorted({p.member_id for p in pieces}))
    covered = {m: sum(r[-1].end_ms for r in live_route.runs_of([p for p in pieces if p.member_id == m])) for m in members}
    base = dict(window_start=START, window_end=end, members=members, joined={m: START for m in members},
                ended={m: end for m in members}, pieces=pieces, archive_ms=covered)
    base.update(kw)
    return Session(**base)


def two(**kw):
    return session(run_of(A, SAY_A) + run_of(B, SAY_B), **kw)


def route(s, after_ms=5_000):
    d = evaluate(s, s.window_end + after_ms)
    return d.route, d.reason


# ── The happy way ────────────────────────────────────────────────────────────

def test_separate_microphones_post_the_live_text():
    d = evaluate(two(), two().window_end + 5_000)
    assert (d.route, d.reason) == ("live", "separate")
    assert d.stats["overlap_pct"] == [0.0, 0.0]


def test_one_microphone_has_nothing_to_compare():
    assert route(session(run_of(A, SAY_A))) == ("live", "separate")


def test_silent_pieces_count_as_received_and_a_silent_microphone_is_0_percent():
    s = session(run_of(A, SAY_A) + run_of(B, ["", "", ""]))
    assert route(s) == ("live", "separate")


def test_mutes_make_several_runs_and_each_is_judged_alone():
    later = START + 120_000
    s = session(run_of(A, SAY_A) + run_of(A, SAY_B[:2], run="r2", at=later) + run_of(B, ["yes of course i agree"]))
    assert route(s) == ("live", "separate")


def test_the_closing_note_for_a_tail_too_short_to_send():
    run = run_of(A, SAY_A, closed=False)
    run.append(Piece(A, "r1", 4, run[-1].end_ms + 140, 0, True, "end", run[-1].received_ms + 500))
    assert route(session(run)) == ("live", "separate")


def test_a_closing_note_over_a_tail_long_enough_for_a_word_is_a_loss():
    run = run_of(A, SAY_A, closed=False)
    run.append(Piece(A, "r1", 4, run[-1].end_ms + 400, 0, True, "end", run[-1].received_ms + 500))
    assert route(session(run)) == ("cleanup", "lost_piece")


# ── Each doubt is the cleanup ────────────────────────────────────────────────

def test_overlapping_microphones():
    heard = [f"{a} {b}" for a, b in zip(SAY_A, SAY_B)]
    assert route(session(run_of(A, heard) + run_of(B, heard))) == ("cleanup", "overlap")


def test_one_leaking_microphone_is_enough():
    # B says nothing of their own: their microphone only hears A through the loudspeaker, a second late
    assert route(session(run_of(A, SAY_A) + run_of(B, SAY_A, at=START + 900))) == ("cleanup", "overlap")


def test_a_phrase_split_across_two_pieces_still_matches():
    own = timed_words(run_of(A, ["we should meet at the", "old harbour cafe on friday"]))
    other = timed_words(run_of(B, ["should meet at the old harbour", "cafe on friday then"]))
    assert overlap_pct(own, [other]) > 80


def test_the_same_words_far_apart_in_time_are_not_leaking():
    s = session(run_of(A, SAY_A) + run_of(B, SAY_A, at=START + 600_000))
    assert route(s) == ("live", "separate")


def test_repeating_the_other_person_back_below_the_threshold_still_posts():
    long_b = [" ".join(f"word{i}x{k}" for k in range(30)) for i in range(5)]
    long_b[2] += " you said the tall fence worries you"          # 4 of about 157 words are A's own phrase
    s = session(run_of(A, [" ".join(f"own{i}y{k}" for k in range(30)) + (" the tall fence worries" if i == 2 else "") for i in range(5)])
                + run_of(B, long_b))
    d = evaluate(s, s.window_end + 5_000)
    assert 0 < max(d.stats["overlap_pct"]) < live_route.OVERLAP_MAX_PCT
    assert d.route == "live"


def test_exactly_at_the_threshold_is_the_cleanup():
    own = ["a b c d " + " ".join(f"u{k}" for k in range(76))]     # 4 of 80 words = 5.0 %
    other = ["a b c d " + " ".join(f"v{k}" for k in range(196))]
    assert route(session(run_of(A, own) + run_of(B, other))) == ("cleanup", "overlap")


@pytest.mark.parametrize("lost", [0, 1, 2])
def test_a_lost_piece(lost):
    pieces = run_of(A, SAY_A)
    del pieces[lost]
    assert route(session(pieces + run_of(B, SAY_B)), 600_000) == ("cleanup", "lost_piece")


def test_a_late_timer_that_lost_audio_inside_a_piece():
    # sequence unbroken, but this piece starts 2 s after the one before it ended
    pieces = run_of(A, SAY_A)
    pieces = pieces[:2] + [Piece(p.member_id, p.run_id, p.sequence, p.end_ms + 3_000, p.audio_ms, p.is_last, p.outcome,
                                 p.received_ms + 3_000, p.text) for p in pieces[2:]]
    assert route(session(pieces)) == ("cleanup", "lost_piece")


def renumbered(p, sequence, is_last):
    return Piece(p.member_id, p.run_id, sequence, p.end_ms, p.audio_ms, is_last, p.outcome, p.received_ms, p.text)


def test_a_missing_number_even_when_the_audio_meets():
    run = run_of(A, SAY_A)
    assert route(session([renumbered(p, p.sequence + (p.sequence > 1), p.is_last) for p in run])) == ("cleanup", "lost_piece")


def test_something_after_the_piece_that_said_it_was_last():
    run = run_of(A, SAY_A)
    assert route(session([renumbered(p, p.sequence, p.sequence >= 2) for p in run])) == ("cleanup", "lost_piece")


def test_a_stored_piece_whose_line_is_gone():
    pieces = run_of(A, SAY_A)
    pieces[1] = Piece(A, "r1", 1, pieces[1].end_ms, pieces[1].audio_ms, False, "stored", pieces[1].received_ms, None)
    assert route(session(pieces)) == ("cleanup", "lost_piece")


def test_no_answer_at_all_from_one_microphone():
    s = session(run_of(A, SAY_A), members=[A, B], archive_ms={A: 44_000, B: 0})
    assert route(s) == ("cleanup", "no_answer")


def test_saved_audio_that_cannot_be_read():
    assert route(two(archive_ms={A: None, B: 44_000})) == ("cleanup", "no_answer")


def test_lines_nobody_accounts_for_wait_then_clean():
    assert route(two(unlinked=1)) == ("wait", "last_piece")
    assert route(two(unlinked=1), live_route.LATE_BOUND_MS) == ("cleanup", "no_answer")


def test_a_whole_run_only_the_saved_audio_has():
    s = two()
    s.archive_ms[A] += 4_000
    assert route(s) == ("cleanup", "archive_longer")


def test_two_devices_of_one_person_at_once():
    s = session(run_of(A, SAY_A) + run_of(A, SAY_A, run="r2", at=START + 2_000))
    assert route(s) == ("cleanup", "two_devices")


@pytest.mark.parametrize("text", ["สวัสดีครับวันนี้เป็นอย่างไรบ้าง", "ສະບາຍດີ", "សួស្តី", "မင်္ဂလာပါ", "你好今天怎么样", "こんにちは", "カタカナ"])
def test_text_written_without_spaces(text):
    assert route(session(run_of(A, SAY_A) + run_of(B, [text, "ok then"]))) == ("cleanup", "script")


@pytest.mark.parametrize("text", ["привет как у тебя сегодня дела", "καλημέρα τι κάνεις σήμερα φίλε", "안녕 오늘 어때 친구야", "नमस्ते आप कैसे हैं आज"])
def test_other_scripts_with_spaces_are_compared(text):
    assert route(session(run_of(A, SAY_A) + run_of(B, [text]))) == ("live", "separate")
    assert route(session(run_of(A, [text]) + run_of(B, [text]))) == ("cleanup", "overlap")


def test_no_live_words():
    assert route(session(run_of(A, ["", ""]) + run_of(B, [""]))) == ("cleanup", "no_words")


def spoken(prefix, pieces, words=30):
    """Pieces of words nobody else says."""
    return [" ".join(f"{prefix}{i}x{k}" for k in range(words)) for i in range(pieces)]


def test_a_leak_of_a_few_minutes_is_not_lost_in_a_long_call():
    a, b = spoken("a", 277), spoken("b", 277)
    b[:12] = a[:12]                                     # an hour's call, the first 2.5 minutes in one room
    d = evaluate(session(run_of(A, a) + run_of(B, b)), START + 10**8)
    assert max(d.stats["overlap_pct"]) < live_route.OVERLAP_MAX_PCT
    assert (d.route, d.reason) == ("cleanup", "overlap")


def test_a_local_leak_mixed_into_the_persons_own_words():
    # no piece is only an echo, and the share is small, but for two minutes half of the words are the other person's
    a, b = spoken("a", 277), spoken("b", 277)
    for i in range(50, 60):
        b[i] = a[i] + " " + " ".join(f"mine{i}x{k}" for k in range(20))
        a[i] += f" and{i} more{i}"
    d = evaluate(session(run_of(A, a) + run_of(B, b)), START + 10**8)
    assert d.stats["echoes"] == [0, 0] and max(d.stats["overlap_pct"]) < live_route.OVERLAP_MAX_PCT
    assert (d.route, d.reason) == ("cleanup", "overlap")


def test_one_sentence_repeated_back_in_a_long_call_still_posts():
    a, b = spoken("a", 60), spoken("b", 60)
    a[20] += " the wood on the north side would rot within ten years"
    b[21] = "so the wood on the north side would rot within ten years " + b[21]
    assert route(session(run_of(A, a) + run_of(B, b)), 10**8) == ("live", "separate")


@pytest.mark.parametrize("times,expected", [(1, "live"), (2, "cleanup")])
def test_short_sentences_heard_on_both_microphones(times, expected):
    a, b = spoken("a", 60), spoken("b", 60)
    for k in range(times):
        a[10 + k * 9] += " call the doctor"
        b[10 + k * 9] = "call the doctor"               # all this microphone had: three words, too short for a run of four
    d = evaluate(session(run_of(A, a) + run_of(B, b)), START + 10**8)
    assert d.stats["echoes"] == [0, times] and max(d.stats["overlap_pct"]) == 0
    assert d.route == expected


def test_a_whole_short_run_only_the_saved_audio_has():
    s = two()
    s.archive_ms[A] += 900                              # "no, I disagree": unmuted, said, muted, and the request failed
    assert route(s) == ("cleanup", "archive_longer")


# ── The last piece ───────────────────────────────────────────────────────────

def test_a_missing_closing_piece_waits_until_the_late_window_has_passed():
    s = session(run_of(A, SAY_A, closed=False) + run_of(B, SAY_B))
    assert route(s) == ("wait", "last_piece")
    assert route(s, live_route.LATE_BOUND_MS - 1) == ("wait", "last_piece")


def test_a_device_that_has_not_said_it_is_done_is_waited_for():
    # its last known run is closed, but another may be on its way
    s = two(flushed={A: False, B: True})
    assert route(s) == ("wait", "last_piece")
    assert route(s, live_route.LATE_BOUND_MS) == ("live", "separate")
    assert route(two(flushed={A: True, B: True})) == ("live", "separate")


def test_someone_whose_audio_stopped_long_before_their_end_is_named():
    # muted (the run closed), unmuted with no network, talked on: neither the live text nor the saved audio has it
    end = START + 780_000
    s = session(run_of(A, SAY_A) + run_of(B, spoken("b", 60)), window_end=end, ended={A: end, B: end - 5_000})
    assert evaluate(s, end + live_route.LATE_BOUND_MS).route == "live"
    assert live_route.missing_tail(s) == [A]
    assert live_route.missing_tail(two()) == []


def test_never_closed_but_the_saved_audio_holds_nothing_more():
    s = session(run_of(A, SAY_A, closed=False) + run_of(B, SAY_B))
    assert route(s, live_route.LATE_BOUND_MS) == ("live", "separate")


def test_never_closed_and_the_saved_audio_holds_more():
    s = session(run_of(A, SAY_A, closed=False) + run_of(B, SAY_B))
    s.archive_ms[A] += 6_000
    assert route(s, live_route.LATE_BOUND_MS) == ("cleanup", "archive_longer")


def test_never_closed_and_a_piece_was_due_before_the_end():
    s = session(run_of(A, SAY_A, closed=False) + run_of(B, SAY_B))
    s.window_end += 30_000
    s.ended = {A: s.window_end, B: s.window_end}
    assert route(s, live_route.LATE_BOUND_MS) == ("cleanup", "not_closed")


def test_an_earlier_run_that_was_never_closed():
    s = session(run_of(A, SAY_A, closed=False) + run_of(A, SAY_B, run="r2", at=START + 90_000))
    assert route(s, live_route.LATE_BOUND_MS) == ("cleanup", "not_closed")


# ── Time and shape of the text ───────────────────────────────────────────────

def test_a_piece_is_placed_by_when_it_was_spoken_not_when_it_arrived():
    run = run_of(A, SAY_A)
    stuck = [Piece(p.member_id, p.run_id, p.sequence, p.end_ms, p.audio_ms, p.is_last, p.outcome,
                   p.received_ms + (25_000 if p.sequence == 1 else 0), p.text) for p in run]
    assert piece_times(stuck) == piece_times(run)
    assert piece_times(run)[0] == (START + LATENCY, START + LATENCY + 13_000)


def test_audio_that_stood_still_moves_only_what_came_after():
    run = run_of(A, SAY_A)
    slept = [p if p.sequence < 2 else Piece(p.member_id, p.run_id, p.sequence, p.end_ms, p.audio_ms, p.is_last, p.outcome,
                                            p.received_ms + 60_000, p.text) for p in run]
    got = piece_times(slept)
    assert got[:2] == piece_times(run)[:2]
    assert got[2][1] == piece_times(run)[2][1] + 60_000


def test_one_block_per_speaker_per_minute_in_order():
    texts = [f"line {i}" for i in range(12)]
    got = blocks(session(run_of(A, texts) + run_of(B, texts)))
    keys = [(b["chunk_ms"], b["member_id"]) for b in got]
    assert keys == sorted(set(keys))
    assert {(b["chunk_ms"] - START) % 60_000 for b in got} == {0}
    assert " ".join(b["text"] for b in got if b["member_id"] == A) == " ".join(texts)


def test_blocks_stay_inside_the_speakers_own_stay():
    joined = START + 61_000
    run = run_of(A, SAY_A, at=joined - 2_000)       # the device said it waited longer than it did: still never before they came
    s = session(run, joined={A: joined})
    assert blocks(s)[0]["chunk_ms"] + 60_000 > joined
    assert all(b["chunk_ms"] < s.ended[A] for b in blocks(s))


def talk(at, pieces=20):
    return run_of(A, spoken("a", pieces), at=at)


@pytest.mark.parametrize("who", ["joined", "ended"])
def test_words_across_another_readers_line_are_the_cleanup(who):
    run = talk(START)
    line = START + 120_000                              # spoken straight through it
    s = session(run + run_of(B, ["hi"], at=line + 20_000), **{who: {A: START, B: line + 10_000} if who == "joined"
                                                               else {A: run[-1].received_ms, B: line - 10_000}})
    assert live_route.crosses_a_readers_line(s)
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_nobody_speaking_across_the_line_still_posts_and_each_reader_gets_their_side():
    early, late = run_of(A, SAY_A, at=START), run_of(A, SAY_B, run="r2", at=START + 137_000)
    joined = START + 142_000
    s = session(early + late + run_of(B, ["hi"], at=START + 150_000), joined={A: START, B: joined})
    assert route(s, 10**6) == ("live", "separate")
    seen = " ".join(b["text"] for b in blocks(s) if b["chunk_ms"] + 60_000 > joined and b["member_id"] == A)
    assert seen == " ".join(SAY_B)


def test_a_line_in_the_first_minute_hides_nothing_from_anybody():
    s = session(talk(START) + run_of(B, ["hi"], at=START + 60_000), joined={A: START, B: START + 50_000})
    assert not live_route.crosses_a_readers_line(s)


def test_the_session_s_own_start_is_not_a_line():
    s = session(talk(START - 1_000) + run_of(B, ["hi"], at=START + 5_000), joined={A: None, B: START + 4_000})
    assert not live_route.crosses_a_readers_line(s)


def test_the_speakers_own_line_never_cuts_their_own_words():
    s = session(talk(START + 60_500, 4), joined={A: START + 60_500})          # joined just after a minute began ...
    assert not live_route.crosses_a_readers_line(s)
    s = session(talk(START, 10), window_end=START + 300_000, ended={A: START + 119_900})   # ... stopped just before one ended
    assert piece_times(talk(START, 10))[-1][1] > START + 120_000
    assert not live_route.crosses_a_readers_line(s)


def test_a_closing_piece_that_arrived_late_near_a_line_is_the_cleanup():
    # said before 1:00 and received at 1:12; the reader joined at 1:05
    run = run_of(A, ["public words", "more words", "more words"], tail_ms=13_000, closed=False)
    run.append(Piece(A, "r1", 3, 41_000, 3_000, True, "stored", START + 41_000 + 31_000, "here is the secret"))
    s = session(run + run_of(B, ["hi"], at=START + 80_000), joined={A: START, B: START + 65_000})
    assert piece_times(run)[-1][0] > START + 60_000     # it looks as if it was said after the line
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_a_lone_piece_has_nothing_to_check_its_time_against():
    run = [Piece(A, "r1", 0, 2_000, 2_000, True, "stored", START + 72_000, "here is the secret")]
    s = session(run + run_of(B, ["hi"], at=START + 80_000), joined={A: START, B: START + 65_000})
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_a_lone_piece_held_back_for_the_whole_request_limit():
    # begun just before 1:00, then sent for all of the 15 s a request may take
    run = [Piece(A, "r1", 0, 2_000, 2_000, True, "stored", START + 61_800 + 15_000 + 300, "here is the secret")]
    s = session(run + run_of(B, ["hi"], at=START + 80_000), joined={A: START, B: START + 65_000})
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_a_slow_line_that_delays_every_piece_of_a_run_alike():
    run = run_of(A, ["here is the secret", "and more of it"], at=START + 30_000)       # ends at 0:57 ...
    late = [replace(p, received_ms=p.received_ms + 12_000) for p in run]                 # ... and each piece takes 12 s
    s = session(late + run_of(B, ["hi"], at=START + 85_000), joined={A: START, B: START + 65_000})
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_a_clock_that_runs_fast_does_not_show_an_early_leaver_what_was_said_after_them():
    # said at 2:00.2 to 2:01.7, after B's history ended at 2:00; the device's clock makes it look 1.9 s earlier
    run = [Piece(A, "r1", 0, 1_500, 1_500, True, "stored", START + 121_700 - 1_900, "now that they are gone")]
    s = session(run + run_of(B, ["hi"], at=START + 20_000), window_end=START + 130_000, ended={A: START + 130_000, B: START + 115_000})
    assert blocks(s)[-1]["chunk_ms"] == START + 60_000                                   # B would read it
    assert route(s, 10**6) == ("cleanup", "late_join")


def test_a_closing_piece_that_arrives_after_the_next_run_keeps_its_place():
    first = run_of(A, ["and the answer is", "certainly not"])
    first[-1] = Piece(A, "r1", 1, first[-1].end_ms, first[-1].audio_ms, True, "stored", first[-1].received_ms + 14_500, "certainly not")
    second = run_of(A, ["moving on to lunch", "then"], run="r2", at=START + 18_600)
    assert " ".join(b["text"] for b in blocks(session(first + second))) == "and the answer is certainly not moving on to lunch then"


def test_a_long_piece_that_uploads_slowly_is_not_put_behind_the_short_run_after_it():
    # 10 s of words, paused, resumed for 2 s; the long piece is still uploading when the short one lands
    long = Piece(A, "r1", 0, 10_000, 10_000, True, "stored", START + 10_000 + 5_000, "the price is ten")
    short = Piece(A, "r2", 0, 2_000, 2_000, True, "stored", START + 10_200 + 2_000 + 300, "thousand euro")
    assert long.received_ms > short.received_ms
    s = session([short, long], window_end=START + 50_000)
    assert " ".join(b["text"] for b in blocks(s)) == "the price is ten thousand euro"


def test_last_words_that_arrived_late_stay_in_the_speakers_own_history():
    # a few words before the Stop, sent again and again on a bad line and received 80 s after it
    s = session([Piece(A, "r1", 0, 2_000, 2_000, True, "stored", START + 130_000, "goodbye then")],
                window_end=START + 50_000, ended={A: START + 50_000})
    assert [b["chunk_ms"] for b in blocks(s)] == [START]


def test_words_ignore_case_punctuation_and_apostrophes():
    assert words_of("Don’t STOP, well-known: café!") == ["dont", "stop", "well", "known", "café"]


def test_saved_audio_length_from_sizes():
    full = 960_044
    assert saved_audio_ms([(0, "x/chunk_000.wav", full), (1, "x/chunk_001.wav", 320_044)]) == 40_000
    assert saved_audio_ms([]) == 0
    assert saved_audio_ms([(1, "x/chunk_001.wav", full)]) == 60_000          # a missing number counts as a whole chunk
    assert saved_audio_ms([(0, "x/chunk_000.webm", 5_000)]) is None
    assert saved_audio_ms([(0, "x/chunk_000.wav", None)]) is None


# ── The job: route saved first, one route per job ────────────────────────────

class Db:
    """The database's side of it: the route is saved once, a post is fenced on it and adds nothing twice."""

    def __init__(self, switch=True, pieces=None, rounds=False):
        self.switch, self.rounds = switch, rounds
        self.route = None
        self.reason = None
        self.texts = {}
        self.calls = []
        self.finished = []
        self.deferred = []
        self.pieces = run_of(A, SAY_A) + run_of(B, SAY_B) if pieces is None else pieces
        self.fail_finish = 0
        self.check_error = False

    def decide(self, job_id, attempts, route, reason, stats):
        assert not any(isinstance(v, str) for v in stats.values())
        self.calls.append(f"decide:{route}")
        if self.route is None or (self.route == "live" and not self.texts):
            if route == "live" and not self.switch:
                route, reason = "cleanup", "switched_off"
            if route == "live" and self.rounds:
                route, reason = "cleanup", "rounds"
            self.route, self.reason = route, reason
        return {"route": self.route, "reason": self.reason, "posted": bool(self.texts)}

    def post(self, job_id, attempt, items, partial=False, incomplete_ids=None, route="cleanup"):
        assert self.route == route, "the post is fenced on the saved route"
        self.incomplete = incomplete_ids
        self.calls.append(f"post:{route}")
        for i in items:
            self.texts.setdefault((i["member_id"], i["chunk_ms"]), i["text"])
        return len(items)

    def finish(self, jid, **kw):
        if self.fail_finish:
            self.fail_finish -= 1
            raise OSError("down")
        self.finished.append(kw)

    def rows(self, ids):
        if self.check_error:
            raise RuntimeError("down")
        iso = live_route.datetime.fromtimestamp
        return [dict(member_id=p.member_id, run_id=p.run_id, sequence=p.sequence, end_ms=p.end_ms, audio_ms=p.audio_ms, is_last=p.is_last,
                     outcome=p.outcome, message_id=f"{p.member_id}{p.run_id}{p.sequence}" if p.text else None,
                     received_at=iso(p.received_ms / 1000, tz=pipeline.timezone.utc).isoformat()) for p in self.pieces]

    def lines(self, room, ids):
        return [dict(id=f"{p.member_id}{p.run_id}{p.sequence}", member_id=p.member_id, text=p.text) for p in self.pieces if p.text]


END = START + 45_000


def iso(ms):
    return live_route.datetime.fromtimestamp(ms / 1000, tz=pipeline.timezone.utc).isoformat()


def room_job(db, **kw):
    base = {
        "id": "job-1", "kind": "room", "place": "session", "attempts": 1, "room_id": ROOM, "route": db.route,
        "seats": [{"member_id": A, "room_id": ROOM}, {"member_id": B, "room_id": ROOM}],
        "window_start": iso(START), "window_end": iso(END),
        "segments": [{"start": iso(START), "end": iso(END), "member_ids": [A, B], "compare_ids": [A, B]}],
    }
    base.update(kw)
    return base


@pytest.fixture
def wired(monkeypatch):
    def wire(db):
        st = pipeline.storage
        log = {"audio_read": 0}
        for name, fn in {
            "load_room_codes": lambda ids: {ROOM: "ABC234"}, "clean_enabled": lambda: True, "live_route_enabled": lambda: db.switch,
            "load_live_pieces": db.rows, "load_live_lines": db.lines, "decide_clean_route": db.decide, "post_clean_round": db.post,
            "load_capture_ended": lambda ids: {m: iso(END) for m in ids}, "load_joined": lambda ids: {m: iso(START) for m in ids},
            "load_flushed": lambda ids: {m: True for m in ids},
            "finish_round_job": db.finish, "defer_round_job": lambda j, a, nb: db.deferred.append(nb),
        }.items():
            monkeypatch.setattr(st, name, fn, raising=False)
        monkeypatch.setattr(pipeline.audio, "list_room_objects_sized",
                            lambda b, c: [(f"rooms/ABC234/n-{m}/chunk_{n:03d}.wav", END, size) for m in (A, B)
                                          for n, size in enumerate((960_044, 14_000 * 32 + 44))])
        monkeypatch.setattr(pipeline.audio, "list_room_objects", lambda b, c: [(f"rooms/ABC234/n-{m}/chunk_000.wav", END) for m in (A, B)])

        def load(*a, **k):
            log["audio_read"] += 1
            return []
        monkeypatch.setattr(pipeline, "load_member_runs", load)
        return log
    return wire


def work(job, at=END + 20_000):
    pipeline.process_round_job(job, transcribe=lambda wav: "cleaned", now_ms=at)


def test_the_route_is_saved_before_the_live_text_is_posted_and_no_audio_is_read(wired):
    db = Db()
    log = wired(db)
    work(room_job(db))
    assert db.calls == ["decide:live", "post:live"]
    assert db.finished == [{"attempts": 1}]
    assert log["audio_read"] == 0
    assert " ".join(db.texts[k] for k in sorted(db.texts) if k[0] == A) == " ".join(SAY_A)


def test_a_retry_after_posting_and_failing_to_finish_adds_nothing(wired):
    db = Db()
    wired(db)
    db.fail_finish = 5
    work(room_job(db))
    before = dict(db.texts)
    assert before and not db.finished
    db.fail_finish = 0
    db.switch = False                                   # whatever the switch says by then, the saved route is followed
    db.calls.clear()
    work(room_job(db, attempts=2))
    assert db.texts == before
    assert "post:cleanup" not in db.calls and "post:live" not in db.calls
    assert db.finished == [{"attempts": 2}]


def test_the_done_report_is_read_before_anything_it_vouches_for(wired, monkeypatch):
    # the last run is still uploading when the worker looks, and lands, with the done report, while it reads
    db = Db()
    wired(db)
    order = []
    for name in ("load_flushed", "load_live_pieces", "load_live_lines"):
        real = getattr(pipeline.storage, name)
        monkeypatch.setattr(pipeline.storage, name, lambda *a, real=real, name=name: order.append(name) or real(*a))
    real_list = pipeline.audio.list_room_objects_sized
    monkeypatch.setattr(pipeline.audio, "list_room_objects_sized", lambda *a: order.append("saved audio") or real_list(*a))
    work(room_job(db))
    assert order[0] == "load_flushed"
    assert {"load_live_pieces", "saved audio"} < set(order[1:])


def test_the_record_stays_small_enough_to_be_saved_however_many_microphones(wired, monkeypatch):
    db = Db()
    wired(db)
    big = live_route.Decision("cleanup", "overlap", {"mics": 300, **{k: [100.0] * 300 for k in ("words", "overlap_pct", "densest", "echoes")}})
    monkeypatch.setattr(live_route, "evaluate", lambda s, now: big)
    saved = []
    monkeypatch.setattr(pipeline.storage, "decide_clean_route", lambda j, a, r, why, stats: saved.append(stats) or db.decide(j, a, r, why, stats))
    work(room_job(db))
    assert saved[0]["mics"] == 300 and len(json.dumps(saved[0])) < 2_000


def test_a_retry_of_a_saved_live_route_that_had_not_posted_posts_live(wired):
    db = Db()
    wired(db)
    db.route, db.reason = "live", "separate"
    work(room_job(db, attempts=2))
    assert db.calls == ["decide:live", "decide:live", "post:live"]


def test_a_retry_of_a_saved_live_route_is_checked_again(wired):
    db = Db()
    log = wired(db)
    db.route, db.reason = "live", "separate"
    db.pieces[1] = Piece(A, "r1", 1, db.pieces[1].end_ms, db.pieces[1].audio_ms, False, "stored", db.pieces[1].received_ms, None)
    work(room_job(db, attempts=2))                      # a line was deleted between the two attempts
    assert (db.route, db.reason) == ("cleanup", "lost_piece")
    assert "post:live" not in db.calls and log["audio_read"] > 0


def test_switching_off_reaches_a_saved_live_route_that_has_not_posted(wired):
    db = Db(switch=False)
    log = wired(db)
    db.route, db.reason = "live", "separate"
    work(room_job(db, attempts=2))
    assert (db.route, db.reason) == ("cleanup", "switched_off")
    assert "post:live" not in db.calls and log["audio_read"] > 0


def test_the_live_post_names_who_is_incomplete(wired, monkeypatch):
    db = Db()
    wired(db)
    monkeypatch.setattr(pipeline.storage, "load_capture_ended", lambda ids: {A: iso(END + 200_000), B: iso(END)}, raising=False)
    far = iso(END + 200_000)
    work(room_job(db, window_end=far, segments=[{"start": iso(START), "end": far, "member_ids": [A, B], "compare_ids": [A, B]}]), at=END + 600_000)
    assert db.calls[-1] == "post:live" and db.incomplete == [A]


def test_a_retry_of_a_saved_cleanup_never_looks_at_the_live_text(wired):
    db = Db()
    log = wired(db)
    db.route = "cleanup"
    work(room_job(db, attempts=2))
    assert db.calls == [] and log["audio_read"] > 0


def test_switched_off_takes_the_cleanup_and_reads_no_live_text(wired):
    db = Db(switch=False)
    db.check_error = True                               # reading the pieces would fail: proof they are not read
    log = wired(db)
    work(room_job(db))
    assert (db.route, db.reason) == ("cleanup", "switched_off")
    assert log["audio_read"] > 0


def test_an_error_in_the_check_takes_the_cleanup(wired):
    db = Db()
    db.check_error = True
    log = wired(db)
    work(room_job(db))
    assert (db.route, db.reason) == ("cleanup", "check_error")
    assert log["audio_read"] > 0


def test_the_database_has_the_last_word_on_rounds(wired):
    db = Db(rounds=True)                                # no round left to see, but the host had reset them
    log = wired(db)
    work(room_job(db, place="end"))
    assert (db.route, db.reason) == ("cleanup", "rounds")
    assert "post:live" not in db.calls and log["audio_read"] > 0


@pytest.mark.parametrize("change", [
    {"place": "before"},
    {"kind": "round", "segments": None, "seated_count": 2},
    {"segments": [{"start": iso(START), "end": iso(END), "member_ids": [A], "compare_ids": [A, B]}]},
    {"segments": [{"start": iso(START), "end": iso(START + 9_000), "member_ids": [A, B], "compare_ids": [A, B]},
                  {"start": iso(START + 9_000), "end": iso(END), "member_ids": [A, B], "compare_ids": [A, B]}]},
])
def test_anything_with_rounds_takes_the_cleanup(wired, change):
    db = Db()
    wired(db)
    work(room_job(db, **change))
    assert (db.route, db.reason) == ("cleanup", "rounds")


def test_a_missing_closing_piece_defers_without_saving_a_route(wired):
    db = Db(pieces=run_of(A, SAY_A, closed=False) + run_of(B, SAY_B))
    wired(db)
    work(room_job(db))
    assert db.deferred and db.route is None and not db.calls and not db.finished


def test_a_failed_save_of_the_route_posts_nothing_and_retries(wired, monkeypatch):
    db = Db()
    wired(db)
    monkeypatch.setattr(pipeline.storage, "decide_clean_route", lambda *a: (_ for _ in ()).throw(OSError("down")), raising=False)
    work(room_job(db))
    assert not db.texts and db.finished[0]["retryable"] is True


def test_a_database_from_before_routes_is_cleaned_as_before(wired):
    db = Db()
    log = wired(db)
    job = room_job(db)
    del job["route"]
    work(job)
    assert not any(c.startswith("decide") for c in db.calls) and log["audio_read"] > 0
