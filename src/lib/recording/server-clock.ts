/**
 * @file server-clock.ts
 * @description P1799 Solution §9: each device measures its offset from the database server's clock with a small function
 * returning the server time, on joining a recording and every 60 s, keeping the sample with the shortest round trip in each
 * window. Segments then carry, in server time, when their data arrived. Client wall clocks are never trusted: local time is
 * read from a monotonic source (`performance.timeOrigin + performance.now()`) and moved onto the server's clock by the
 * offset.
 */

export const CLOCK_WINDOW_MS = 60_000;

/** An offset in use is replaced by the current window's best after this many windows, stall or not. */
const STALE_WINDOWS = 3;

export interface ClockSample {
  /** Local monotonic ms when the request left. */
  sentAt: number;
  /** Local monotonic ms when the answer arrived. */
  receivedAt: number;
  /** The server's time in epoch ms. */
  serverMs: number;
}

export interface ClockEstimate {
  /** serverMs - localMs. */
  offsetMs: number;
  rttMs: number;
}

export function estimateOf(s: ClockSample): ClockEstimate {
  const rttMs = Math.max(0, s.receivedAt - s.sentAt);
  const mid = s.sentAt + rttMs / 2;
  return { offsetMs: s.serverMs - mid, rttMs };
}

/** Keeps the best (shortest round trip) sample of the current window and the offset of the last finished window. */
export class ServerClock {
  private windowStart: number | null = null;
  private best: ClockEstimate | null = null;
  private current: ClockEstimate | null = null;
  private currentAt: number | null = null;

  constructor(private readonly windowMs = CLOCK_WINDOW_MS) {}

  add(sample: ClockSample): void {
    const e = estimateOf(sample);
    if (this.windowStart === null || sample.receivedAt - this.windowStart >= this.windowMs) {
      this.windowStart = sample.receivedAt;
      this.best = e;
    } else if (!this.best || e.rttMs < this.best.rttMs) {
      this.best = e;
    }
    // The window's best replaces the offset in use unless its round trip is a stall next to it (a busy tab, a slow
    // request: INBOX-481 3). An offset never outlives three windows, so a network that stays slower is followed.
    const best = this.best as ClockEstimate;
    const old = this.currentAt !== null && sample.receivedAt - this.currentAt >= STALE_WINDOWS * this.windowMs;
    if (!this.current || best.rttMs <= stallLimit(this.current.rttMs) || old) {
      this.current = best;
      this.currentAt = sample.receivedAt;
    }
  }

  /** The offset in use, or null before the first sample. */
  estimate(): ClockEstimate | null {
    return this.current;
  }

  /** A local monotonic time on the server's clock (epoch ms), or null before the first sample. */
  toServer(localMs: number): number | null {
    return this.current ? Math.round(localMs + this.current.offsetMs) : null;
  }
}


/** A round trip this much worse than the one in use is a stall, not a measurement. */
function stallLimit(rttMs: number): number {
  return Math.max(rttMs * 2, rttMs + 200);
}

/** How many samples one measurement takes (INBOX-481 3): the shortest round trip of a burst is kept. */
export const CLOCK_BURST = 3;

/** One measurement: a short burst of samples, added in turn, so a single slow request never sets the offset. */
export async function sampleBurst(clock: ServerClock, fetchServerMs: () => Promise<number>, now: () => number = localNow): Promise<void> {
  for (let i = 0; i < CLOCK_BURST; i += 1) {
    try {
      clock.add(await sampleServerClock(fetchServerMs, now));
    } catch {
      // One failed request: the others in the burst still count.
    }
  }
}

/** Local monotonic epoch ms. */
export function localNow(): number {
  return performance.timeOrigin + performance.now();
}

/** Takes one sample: `fetchServerMs` is the database function returning the server time in epoch ms. */
export async function sampleServerClock(fetchServerMs: () => Promise<number>, now: () => number = localNow): Promise<ClockSample> {
  const sentAt = now();
  const serverMs = await fetchServerMs();
  const receivedAt = now();
  return { sentAt, receivedAt, serverMs };
}
