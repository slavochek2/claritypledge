"""
P1307 Decision 5: configuration for the room whole-recording pass.

Every tunable that encodes a measurement or a product rule lives here with its source, so a
change to one is a change in one place.
"""

import os
import random

GCS_BUCKET = os.getenv("GCS_BUCKET", "claritypledge-ml-training")

SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")

# The BATCH project key (P1162), never the interactive one — same key transcribe-slice reads.
GEMINI_API_KEY = os.getenv("GEMINI_BATCH_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-transcribe")
GEMINI_TIMEOUT_SECONDS = int(os.getenv("GEMINI_TIMEOUT_SECONDS", "300"))

PORT = int(os.getenv("PORT", "8080"))

# P1237 RQ5: Gemini with diarization off accepts a long file, bills all of it, and returns
# roughly the opening five minutes with HTTP 200. Segments are therefore never longer than
# five minutes. Do not raise this without re-measuring.
SEGMENT_SECONDS = 300

# The room client's MediaRecorder flush cadence (transcribe capture, CHUNK_INTERVAL_MS).
CHUNK_SECONDS = 30

# The sweep ends a member after this much silence from their device (transcribe_room_sweep_tick
# c_stale). A capture_ended_at more than this far past last_seen_at was stamped by the sweep,
# not by the member's own End — the tab most likely died, and its last chunk with it.
STALE_MINUTES = 10

# Decision 5: cross-member near-duplicates are kept and labelled "also heard by", never deleted.
DUPLICATE_WINDOW_MS = 15_000
DUPLICATE_MIN_SIMILARITY = 0.6

# Crash recovery for claimed jobs.
STALE_PROCESSING_MINUTES = 30
MAX_ATTEMPTS = 3

# P1592 D9: the quiet swap (cleaned text replaces live text inside chat messages). Default OFF:
# its pre-registered hand-check gate has not been measured. Only the exact string "true" enables.
ROOM_SWAP_ENABLED = os.getenv("ROOM_SWAP_ENABLED", "") == "true"
# Matched live words / live words below this keeps the live text. Reported with the gate measurement.
SWAP_MIN_RATIO = 0.6

# P1596: the clean round pass. Model for per-track verbatim transcription (benchmark winner,
# founder's pick 2026-11-01). Same batch key as GEMINI_API_KEY.
CLEAN_MODEL = os.getenv("CLEAN_MODEL", "gemini-4-argon")


# P1604 Resolved Decision 10: a clean job that takes longer than this is presumed dead and re-sent, which repeats the
# Gemini spend; it must exceed the longest run. The sweep rolls a room at ROOM_ROLL_MINUTES (SQL c_roll), so the longest
# window is that; a 10-person room is one 60 s call per minute per mic, CLEAN_PARALLEL_CALLS at once. Counted, not measured.
ROOM_ROLL_MINUTES = 176
CLEAN_PARALLEL_CALLS = 6          # MUST equal round_clean.MAX_PARALLEL_CALLS (a test reads both)
ROUND_STALE_PROCESSING_MINUTES = 90
# P1867: a clean job still processing after this long is named in the log at every sweep, before the limit above re-sends it. An
# hour of two people takes about 5 minutes; only a room of 7 or more for three hours is still at work by then.
ROUND_OVERDUE_MINUTES = 30


def calls_for_session(members: int) -> int:
    """Clean-pass calls for one window of ROOM_ROLL_MINUTES: one 60 s chunk per minute per mic."""
    return members * ROOM_ROLL_MINUTES


def longest_round_run_minutes(members: int, seconds_per_call: float) -> float:
    return calls_for_session(members) * seconds_per_call / CLEAN_PARALLEL_CALLS / 60


RETRY_BACKOFF_S = 60


def retry_delay_s() -> float:
    """Retry backoff with jitter (metered-services rule 4): 60 s plus up to 50% random, so retrying jobs spread out."""
    return RETRY_BACKOFF_S * (1 + 0.5 * random.random())
