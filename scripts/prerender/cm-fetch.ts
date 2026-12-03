/**
 * P1765: reads the public calendar once per build. One total time limit covers connecting,
 * headers and the whole body; the size is capped; the answer must be a 200 that looks like a
 * calendar. Any failure throws, and the caller then leaves /cm as the plain frame.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCalendarStructure } from './cm-events';

export const CM_TIME_LIMIT_MS = 20_000;
export const CM_MAX_BYTES = 20 * 1024 * 1024;

export interface CmFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

export function calendarUrl(calendarId: string): string {
  return `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;
}

async function readBody(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new Error(`calendar is ${declared} bytes, over the ${maxBytes} limit`);
  if (!res.body) throw new Error('calendar answer has no body');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel();
      throw new Error(`calendar is over the ${maxBytes} byte limit`);
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

/** The same structure check the parser makes, not a search for two words. */
export function looksLikeCalendar(text: string): boolean {
  try {
    checkCalendarStructure(text);
    return true;
  } catch {
    return false;
  }
}

export async function fetchCalendar(url: string, options: CmFetchOptions = {}): Promise<string> {
  const { timeoutMs = CM_TIME_LIMIT_MS, maxBytes = CM_MAX_BYTES, fetchImpl = fetch } = options;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The abort ends fetch and body reads; the race also ends a reader that ignores the signal.
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`calendar took longer than ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const work = (async () => {
    const res = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (res.status !== 200) throw new Error(`calendar answered ${res.status}`);
    const text = await readBody(res, maxBytes);
    if (!looksLikeCalendar(text)) throw new Error('calendar answer is not a calendar');
    return text;
  })();
  work.catch(() => undefined); // a late failure after the limit fired must not go unhandled
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Obviously fake events, for every build that is not a production deploy. */
export const SAMPLE_ICS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cm-sample.ics');
/** The clock the sample's dates were written against: 10:00 Bangkok on 10 Jan 2026. */
export const SAMPLE_NOW_MS = Date.UTC(2026, 0, 10, 3, 0, 0);

export function readSampleCalendar(): string {
  return readFileSync(SAMPLE_ICS_PATH, 'utf8');
}
