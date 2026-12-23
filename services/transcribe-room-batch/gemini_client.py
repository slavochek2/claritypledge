"""
P1307 Decision 5: one ≤5-minute WAV in, its transcript out.

The request is audio and an output limit (P1907), nothing else — the same shape transcribe-slice sends (no
systemInstruction: gemini-3.5-transcribe rejects it; no text part: nothing a participant said,
and no display name, room code or event title, can enter a prompt, because there is none).

The signature takes exactly one segment. There is deliberately no way to pass a list or a
whole recording: P1237 RQ5 measured a long file being billed in full and silently truncated.
"""

from __future__ import annotations

import base64
import io
import json
import math
import urllib.error
import urllib.request
import wave

from config import GEMINI_API_KEY, GEMINI_MODEL, GEMINI_TIMEOUT_SECONDS


class TranscriptionError(Exception):
    """Carries an HTTP status only. Never the response body, which can echo request details."""

    def __init__(self, status: int | None, retryable: bool, runaway: bool = False):
        super().__init__(f"Gemini request failed (status {status})")
        self.status = status
        self.retryable = retryable
        self.runaway = runaway   # P1907: the answer hit max_output_tokens, so it is one phrase repeated


def max_output_tokens(wav: bytes) -> int:
    """P1907: on rare audio the model repeats one phrase until its own limit of 32,768 tokens ($0.39). Same limit as
    maxOutputTokens in supabase/functions/_shared/gemini-transcribe.ts, where the numbers are explained."""
    with wave.open(io.BytesIO(wav)) as source:
        return 100 + math.ceil(source.getnframes() / source.getframerate() * 30)


def transcribe_segment(wav: bytes) -> str:
    if not GEMINI_API_KEY:
        raise TranscriptionError(None, retryable=False)
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"
    body = json.dumps({
        "contents": [{"parts": [{"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(wav).decode("ascii")}}]}],
        "generationConfig": {"maxOutputTokens": max_output_tokens(wav)},
    }).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY},
    )
    try:
        with urllib.request.urlopen(request, timeout=GEMINI_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read())
    except urllib.error.HTTPError as err:
        raise TranscriptionError(err.code, retryable=err.code == 429 or err.code >= 500) from None
    except (urllib.error.URLError, TimeoutError):
        raise TranscriptionError(None, retryable=True) from None

    if (payload.get("candidates") or [{}])[0].get("finishReason") == "MAX_TOKENS":
        raise TranscriptionError(None, retryable=True, runaway=True)

    # The transcript is at parts[0].audioTranscription.text for a transcription model; `.text`
    # is the fallback. Reading the wrong field yields "" — indistinguishable from silence — so
    # both are checked, exactly as transcribe-slice does (measured 2026-09-08).
    part = (((payload.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0]
    text = (part.get("audioTranscription") or {}).get("text", part.get("text"))
    return text.strip() if isinstance(text, str) else ""


# P1596: fixed instruction, a constant. No display name, room code, event title or transcript
# text is ever interpolated into it.
VERBATIM_INSTRUCTION = (
    "Transcribe this audio verbatim, in the language spoken. Output only the words that were said, "
    "as plain text, with no labels, timestamps or commentary. If nothing is said, output nothing."
)


def transcribe_verbatim_argon(wav: bytes) -> str:
    """P1596: one ≤60 s masked WAV in, plain text out, via CLEAN_MODEL (default gemini-4-argon).

    Key: the same BATCH project key as transcribe_segment (GEMINI_BATCH_API_KEY, P1162), sent in
    the x-goog-api-key header, never in the URL. A missing key raises a non-retryable error.
    """
    from config import CLEAN_MODEL

    if not GEMINI_API_KEY:
        raise TranscriptionError(None, retryable=False)
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{CLEAN_MODEL}:generateContent"
    body = json.dumps({
        "contents": [{"parts": [
            {"text": VERBATIM_INSTRUCTION},
            {"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(wav).decode("ascii")}},
        ]}],
    }).encode("utf-8")
    request = urllib.request.Request(
        endpoint, data=body, method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY},
    )
    try:
        with urllib.request.urlopen(request, timeout=GEMINI_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read())
    except urllib.error.HTTPError as err:
        raise TranscriptionError(err.code, retryable=err.code == 429 or err.code >= 500) from None
    except (urllib.error.URLError, TimeoutError):
        raise TranscriptionError(None, retryable=True) from None
    require_complete_answer(payload)
    return extract_answer_text(payload)


def require_complete_answer(payload: dict) -> None:
    """No candidate, or one that did not finish with STOP (safety block, token limit, recitation), is an
    unreliable answer and must never read as silence. Retryable; only a status-free error, no body."""
    candidates = payload.get("candidates")
    if not isinstance(candidates, list) or not candidates or not isinstance(candidates[0], dict):
        raise TranscriptionError(None, retryable=True)
    reason = candidates[0].get("finishReason")
    if reason is not None and reason != "STOP":
        raise TranscriptionError(None, retryable=True)


def extract_answer_text(payload: dict) -> str:
    """Join the non-thought text parts of the first candidate."""
    parts = ((payload.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
    texts = [p["text"] for p in parts if isinstance(p, dict) and not p.get("thought") and isinstance(p.get("text"), str)]
    return "".join(texts).strip()
