#!/usr/bin/env bash
# scripts/deploy-recording-combine.sh — P1799: deploy the recording combine Cloud Run JOB (services/recording-combine).
#
#   ./scripts/deploy-recording-combine.sh            build from source and deploy the TEST job, then grant the
#                                                    call-recording function's account the right to run it
#
# TEST only by default (founder, 2026-12-09: the bucket and the job are created on TEST; prod spend needs the founder's
# OK at deploy). A prod deploy is the same script with every value below set explicitly and RECORDING_ENV=prod.
#
# Environment (TEST defaults):
#   RECORDING_ENV               test (default) or prod; prod refuses unless every value below is set by hand
#   RECORDING_JOB               job name (default recording-combine-test)
#   GCP_PROJECT                 default gen-lang-client-0869694595
#   GCP_REGION                  default us-central1 (the bucket's region: reads through the mount stay in region)
#   GCS_RECORDING_BUCKET        default claritypledge-recordings-test
#   RECORDING_COMBINE_SA        the job's runtime account (default cp-recording-combine-test@...)
#   RECORDING_SIGNER_SA         the call-recording function's account, granted run.developer on this job
#   RECORDING_CALLBACK_URL      the call-recording function's public URL (TEST: the self-hosted origin + /functions/v1/call-recording)
#   SUPABASE_ANON_KEY           the project's anon key (public; the gateway needs a JWT-shaped key)
#
# Sizing (spec §10 and Cost Budget): 4 vCPU, 8 GiB, 12 h timeout (three encodes of a 180-minute call at 0.5x realtime
# are about 4.5 h; the timeout only caps a stuck run, time used is what is billed), one task, no automatic retry (the tick retries a
# failed run later, at most 4 tries). Measure a 4-person hour before trusting the budget's 0.5x realtime.
# Output contract (shell-safety.md): status lines use ':' separators; no redirect characters in output.
set -euo pipefail

ENVIRONMENT="${RECORDING_ENV:-test}"
PROJECT="${GCP_PROJECT:-gen-lang-client-0869694595}"
REGION="${GCP_REGION:-us-central1}"
if [ "$ENVIRONMENT" = prod ]; then
  for v in RECORDING_JOB GCS_RECORDING_BUCKET RECORDING_COMBINE_SA RECORDING_SIGNER_SA RECORDING_CALLBACK_URL SUPABASE_ANON_KEY; do
    if [ -z "${!v:-}" ]; then echo "REFUSED: prod needs $v set explicitly"; exit 2; fi
  done
elif [ "$ENVIRONMENT" != test ]; then
  echo "REFUSED: RECORDING_ENV must be test or prod"; exit 2
fi
JOB="${RECORDING_JOB:-recording-combine-test}"
BUCKET="${GCS_RECORDING_BUCKET:-claritypledge-recordings-test}"
COMBINE_SA="${RECORDING_COMBINE_SA:-cp-recording-combine-test@${PROJECT}.iam.gserviceaccount.com}"
SIGNER_SA="${RECORDING_SIGNER_SA:-cp-call-recording-test@${PROJECT}.iam.gserviceaccount.com}"
: "${RECORDING_CALLBACK_URL:?set RECORDING_CALLBACK_URL to the call-recording function URL}"
: "${SUPABASE_ANON_KEY:?set SUPABASE_ANON_KEY (the project anon key)}"
case "$RECORDING_CALLBACK_URL" in https://*/functions/v1/call-recording) ;; *) echo "REFUSED: RECORDING_CALLBACK_URL must be https and end in /functions/v1/call-recording"; exit 2 ;; esac

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENVFILE="$(mktemp "${TMPDIR:-/tmp}/recording-combine-env.XXXXXX")"
trap 'rm -f "$ENVFILE"' EXIT
chmod 600 "$ENVFILE"
# YAML env file: the anon key never appears in a command argument.
printf 'GCS_RECORDING_BUCKET: "%s"\nRECORDING_MOUNT: "/mnt/rec"\nRECORDING_CALLBACK_URL: "%s"\nSUPABASE_ANON_KEY: "%s"\n' \
  "$BUCKET" "$RECORDING_CALLBACK_URL" "$SUPABASE_ANON_KEY" >"$ENVFILE"

# Built with `gcloud builds submit` (staged in the project's Cloud Build bucket, as every earlier image here), then
# deployed by digest. `run jobs deploy --source` stages in a separate bucket the build account cannot read.
# Tagged by the content it builds (committed or not), so a tag never names code it does not hold.
TAG="src-$(cd "$here/services/recording-combine" && cat Dockerfile combine.py main.py | shasum -a 256 | cut -c1-12)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/cloud-run-source-deploy/recording-combine:${TAG}"
echo "BUILD: ${IMAGE}"
gcloud builds submit "$here/services/recording-combine" --project="$PROJECT" --region="$REGION" --tag="$IMAGE" --quiet
DIGEST="$(gcloud artifacts docker images describe "$IMAGE" --project="$PROJECT" --format='value(image_summary.digest)')"
echo "DEPLOY: job ${JOB} in ${PROJECT}/${REGION}, bucket ${BUCKET}, image digest ${DIGEST}"
gcloud run jobs deploy "$JOB" --project="$PROJECT" --region="$REGION" \
  --image="${IMAGE%%:*}@${DIGEST}" \
  --service-account="$COMBINE_SA" \
  --tasks=1 --max-retries=0 --task-timeout=12h --cpu=4 --memory=8Gi \
  --execution-environment=gen2 \
  --add-volume="name=rec,type=cloud-storage,bucket=${BUCKET},readonly=true" \
  --add-volume-mount="volume=rec,mount-path=/mnt/rec" \
  --env-vars-file="$ENVFILE" --quiet

# The call-recording function starts runs with a per-run manifest: run.jobs.runWithOverrides, on this job only.
gcloud run jobs add-iam-policy-binding "$JOB" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:${SIGNER_SA}" --role="roles/run.developer" --format=none
echo "DONE: ${JOB} deployed; set RECORDING_COMBINE_JOB=projects/${PROJECT}/locations/${REGION}/jobs/${JOB} on the function"
