# P1799: recording-combine — the Cloud Run JOB that builds a recording's combined MP4 and per-device tracks.
# ffmpeg encodes; Python (standard library only) talks to storage and reports back. No pip install: nothing to lock.
# Base pinned by index digest, the same as services/transcribe-room-batch (python:3.12-slim as resolved 2026-10-25).
FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# fonts-dejavu-core: the name card's font (FONT_FILE default).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY combine.py main.py ./

RUN useradd -r -m -d /home/appuser -s /bin/false appuser && chown -R appuser:appuser /app
USER appuser

CMD ["python", "main.py"]
