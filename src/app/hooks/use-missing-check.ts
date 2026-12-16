/**
 * @file use-missing-check.ts
 * @description P1857: a running round and its numbers arrive as two messages. While the second is missing the round has
 * nothing to show, so the state is read again until it is there.
 */
import { useEffect } from 'react';

const FIRST_WAIT_MS = 2500;
const LONGEST_WAIT_MS = 60_000;
/** About four and a half minutes in all. After that a reconnect or the next message reads the state, as for any news. */
const READS = 8;

/** Each wait is twice the one before, up to a minute, and up to a fifth shorter or longer, so that the people of one call do not read together. */
const waitFor = (n: number) => Math.min(FIRST_WAIT_MS * 2 ** n, LONGEST_WAIT_MS) * (0.8 + Math.random() * 0.4);

/** `roundId`: the running round whose numbers are missing, or null. One read at a time. */
export function useMissingCheck(roundId: string | null, read: () => Promise<void>) {
  useEffect(() => {
    if (!roundId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const next = (n: number) => {
      if (over || n >= READS) return;
      timer = setTimeout(() => { void read().catch(() => undefined).then(() => next(n + 1)); }, waitFor(n));
    };
    next(0);
    return () => { over = true; clearTimeout(timer); };
  }, [roundId, read]);
}
