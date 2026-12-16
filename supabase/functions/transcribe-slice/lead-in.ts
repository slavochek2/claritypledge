/**
 * P1861: is the second a piece shares with the one before it silent?
 *
 * Each piece after a run's first starts with the last second of the piece before, so words spoken in that second come back
 * twice and the repeat is removed (dedup.ts). Words alone cannot tell that repeat from a person saying "No" again: with
 * nothing spoken in the shared second there is nothing to remove, and removing anyway deletes a real answer.
 */
const SAMPLES_PER_MS = 16;         // 16 kHz mono 16-bit, checked by validate.ts
const LEAD_IN_MS = 1_000;          // slice-recorder.ts LEAD_IN_MS
const FRAME_MS = 50;
/**
 * The shared second is silent when its loudest frame stays below this share (-20 dB) of the piece's loudest. Relative, so a quiet
 * microphone is judged like a loud one. A wrong "silent" leaves a doubled word on screen; background noise above it keeps
 * the old rule.
 */
const SILENT_SHARE = 0.1;

export function leadInIsSilent(audio: Uint8Array, dataBytes: number): boolean {
  const bytes = dataBytes - (dataBytes % 2);
  const data = new DataView(audio.buffer, audio.byteOffset + audio.byteLength - dataBytes, bytes);
  const frame = FRAME_MS * SAMPLES_PER_MS;
  const samples = bytes / 2;
  let leadIn = 0;
  let loudest = 0;
  for (let at = 0; at < samples; at += frame) {
    const end = Math.min(samples, at + frame);
    let sum = 0;
    for (let i = at; i < end; i++) sum += data.getInt16(i * 2, true) ** 2;
    const level = Math.sqrt(sum / (end - at));
    if (at < LEAD_IN_MS * SAMPLES_PER_MS) leadIn = Math.max(leadIn, level);
    loudest = Math.max(loudest, level);
  }
  return leadIn < loudest * SILENT_SHARE;
}
