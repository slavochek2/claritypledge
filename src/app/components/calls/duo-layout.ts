/**
 * @file duo-layout.ts
 * @description P1857 round 2, D35: a desktop call of two, outside a round, shows the other person large and you small in
 * the bottom-right corner, as a phone does; More switches to side by side and back. The choice is remembered on this
 * device (localStorage), and every reader on the page sees a change at once.
 */
import { useSyncExternalStore } from 'react';

export type DuoLayout = 'spotlight' | 'side-by-side';

const KEY = 'call-duo-layout';
const listeners = new Set<() => void>();
/** Storage refused (a locked-down browser): the choice still holds for this page. */
let unsaved: DuoLayout | null = null;

function read(): DuoLayout {
  if (unsaved) return unsaved;
  try {
    return localStorage.getItem(KEY) === 'side-by-side' ? 'side-by-side' : 'spotlight';
  } catch {
    return 'spotlight';
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab of this browser switched it.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) onChange(); };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function setDuoLayout(layout: DuoLayout) {
  try {
    localStorage.setItem(KEY, layout);
    unsaved = null;
  } catch {
    unsaved = layout;
  }
  listeners.forEach((l) => l());
}

export function useDuoLayout(): DuoLayout {
  return useSyncExternalStore(subscribe, read, () => 'spotlight');
}

/** The stage shows the two-person layout: two people, nobody of a round's pair here, and no screen shared (CallStage). */
export function duoOnStage(call: { tiles: readonly { identity: string }[]; share?: unknown }, pinnedIds: readonly string[]): boolean {
  return call.tiles.length === 2 && !call.share && !call.tiles.some((t) => pinnedIds.includes(t.identity));
}

/** The room stage (and so `Duo`) is drawn for a group call, and for a one-on-one call with the game on; a one-on-one call
 *  without it keeps today's layout (P1776 D4). The D35 switch shows only where it has a `Duo` to change (review round 1,
 *  Opus). */
export function roomStageShows(mode: string, gameOn: boolean): boolean {
  return mode === 'group' || (mode === 'direct' && gameOn);
}
