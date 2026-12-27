/**
 * @file p1688-proof.ts
 * @description P1688: what the call proofs share. The fixed spoken script and how a transcript is scored against it
 * (the Android proof, e2e/p1688-android.spec.ts, and the browser proof's speaking stand-in microphone,
 * e2e/p1688-calls.spec.ts), and the step limit that turns a hang into a failed step with a name
 * (decisions.md 2026-11-19 [process]).
 */
import type { BrowserContext } from '@playwright/test';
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
 * The archive requests a capture's pages were allowed to make over the whole run (one module, one worker, serial cases):
 * an upper bound on those sent, since one admitted as its page closes is counted. Refused ones only in `refused`.
 */
export interface ArchiveTraffic { signs: number; puts: number; reserves: number; refused: number }

/**
 * The most of each kind one run may send. A run with no retries at the spec's slowest ceiling records at most 141
 * chunks, each one signing call, one PUT and one chunk-number call (a passing run can add a few retried calls), so this
 * is about twice that: a run whose uploads keep failing (any shape, retried or refused) stops sending there instead of
 * until its pages close.
 */
export const ARCHIVE_CEILING = { signs: 300, puts: 300, reserves: 300 } as const;

function archiveKind(url: URL, method: string): 'signs' | 'puts' | 'reserves' | null {
  if (method === 'PUT' && [...url.searchParams.keys()].some((k) => k.toLowerCase() === 'x-goog-signature')) return 'puts'; // a V4 signed upload URL, any casing
  if (method === 'POST' && url.pathname.endsWith('/functions/v1/gcs-signed-url')) return 'signs';
  if (method === 'POST' && /\/rest\/v1\/rpc\/reserve_room_chunk_number(_after_gap)?$/.test(url.pathname)) return 'reserves';
  return null;
}

/**
 * Counts every archive request this context's pages make into `traffic`, and past `ceiling` refuses it in the page
 * before it leaves, so the metered cost of a run is bounded whatever the failure shape. The app sees a refusal as a
 * failed fetch and logs a failed upload, so a capped case fails on its console errors.
 *
 * It wraps the page's `fetch` (every archive call is one: the signing call and the upload in api.ts, the chunk-number
 * calls through supabase-js) rather than routing the context, because a Playwright route makes Chromium intercept every
 * request and Playwright then answers each CORS preflight itself: the proof would stop testing any server's CORS answer.
 * The page passes only URLs that may be archive calls; the runner classifies them with `archiveKind`, so one test decides.
 * A page without the runner's admission function refuses every such call rather than send it uncounted.
 */
export async function capArchiveTraffic(context: BrowserContext, traffic: ArchiveTraffic, ceiling: { signs: number; puts: number; reserves: number } = ARCHIVE_CEILING): Promise<void> {
  await context.exposeBinding('__p1688ArchiveAdmit', (_source, url: string, method: string) => {
    const kind = archiveKind(new URL(url), method.toUpperCase());
    if (kind === null) return true; // matched the page's broad test only (another method, or a near name): not archive traffic
    if (traffic[kind] >= ceiling[kind]) {
      traffic.refused += 1;
      return false;
    }
    traffic[kind] += 1; // admitted: counted before the page sends it, so the ceiling holds for calls made at once
    return true;
  });
  await context.addInitScript(() => {
    const w = window as unknown as { fetch: typeof fetch; __p1688ArchiveAdmit?: (url: string, method: string) => Promise<boolean> };
    const real = w.fetch.bind(window);
    w.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (/X-Goog-Signature|gcs-signed-url|reserve_room_chunk_number/i.test(url)) { // broad; the runner decides exactly
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        const admit = w.__p1688ArchiveAdmit;
        if (typeof admit !== 'function' || !(await admit(new URL(url, location.href).href, method))) {
          throw new TypeError('Failed to fetch (refused by the P1688 proof: archive ceiling reached, or no counter)');
        }
      }
      return real(input, init);
    }) as typeof fetch;
  });
}

/**
 * A page's inbound audio energy (summed over its open connections) at the time the browser gathered it, ms. `energy`
 * is NaN when an inbound audio report carried no energy counter, so a missing counter is never read as silence.
 */
export interface EnergySample { energy: number; at: number }

/** Under 5% of the unmuted rate, less a rounding margin, so a leak worth exactly 5% fails however the division rounds. */
export const LEAK_CUTOFF = 0.05 - 1e-9;

/** One start of the in-page sampler: its samples, the page-clock times (ms) of reads that failed or found no inbound audio report, stop flag, read in flight. */
export interface SamplerState { samples: EnergySample[]; failures: number[]; stopped: boolean; busy: Promise<void> }

/**
 * Runs IN THE PAGE (`page.evaluate(startSampler, until)`): reads the inbound audio energy of every open connection in
 * `window.__p1688.pcs` every 500 ms into a fresh `window.__p1688Sampler`, stopping any earlier start, and stops by
 * itself after the first sample timed at or after `until` (ms, the stats clock; one without an energy counter included), so no read happens past the end
 * of what is judged. Self-contained, since Playwright sends only its source to the page.
 */
export function startSampler(until: number): void {
  const w = window as unknown as { __p1688: { pcs: RTCPeerConnection[] }; __p1688Sampler?: SamplerState };
  if (w.__p1688Sampler) w.__p1688Sampler.stopped = true;
  const state: SamplerState = { samples: [], failures: [], stopped: false, busy: Promise.resolve() };
  w.__p1688Sampler = state;
  const read = async () => {
    // A read that fails or finds no report is timed when it STARTED: one begun inside the drain is not judged, even if
    // getStats() returns after the drain ends. Reads run one at a time, so it still lies before the next sample.
    const startedAt = Date.now();
    try {
      let energy = 0;
      let at = 0;
      for (const pc of w.__p1688.pcs) {
        if (pc.connectionState === 'closed') continue;
        for (const r of (await pc.getStats()).values()) {
          const st = r as { type: string; kind?: string; totalAudioEnergy?: number; timestamp: number };
          if (st.type === 'inbound-rtp' && st.kind === 'audio') {
            energy += typeof st.totalAudioEnergy === 'number' && Number.isFinite(st.totalAudioEnergy) ? st.totalAudioEnergy : Number.NaN;
            at = Math.max(at, st.timestamp);
          }
        }
      }
      // A read that found no inbound audio report has no stats time; it is recorded like a failed read, by the page
      // clock, so the judge places it in or out of the span by when it happened, not by a missing time.
      if (!(at > 0)) { state.failures.push(startedAt); return; }
      state.samples.push({ energy, at });
      if (at >= until) state.stopped = true; // the end is reached, even by a sample without a counter: no further read (the judge reports it)
    } catch {
      state.failures.push(startedAt); // judged by when it started: one inside the judged span fails the run
    }
  };
  const tick = () => {
    if (state.stopped) return;
    state.busy = read().then(() => { if (!state.stopped) setTimeout(tick, 500); });
  };
  tick();
}

/** Runs IN THE PAGE: the time of the sampler's last sample, 0 before any. */
export function lastSampleAt(): number {
  const got = (window as unknown as { __p1688Sampler?: SamplerState }).__p1688Sampler?.samples ?? [];
  const last = got[got.length - 1];
  return last ? last.at : 0; // the same rule the sampler seals by
}

/**
 * Runs IN THE PAGE: stops the sampler, waits for the read in flight (so its failure counts), returns what it got.
 * With `waitMs`, waits at most that long, so a stats read that never returns cannot hide what was already collected;
 * `pending` then says a read was still in flight.
 */
export async function stopSampler(waitMs?: number): Promise<{ samples: EnergySample[]; failures: number[]; pending: boolean }> {
  const state = (window as unknown as { __p1688Sampler?: SamplerState }).__p1688Sampler;
  if (!state) return { samples: [], failures: [], pending: false };
  state.stopped = true;
  let pending = true;
  const done = state.busy.then(() => { pending = false; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await (waitMs === undefined ? done : Promise.race([done, new Promise((r) => { timer = setTimeout(r, waitMs); })]));
  } finally {
    clearTimeout(timer); // no timer left running in the page
  }
  return { samples: [...state.samples], failures: [...state.failures], pending };
}

/**
 * Judges samples taken in the page every ~500 ms while a speaker is muted. The judged span runs from the first sample at
 * or after `from` (at most `maxGapMs` after it) to the first sample at or after `to`; both are returned (`start`,
 * `end`) so a caller can score anything else over exactly that span, and samples outside it are not judged. Problems:
 * no unmuted rate, no sample soon enough after `from`, none at or after `to`, a judged sample without inbound audio
 * stats or without an energy counter, a read that failed inside the span (`failedAt`, ms), a gap over `maxGapMs`, energy that falls (a connection closed mid-measurement is not silence), or no 4 s
 * window at all. `worst` is the highest energy rate, as a share of `loudRate`, over the windows from each sample to the
 * first one 4 s or more after it, and to each sample from the last one 4 s or more before it: a burst shorter than
 * 2.5 s lies whole inside one of them wherever it falls, ends included, and each lasts at most 4 s + `maxGapMs`.
 */
export function judgeSilence(all: EnergySample[], loudRate: number, from: number, to: number, failedAt: number[] = [], maxGapMs = 1_500): { worst: number; windows: number; start: number; end: number; problems: string[] } {
  const fail = (problem: string) => ({ worst: Number.NaN, windows: 0, start: Number.NaN, end: Number.NaN, problems: [problem] });
  if (!(loudRate > 0 && Number.isFinite(loudRate))) return fail(`no unmuted rate to compare with (${loudRate})`);
  // Failed (or report-less) reads from the start up to `until`, named in an early failure; the drain's are not counted.
  const failedTo = (until: number) => {
    const n = failedAt.filter((t) => t >= from && t <= until).length;
    return n ? ` (${n} stats read(s) from the start on failed or found no inbound audio)` : '';
  };
  const failed = failedTo(Infinity);
  const first = all.findIndex((s) => s.at >= from);
  if (first < 0) return fail(`no sample at or after the start${failed}`);
  if (all[first].at - from > maxGapMs) return fail(`the first sample came ${Math.round(all[first].at - from)} ms after the start${failedTo(all[first].at)}`);
  const lastAt = all.findIndex((s, i) => i >= first && s.at >= to); // as the sampler seals: a missing counter there is judged below
  if (lastAt < 0) return fail(`no sample at or after the end${failed}`);
  const samples = all.slice(first, lastAt + 1); // samples outside the span (the drain, reads after the end) are not judged
  const blind = samples.findIndex((s) => !(s.at > 0) || !Number.isFinite(s.energy));
  // The last judged sample was found by `at >= to`, so its time is always a real one to bound the count by.
  if (blind >= 0) return fail(`judged sample ${blind} has no inbound audio stats or no energy counter${failedTo(samples[samples.length - 1].at)}`);
  const problems: string[] = [];
  const failedIn = failedAt.filter((t) => t >= from && t <= samples[samples.length - 1].at); // from `from`: a failure before the first judged sample leaves part of the span unread
  if (failedIn.length) problems.push(`${failedIn.length} stats read(s) failed or found no inbound audio inside the judged span`);
  for (let i = 1; i < samples.length; i++) {
    const gap = samples[i].at - samples[i - 1].at;
    if (!(gap > 0 && gap <= maxGapMs)) problems.push(`a gap of ${Math.round(gap)} ms before sample ${i}`);
    if (samples[i].energy < samples[i - 1].energy) problems.push(`energy fell at sample ${i}`);
  }
  let worst = 0;
  let windows = 0;
  const rate = (i: number, j: number) => (samples[j].energy - samples[i].energy) / (samples[j].at - samples[i].at) / loudRate;
  for (let i = 0; i < samples.length; i++) { // forward: from each sample
    let j = i + 1; // searched afresh for each sample, as in the backward pass
    while (j < samples.length && samples[j].at - samples[i].at < 4_000) j++;
    if (j >= samples.length) continue;
    windows += 1;
    worst = Math.max(worst, rate(i, j));
  }
  for (let j = samples.length - 1; j > 0; j--) { // backward: to each sample, so the tail is covered too
    let i = j - 1; // searched afresh for each sample, so a sample out of time order (already a problem) skips no window
    while (i >= 0 && samples[j].at - samples[i].at < 4_000) i--;
    if (i < 0) continue;
    windows += 1;
    worst = Math.max(worst, rate(i, j));
  }
  if (windows === 0) problems.push('no 4 s window');
  return { worst, windows, start: samples[0].at, end: samples[samples.length - 1].at, problems };
}

/**
 * The script spoken by macOS `say` into a 48 kHz mono 16-bit WAV, rewritten with a plain 44-byte header (`say` adds an
 * extra chunk before the samples) so Chromium's stand-in microphone can loop it. A second of silence closes each loop.
 * Throws when `say` is missing or writes something that is not that WAV: the speech tests then fail at setup, by name.
 * The file sits alone in a new temporary folder: the caller removes `path.dirname(file)` when done.
 */
export function writeSpeechWav(script = SCRIPT): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1688-speech-'));
  try {
    return speechInto(dir, script);
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true }); // a failed setup leaves nothing behind
    throw e;
  }
}

function speechInto(dir: string, script: string): string {
  const text = path.join(dir, 'script.txt');
  const raw = path.join(dir, 'say.wav');
  fs.writeFileSync(text, script);
  execFileSync('say', ['-o', raw, '--file-format=WAVE', '--data-format=LEI16@48000', '-f', text], { timeout: 60_000 });
  const buf = fs.readFileSync(raw);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('say did not write a WAV');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let data: Buffer | null = null;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = buf.toString('ascii', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (at + 8 + size > buf.length || (id === 'fmt ' && size < 16)) throw new Error(`say wrote a truncated WAV chunk '${id}'`);
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(at + 8), channels: buf.readUInt16LE(at + 10), rate: buf.readUInt32LE(at + 12), bits: buf.readUInt16LE(at + 22) };
    if (id === 'data') data = buf.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== 48_000 || fmt.bits !== 16) {
    throw new Error(`say wrote an unexpected WAV: ${JSON.stringify(fmt)}, ${data ? data.length : 0} sample bytes`);
  }
  // At least 10 s of whole frames with a signal in them (the script runs about 30 s): `say` can succeed and write none.
  let peak = 0;
  for (let i = 0; i + 1 < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
  if (data.length < 10 * 96_000 || data.length % 2 !== 0 || peak < 1_000) {
    throw new Error(`say wrote no usable speech: ${data.length} sample bytes, peak ${peak}`);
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

/** The call engine's note that a camera answer arrived for a request the page had already given up on. */
export const LATE_ANSWER = /^missing track resolver for [^\n]*$/;

/**
 * The two-network proof's one excused error (founder decision 2026-11-24, after run 33). On a slow mobile link the
 * server can answer the first camera request after the engine's wait; the app then asks for the camera again, and the
 * engine logs the late answer to the dropped request. That note does not fail the proof when the same page sent at
 * least one more camera request after the press than there are such notes; any other error, or more notes than
 * extra requests, is counted as before. `cameraRequests` is the page's own count of camera requests sent since the
 * press (null when unread: nothing is excused). The proof still requires both sides to see and hear. The page records
 * message kinds, not content, so a microphone request after the press would count too; the two-network proof sends none
 * (muting does not send one, and it never starts recording, the only thing that hands the microphone over).
 */
export function lateAnswersExcused(errors: string[], cameraRequests: number | null): { counted: string[]; excused: string[] } {
  const late = errors.filter((e) => LATE_ANSWER.test(e));
  if (cameraRequests === null || !Number.isInteger(cameraRequests) || late.length === 0 || late.length > cameraRequests - 1) return { counted: errors, excused: [] };
  return { counted: errors.filter((e) => !LATE_ANSWER.test(e)), excused: late };
}
