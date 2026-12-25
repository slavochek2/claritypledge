import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { isTermsBehind } from '@/lib/terms-version';
import { CLOCK_SLACK_MS } from '@/lib/sign-in-methods';

/**
 * P1926: a tap on Continue (notice) or Agree (popup) is the person's whole answer. It is written to this device at
 * the moment of the tap, before anything awaits (answerTerms, terms-answer-given-here.ts), and forgotten once the
 * profile is seen saved. When the app is closed in between, the next opening finishes that save instead of asking.
 *
 * One entry per account, each naming the terms version it answered and a token for that one tap: it counts only for
 * that account and that version, another account on the same phone neither uses nor wipes it, and a save forgets only
 * the entry it was saving. An entry from a newer build (P1587: an installed app can run the previous one) is left alone,
 * for the same account too: neither a tap nor a save here replaces or removes it, only "Decline and log out" does. An entry
 * for older terms is ignored when read and dropped from storage on the next write. Only answerTerms writes an entry: never a check, and never the
 * sign-up line (P1781 keeps its own). Without storage nothing is remembered, and a tap is as safe as its save, as before.
 *
 * A tap waits at most MAX_AGE_MS for its save. The record's accepted_at is the server's time of the save, never a time
 * the device supplies, so an old tap saved late would carry a date far from the tap; past the limit the person is
 * simply asked again.
 */
const KEY = 'cp-terms-answers-pending';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type TermsAnswerMode = 'explicit' | 'notice';
export interface PendingTermsAnswer { version: string; mode: TermsAnswerMode; token: string; at: number }
type Stored = Record<string, PendingTermsAnswer>;

function isEntry(p: unknown): p is PendingTermsAnswer {
  const e = p as Partial<PendingTermsAnswer> | null;
  return !!e && typeof e.version === 'string' && typeof e.token === 'string' && Number.isFinite(e.at)
    && (e.mode === 'explicit' || e.mode === 'notice');
}

/** A tap from the last MAX_AGE_MS by this device's clock; a time ahead of it beyond the slack counts as wrong, not as recent. */
function isRecent(at: number): boolean {
  const age = Date.now() - at;
  return age > -CLOCK_SLACK_MS && age < MAX_AGE_MS;
}

/** Everything stored, unchecked; empty when storage is off or unreadable. */
function readRaw(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {}; // nothing remembered, so the popup asks
  }
}

/** Everything stored that is still worth keeping: well-formed, recent, and not for older terms than this build's. */
function readStored(): Stored {
  return Object.fromEntries(
    Object.entries(readRaw()).filter(
      (e): e is [string, PendingTermsAnswer] => isEntry(e[1]) && isRecent(e[1].at) && !isTermsBehind(e[1].version),
    ),
  );
}

function writeStored(all: Stored): void {
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage is off: nothing can be remembered.
  }
}

const isOwnBuilds = (entry: PendingTermsAnswer | undefined) => entry?.version === CURRENT_TERMS_VERSION;

function without(all: Stored, userId: string): Stored {
  return Object.fromEntries(Object.entries(all).filter(([id]) => id !== userId));
}

/** Call synchronously, in the tap's own handler, before anything awaits. Returns this tap's token. */
export function rememberTermsAnswer(userId: string, mode: TermsAnswerMode): string {
  const at = Date.now();
  const token = `${at.toString(36)}-${Math.random().toString(36).slice(2)}`;
  const all = readStored();
  // A newer build's answer to newer terms outranks this build's: keep it, and this tap is as safe as its save.
  if (all[userId] && !isOwnBuilds(all[userId])) return token;
  writeStored({ ...all, [userId]: { version: CURRENT_TERMS_VERSION, mode, token, at } });
  return token;
}

/** This account's remembered answer to this build's terms; with `token`, only if it is still that tap's. */
export function forgetTermsAnswer(userId: string, token?: string): void {
  const all = readStored();
  const entry = all[userId];
  if (!isOwnBuilds(entry) || (token !== undefined && entry?.token !== token)) return;
  writeStored(without(all, userId));
}

/** "Decline and log out": this account's remembered answer, whatever build wrote it and whatever its date, so a clock put right later cannot revive it. */
export function forgetEveryTermsAnswer(userId: string): void {
  const all = readRaw();
  if (userId in all) writeStored(without(readStored(), userId));
}

/** The answer this account gave on this device to the current terms whose save may not have finished, or null. */
export function pendingTermsAnswer(userId: string): PendingTermsAnswer | null {
  const entry = readStored()[userId];
  return entry?.version === CURRENT_TERMS_VERSION ? entry : null;
}
