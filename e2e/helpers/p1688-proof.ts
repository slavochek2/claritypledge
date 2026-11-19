/**
 * @file p1688-proof.ts
 * @description P1688: what the call proofs share. The fixed spoken script and how a transcript is scored against it
 * (the Android proof, e2e/p1688-android.spec.ts, and the browser proof's speaking stand-in microphone,
 * e2e/p1688-calls.spec.ts), and the step limit that turns a hang into a failed step with a name
 * (decisions.md 2026-11-19 [process]).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** One fixed script of plain English: spoken aloud for the phone, and recorded as the browser's stand-in voice. */
export const SCRIPT = [
  'Thank you for joining the call today. I would like to start by reviewing what we agreed last week about the schedule for the project.',
  'The first task is to finish the report and send it to the team by Friday morning.',
  'The second task is to prepare a short presentation for the customer meeting on Tuesday.',
  'If anyone has questions about the budget, please raise them now, because we need to confirm the numbers before the end of the month.',
  'After that, we will talk about the new office, the travel plans for the spring, and who will be responsible for booking the rooms.',
  'Let us begin with the report.',
].join(' ');

/** Words of a text, lower case, letters and digits only. */
export function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s']/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
}

/** Word edit distance (substitution, insertion, deletion each 1) between the script and a transcript: the spec's score. */
export function wordErrors(script: string[], heard: string[]): number {
  const prev = Array.from({ length: heard.length + 1 }, (_, j) => j);
  for (let i = 1; i <= script.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= heard.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (script[i - 1] === heard[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[heard.length];
}

/** How many of the script's words appear in the transcript (each transcript word used once). */
export function wordsFound(script: string[], heard: string[]): number {
  const pool = new Map<string, number>();
  for (const w of heard) pool.set(w, (pool.get(w) ?? 0) + 1);
  let found = 0;
  for (const w of script) {
    const n = pool.get(w) ?? 0;
    if (n > 0) {
      found += 1;
      pool.set(w, n - 1);
    }
  }
  return found;
}

/** A step that gives up after `ms` with an error naming it, so a hang becomes a failed step with a cause. */
export function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1000} s`)), ms); });
  work.catch(() => undefined); // a read that settles after its limit (or fails as the page closes) is not an unhandled error
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * The script spoken by macOS `say` into a 48 kHz mono 16-bit WAV, rewritten with a plain 44-byte header (`say` adds an
 * extra chunk before the samples) so Chromium's stand-in microphone can loop it. A second of silence closes each loop.
 * Throws when `say` is missing or writes something that is not that WAV: the speech tests then fail at setup, by name.
 */
export function writeSpeechWav(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1688-speech-'));
  const text = path.join(dir, 'script.txt');
  const raw = path.join(dir, 'say.wav');
  fs.writeFileSync(text, SCRIPT);
  execFileSync('say', ['-o', raw, '--file-format=WAVE', '--data-format=LEI16@48000', '-f', text], { timeout: 60_000 });
  const buf = fs.readFileSync(raw);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('say did not write a WAV');
  let fmt: { channels: number; rate: number; bits: number } | null = null;
  let data: Buffer | null = null;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = buf.toString('ascii', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(at + 10), rate: buf.readUInt32LE(at + 12), bits: buf.readUInt16LE(at + 22) };
    if (id === 'data') data = buf.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  if (!fmt || !data || fmt.channels !== 1 || fmt.rate !== 48_000 || fmt.bits !== 16) {
    throw new Error(`say wrote an unexpected WAV: ${JSON.stringify(fmt)}, ${data ? data.length : 0} sample bytes`);
  }
  const samples = Buffer.concat([data, Buffer.alloc(48_000 * 2)]);
  const out = Buffer.alloc(44 + samples.length);
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples.length, 4); out.write('WAVE', 8); out.write('fmt ', 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(48_000, 24);
  out.writeUInt32LE(96_000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36);
  out.writeUInt32LE(samples.length, 40);
  samples.copy(out, 44);
  const file = path.join(dir, 'speech.wav');
  fs.writeFileSync(file, out);
  return file;
}
