/**
 * @file offline-read-wait.ts
 * @description P1848: how long a read through the offline cache waits, and what it asks meanwhile. Silence is not an
 * outage: with nothing stored to show, a small probe is asked whether the server is reachable before the app says
 * "offline", and a read on a reachable server goes on while data answers keep arriving.
 */
import { lastDataAnswerAt, networkMark } from './network-outcome';
import type { OfflineResourceType, ReadOptions } from './offline-read-cache';
import { confirmOnline } from './supabase-probe';

export type Outcome<T> = { ok: true; data: T | null } | { ok: false; error: unknown };

/**
 * P1337: a cached copy shown only because the network was SLOW (no request failed) is not
 * "offline" (founder, 2026-10-05: "it says saved copy from 40 minutes ago but the internet
 * works"). The read keeps waiting in the background, and its own late, complete answer goes to
 * the page that asked (`ReadOptions.onLate`) — no re-read, so a network that stays slow cannot
 * turn it into a loop, and the answer keeps that read's place in the page's own ordering. Only an
 * answer that never comes within SLOW_GIVE_UP_MS counts as unreachable.
 */
export const SLOW_GIVE_UP_MS = 15_000;

/** What a late answer needs to know about the read it belongs to. */
export interface ReadContext<T> {
  type: OfflineResourceType;
  id: string;
  gen: number;
  patchMark: number;
  ownerP: Promise<string | null>;
  /** The key this read's result may be WRITTEN under (null: show it, never store it). */
  writeKeyP: Promise<string | null>;
  options: ReadOptions<T>;
}

/** How long a read with nothing stored stays silent before the app asks whether the server is reachable. */
export const PROBE_AFTER_MS = 1_500;
/** The least time that question gets, when it is asked late. */
const MIN_PROBE_MS = 1_500;
/** The longest a read with nothing stored may load on a reachable server, answers trickling in or not. */
export const UNCACHED_MAX_WAIT_MS = 60_000;

export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** "Is the server reachable?", asked at most once per read: after a silence with nothing stored, or when called. */
export function onlineQuestion(
  mark: number,
  startedAt: number,
  deadlineMs: number,
  /** The answer is needed by then (ms from the read's start). */
  byMs: number,
  answered: Promise<unknown>,
  stored: Promise<unknown>,
): () => Promise<boolean> {
  let asked: Promise<boolean> | undefined;
  const ask = () => {
    asked ??= confirmOnline(mark, Math.max(byMs - (Date.now() - startedAt), MIN_PROBE_MS));
    return asked;
  };
  let settled = false;
  const timer = setTimeout(() => {
    void stored.then((copy) => {
      if (!copy && !settled) void ask();
    });
  }, Math.min(PROBE_AFTER_MS, deadlineMs / 2));
  void answered.then(() => {
    settled = true;
    clearTimeout(timer);
  });
  return ask;
}

/**
 * No answer in time and nothing stored. On a reachable server the read is only slow: wait on while data answers keep
 * arriving. Bounded, so a server that answers the probe but never this read still ends in a page that says so.
 * Resolves to the answer, or to whether the server was still reachable when the wait ended.
 */
export async function waitWhileOnline<T>(
  fetchP: Promise<Outcome<T>>,
  isOnline: () => Promise<boolean>,
  startedAt: number,
  giveUpMs = SLOW_GIVE_UP_MS,
): Promise<Outcome<T> | { online: boolean }> {
  if (!(await isOnline())) return { online: false };
  for (;;) {
    const left = Math.min(
      giveUpMs - (Date.now() - Math.max(startedAt, lastDataAnswerAt())),
      UNCACHED_MAX_WAIT_MS - (Date.now() - startedAt),
    );
    if (left <= 0) return { online: await confirmOnline(networkMark(), MIN_PROBE_MS) };
    const outcome = await within<Outcome<T> | 'deadline'>(fetchP, left, 'deadline');
    if (outcome !== 'deadline') return outcome;
  }
}
