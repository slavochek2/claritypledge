/**
 * @file call-offer-reads.ts
 * @description P1711: may the signed-in person call in a chat (chat_call_offered), kept for the page's lifetime per chat
 * and account. Review round 19 (Opus L1, Gemini 1): the call control is rebuilt each time a chat is opened (the chat body
 * is keyed by chat), so its own record of reads started again on every open, and reads that hang piled up with each
 * switch. Kept here instead, one chat and account makes at most 4 failed reads in a row however often it is opened,
 * covered or resynced, and never has two in flight.
 *
 * A failed read is retried at most 3 times, each only after its wait has passed: the first at once (the next resync or
 * uncover), then about 20 seconds, then about a minute, each scaled by a random 0.5 to 1.5; after the fourth failure no
 * wait passes (review round 17, Codex 2, metered-services rule 4). The waits use a clock that never goes back (round 18).
 * A read with no answer after 15 seconds is cancelled and counts as failed (round 19, Codex 5), so a request that never
 * returns cannot hold the one in-flight slot, and hide Call, for good.
 *
 * A "no" is kept for 10 minutes, a "yes" for the page (review round 20, Opus 6): calls switched on for a chat, or a person
 * let in, used to show no Call until a reload. A "no" past its 10 minutes is read again, at once while the chat stays
 * open (round 21, Codex 5) or when it is next opened, so a chat costs at most 6 more answered reads an hour, none while
 * the tab is hidden. A settled answer starts the failure count again (round 21, Opus 4), so failures hours apart cannot
 * add up to the fourth that ends retries; through outages, up to 4 failed reads may follow each answer (round 22, Opus 4). A "yes" that has since gone is answered by the pass request's refusal.
 */
import { callOffered } from '@/app/data/chat-calls';

const OFFER_RETRY_WAITS_MS = [0, 20_000, 60_000] as const;
export const OFFER_READ_DEADLINE_MS = 15_000;
export const OFFER_NO_KEPT_MS = 10 * 60_000;

/** answer: undefined not read yet (or a retry is due and cleared it); null the last read failed; true or false settled. */
interface Entry {
  answer: boolean | null | undefined;
  failed: number;
  at: number;
  wait: number;
  inFlight: Promise<boolean | null> | null;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

/** Called whenever a kept answer changes; reads nothing itself (review round 27: the transcript line's Join follows the
 *  header's answer without a second read). Returns the unsubscribe. */
export function subscribeOfferAnswers(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function announce(): void {
  for (const l of listeners) l();
}
const keyOf = (conversationId: string, account: string | null) => `${conversationId}|${account}`;

function entryFor(key: string): Entry {
  let e = entries.get(key);
  if (!e) {
    e = { answer: undefined, failed: 0, at: 0, wait: 0, inFlight: null };
    entries.set(key, e);
  }
  return e;
}

/** The entry's answer, a "no" past its time counting as not read. */
function current(e: Entry): boolean | null | undefined {
  return e.answer === false && performance.now() - e.at >= OFFER_NO_KEPT_MS ? undefined : e.answer;
}

/** The answer kept for this chat and account, without reading. */
export function cachedOffer(conversationId: string, account: string | null): boolean | null | undefined {
  const e = entries.get(keyOf(conversationId, account));
  return e ? current(e) : undefined;
}

/** Milliseconds until a kept "no" expires, or null when no "no" is kept (review round 21, Codex 5, Gemini 4). */
export function offerNoExpiresIn(conversationId: string, account: string | null): number | null {
  const e = entries.get(keyOf(conversationId, account));
  return e && e.answer === false ? Math.max(0, e.at + OFFER_NO_KEPT_MS - performance.now()) : null;
}

/** Reads unless an answer is kept; a read already in flight is shared, never sent twice. */
export function readOffer(conversationId: string, account: string | null): Promise<boolean | null> {
  const e = entryFor(keyOf(conversationId, account));
  if (e.inFlight) return e.inFlight;
  const kept = current(e);
  if (kept !== undefined) return Promise.resolve(kept);
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(null);
    }, OFFER_READ_DEADLINE_MS);
  });
  const read = Promise.race([callOffered(conversationId, abort.signal), late]).then((ok) => {
    clearTimeout(timer);
    e.inFlight = null;
    e.answer = ok;
    e.at = performance.now(); // when it was answered: a failure's wait, or a "no"'s 10 minutes, runs from here
    if (ok !== null) e.failed = 0;
    else {
      const base = OFFER_RETRY_WAITS_MS[e.failed];
      e.failed += 1;
      e.wait = base === undefined ? Infinity : base * (0.5 + Math.random());
    }
    announce();
    return ok;
  });
  e.inFlight = read;
  return read;
}

/** Clears a failed answer once its wait has passed, so the next read may go; true when it did. */
export function retryOffer(conversationId: string, account: string | null): boolean {
  const e = entries.get(keyOf(conversationId, account));
  if (!e || e.answer !== null || e.inFlight || performance.now() - e.at < e.wait) return false;
  e.answer = undefined;
  announce();
  return true;
}

/** Tests only: each test starts with nothing read. */
export function resetOfferReads(): void {
  entries.clear();
  listeners.clear();
}
