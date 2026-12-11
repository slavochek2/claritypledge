#!/usr/bin/env bash
# scripts/gcs-recordings-bucket.sh — P1799: the private GCS bucket behind studio recordings of calls, as code.
#
#   ./scripts/gcs-recordings-bucket.sh            apply: create the bucket if absent, then (re)apply every setting
#   ./scripts/gcs-recordings-bucket.sh --check    read-only drift check (exit 1 drift, 3 unreadable)
#
# The settings are the chat voice bucket's (scripts/gcs-chat-voice-bucket.sh, which this runs), with two differences:
#   * lifecycle: delete objects 120 days after creation. The app deletes a recording's objects at its expiry (stop + 90
#     days, the minute check in supabase/functions/call-recording); this rule is only the backstop (spec §12).
#   * CORS also lists Content-Range: the browser uploads each segment through a resumable session in pieces.
# Private, no versioning and no soft delete, as for voice: deleting a recording must really remove the bytes.
#
# Environment:
#   GCS_RECORDING_BUCKET   bucket name (default claritypledge-recordings-test; prod needs the founder's OK, spec 2026-12-09)
#   GCS_RECORDING_SIGNER   the call-recording function's service account (holds objectUser on this bucket)
#   GCS_LOCATION           REQUIRED when the bucket has to be created; never guessed
#   GCP_PROJECT, GCLOUD_BIN as in gcs-chat-voice-bucket.sh
#
# Run it by hand with a human watching: it changes cloud configuration. Nothing in CI or a hook calls it.
set -euo pipefail

: "${GCS_RECORDING_SIGNER:?set GCS_RECORDING_SIGNER to the call-recording service account email}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GCS_CHAT_VOICE_BUCKET="${GCS_RECORDING_BUCKET:-claritypledge-recordings-test}" \
GCS_CHAT_VOICE_SIGNER="$GCS_RECORDING_SIGNER" \
GCS_LIFECYCLE_AGE_DAYS=120 \
GCS_EXTRA_CORS_HEADERS="Content-Range" \
  exec "$here/gcs-chat-voice-bucket.sh" "$@"
