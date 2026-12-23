"""P1907: a repeating answer is stopped early, never saved as text, and costs at most a short stretch of speech."""

import importlib.util
import json
import pathlib

import pytest

import audio
import pipeline

# Other test files put a stub of gemini_client in sys.modules, so the real one is loaded under its own name.
_spec = importlib.util.spec_from_file_location("p1907_gemini", pathlib.Path(audio.__file__).with_name("gemini_client.py"))
g = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(g)

SECOND = b"\x01\x00" * audio.TARGET_SAMPLE_RATE


class Resp:
    def __init__(self, payload): self.payload = payload
    def read(self): return json.dumps(self.payload).encode()
    def __enter__(self): return self
    def __exit__(self, *a): return False


def _answer(monkeypatch, seconds, reason, text="top five in that meeting"):
    sent = {}

    def fake_open(req, timeout):
        sent.update(json.loads(req.data))
        return Resp({"candidates": [{"finishReason": reason, "content": {"parts": [{"audioTranscription": {"text": text}}]}}]})

    monkeypatch.setattr(g, "GEMINI_API_KEY", "k")
    monkeypatch.setattr(g.urllib.request, "urlopen", fake_open)
    return sent, lambda: g.transcribe_segment(audio.encode_wav(SECOND * seconds))


@pytest.mark.parametrize("seconds,limit", [(14, 520), (300, 9_100)])
def test_the_request_carries_a_limit_for_its_length(monkeypatch, seconds, limit):
    sent, run = _answer(monkeypatch, seconds, "STOP")
    assert run() == "top five in that meeting"
    assert sent["generationConfig"] == {"maxOutputTokens": limit}


def test_an_answer_stopped_at_the_limit_is_an_error_marked_runaway(monkeypatch):
    _, run = _answer(monkeypatch, 14, "MAX_TOKENS")
    with pytest.raises(g.TranscriptionError) as err:
        run()
    assert err.value.runaway is True and "meeting" not in str(err.value)


def _member(monkeypatch, seconds, transcribe):
    pcm = SECOND * seconds
    ref = type("Ref", (), {"number": 0})()
    monkeypatch.setattr(pipeline.audio, "list_room_objects", lambda *a: [])
    monkeypatch.setattr(pipeline.audio, "select_member_chunks", lambda *a: [ref])
    monkeypatch.setattr(pipeline.audio, "download_objects", lambda *a: [])
    monkeypatch.setattr(pipeline.audio, "split_into_runs", lambda *a: ([[(type("Chunk", (), {"created_ms": 1_000_000})(), b"")]], 0))
    monkeypatch.setattr(pipeline.audio, "iter_run_pieces", lambda *a, **k: iter([(0, pcm)]))
    monkeypatch.setattr(pipeline, "transcribe_segment", transcribe)
    return pipeline.transcribe_member("ABC234", "m")


def _error(runaway):
    err = pipeline.TranscriptionError.__new__(pipeline.TranscriptionError)
    Exception.__init__(err, "x")
    err.status, err.retryable, err.runaway = None, True, runaway
    return err


def test_a_runaway_stretch_is_cut_down_and_the_rest_of_the_speech_is_kept(monkeypatch):
    pcm = bytearray(SECOND * 300)
    bad = 100 * len(SECOND)   # the model repeats itself on any piece that holds this moment
    pcm[bad:bad + 2] = b"\x7f\x7f"
    monkeypatch.setitem(globals(), "SECOND", bytes(pcm))
    asked = []

    def transcribe(wav):
        asked.append(audio.wav_duration_ms(wav))
        if b"\x7f\x7f" in wav:
            raise _error(True)
        return "Good words."

    entries, incomplete, stats = _member(monkeypatch, 1, transcribe)
    assert incomplete is True and stats["runaway"] == 1
    # 300 -> 150 -> 75 -> 37.5 -> 18.75 s: only the last one is lost, its four siblings are transcribed
    assert min(asked) == 18_750 and len(asked) == 9
    assert len([e for e in entries if "Good words" in e["text"]]) == 4


def test_pieces_keep_their_order_and_exact_place(monkeypatch):
    pcm = SECOND * 79 + SECOND[:31_968]   # 79,999 ms

    def transcribe(wav):
        if audio.wav_duration_ms(wav) > 20_000:
            raise _error(True)
        return "ok"

    monkeypatch.setattr(pipeline, "transcribe_segment", transcribe)
    texts, lost = pipeline.transcribe_pieces(pcm, 5_000)
    assert lost == 0 and [at for at, _, _ in texts] == [5_000, 24_999, 44_999, 64_999]


def test_any_other_error_still_fails_the_job(monkeypatch):
    def transcribe(wav): raise _error(False)
    with pytest.raises(pipeline.TranscriptionError):
        _member(monkeypatch, 20, transcribe)


def test_normal_speech_is_asked_for_once_and_complete(monkeypatch):
    calls = []
    entries, incomplete, stats = _member(monkeypatch, 20, lambda wav: calls.append(1) or "Hello there.")
    assert (len(calls), incomplete, stats["runaway"], len(entries)) == (1, False, 0, 1)
