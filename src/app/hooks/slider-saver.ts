/**
 * @file slider-saver.ts
 * @description P1950: holds the number of your own slider that the server has not confirmed, and gets it stored.
 * One save is on its way at a time, always the newest number, and a failed one is sent again. The slider shows the
 * held number while there is one, else the server's (use-slider-saver.ts), so no timer decides what is on screen.
 */
import * as Sentry from '@sentry/react';
import type { ListeningRound } from '@/app/data/call-listening-types';

export interface UnsavedSlider {
  roundId: string;
  value: number;
  /** The last try failed: the screen says it is not saved yet. */
  failing: boolean;
}

export interface SliderSaver {
  get: () => UnsavedSlider | null;
  subscribe: (listener: () => void) => () => void;
  /** Your finger moved: shown at once, sent by the next save(). */
  move: (roundId: string, value: number) => void;
  /** Sends what is held, now (a pause in the drag, the tab hides, the connection is back). */
  save: () => void;
  /** The value not stored yet for this round, or null. */
  pendingFor: (roundId: string) => number | null;
  /** The round is over: nothing of it is sent any more. */
  drop: (roundId: string) => void;
  /** Another call: forget everything, answers on their way included. */
  reset: () => void;
  /** Mounted: failed saves are tried again. Returns the stop. */
  start: () => () => void;
}

export interface SliderSaverOptions {
  send: (roundId: string, value: number) => Promise<ListeningRound>;
  onSaved: (round: ListeningRound) => void;
  /** The server said no for good; `words` is null when the round or the call is simply over. */
  onRefused: (words: string | null) => void;
  /** This device is in the call, so "must be in the call" means the server has not seen it come back yet. */
  inCall: boolean;
}

/** A request without an answer for this long counts as failed, so a hung one cannot hold back newer numbers. */
export const SAVE_LIMIT_MS = 10_000;
export const RETRY_MS = [1000, 2000, 4000, 8000] as const;

const wordsOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Only the server's own refusals are final. "call ending" also means the call's row was locked for a moment. */
function isFinal(words: string, inCall: boolean): boolean {
  if (!/^listening_game:/i.test(words) || /call ending/i.test(words)) return false;
  return !(inCall && /must be in the call/i.test(words));
}

let reported = false;
/** Once per page load, when a save that had failed is settled: while offline nothing could be sent anyway. */
function report(tries: number, settled: 'saved' | 'refused', lastWords: string): void {
  if (reported) return;
  reported = true;
  Sentry.captureMessage('Listening slider save failed', { level: 'warning', tags: { feature: 'p1950-slider-save', settled }, extra: { tries, lastWords } });
}
/** Tests only: a fresh page load. */
export function forgetSliderReports(): void {
  reported = false;
}

export function createSliderSaver({ send, onSaved, onRefused, inCall }: SliderSaverOptions): SliderSaver {
  const listeners = new Set<() => void>();
  let held: UnsavedSlider | null = null;
  let ready = false; // the held number may be sent (the drag paused)
  let busy = false;
  let running = false;
  let visit = 0;
  let failures = 0;
  let lastWords = '';
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stored: { roundId: string; value: number; version: number } | null = null;
  // The newest save that passed its time limit and landed after all: it may have replaced a newer number.
  let late: { roundId: string; value: number; version: number } | null = null;

  const hold = (next: UnsavedSlider | null) => {
    held = next;
    listeners.forEach((l) => l());
  };

  const replacedByLate = () =>
    late !== null && stored !== null && late.roundId === stored.roundId && late.version > stored.version && late.value !== stored.value;

  function landedLate(roundId: string, value: number, round: ListeningRound): void {
    const version = round.stateVersion ?? 0;
    if (!late || late.roundId !== roundId || version > late.version) late = { roundId, value, version };
    onSaved(round);
    // With a number held, its own save settles this (landed); with none, the stored one goes again.
    if (held || !stored || !replacedByLate()) return;
    ready = true;
    hold({ roundId: stored.roundId, value: stored.value, failing: false });
    void attempt();
  }

  function sendWithinLimit(roundId: string, value: number, sentIn: number): Promise<ListeningRound> {
    return new Promise((resolve, reject) => {
      let over = false;
      const limit = setTimeout(() => { over = true; reject(new Error('no answer in time')); }, SAVE_LIMIT_MS);
      send(roundId, value).then(
        (round) => {
          clearTimeout(limit);
          if (!over) resolve(round);
          else if (sentIn === visit) landedLate(roundId, value, round);
        },
        (err: unknown) => { clearTimeout(limit); reject(err instanceof Error ? err : new Error(wordsOf(err))); },
      );
    });
  }

  function landed(sent: UnsavedSlider, round: ListeningRound): void {
    stored = { roundId: sent.roundId, value: sent.value, version: round.stateVersion ?? 0 };
    const again = replacedByLate();
    late = null;
    if (failures > 0) report(failures, 'saved', lastWords);
    failures = 0;
    onSaved(round);
    if (!held) return;
    if (!again && held.roundId === sent.roundId && held.value === sent.value) hold(null);
    else {
      hold({ ...held, failing: false });
      void attempt();
    }
  }

  function failed(sent: UnsavedSlider, words: string): void {
    if (held?.roundId !== sent.roundId) { // its round is over
      failures = 0;
      void attempt();
      return;
    }
    lastWords = words;
    if (isFinal(words, inCall)) {
      const over = /not active|has ended|already closed/i.test(words);
      if (!over) report(failures + 1, 'refused', words);
      failures = 0;
      hold(null);
      onRefused(over ? null : words.replace(/^listening_game:\s*/i, ''));
      return;
    }
    failures += 1;
    hold({ ...held, failing: true });
    if (running) retryTimer = setTimeout(() => void attempt(), RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]);
  }

  async function attempt(): Promise<void> {
    if (busy || !ready || !held) return;
    clearTimeout(retryTimer);
    busy = true;
    const sent = held;
    const sentIn = visit;
    let round: ListeningRound | null = null;
    let words = '';
    try {
      round = await sendWithinLimit(sent.roundId, sent.value, sentIn);
    } catch (err) {
      words = wordsOf(err);
    }
    if (sentIn !== visit) return; // another call since: reset() already freed the way
    busy = false;
    if (round) landed(sent, round);
    else failed(sent, words);
  }

  return {
    get: () => held,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    move: (roundId, value) => {
      ready = false;
      hold({ roundId, value, failing: held?.roundId === roundId && held.failing });
    },
    save: () => { ready = true; void attempt(); },
    pendingFor: (roundId) => (held?.roundId === roundId ? held.value : null),
    drop: (roundId) => {
      if (stored?.roundId === roundId) stored = null;
      if (held?.roundId !== roundId) return;
      clearTimeout(retryTimer);
      failures = 0;
      hold(null);
    },
    reset: () => {
      visit += 1;
      clearTimeout(retryTimer);
      busy = false;
      failures = 0;
      stored = null;
      late = null;
      if (held) hold(null);
    },
    start: () => {
      running = true;
      return () => { running = false; clearTimeout(retryTimer); };
    },
  };
}
