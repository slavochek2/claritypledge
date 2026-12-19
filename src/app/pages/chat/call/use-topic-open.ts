/**
 * @file use-topic-open.ts
 * @description P1857 D83: on a phone a point or story is one line that opens to its whole text. Whether it is opened is kept
 * per point or story for the whole call, so it is still open when the step changes: from the choice to the request, the
 * round and its end, and from the notice of a request to the round.
 */
import { useCallback, useSyncExternalStore } from 'react';

const opened = new Set<string>();
const listeners = new Set<() => void>();
let callKey: string | null = null;

const tell = () => { for (const l of [...listeners]) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const topicKey = (kind: 'point' | 'story', id: string) => `${kind}:${id}`;

/** Another call starts with everything closed; says whether it is another one. A key that only gained its start time is the
 *  same call (use-round-panel.ts). */
export function keepTopicsOpenFor(key: string): boolean {
  if (callKey === key) return false;
  const same = callKey !== null && callKey.endsWith(':') && key.startsWith(callKey);
  callKey = key;
  if (same) return false;
  if (opened.size > 0) {
    opened.clear();
    tell();
  }
  return true;
}

/** Whether this point or story is opened, and the press that opens or closes it. */
export function useTopicOpen(kind: 'point' | 'story', id: string): [boolean, () => void] {
  const key = topicKey(kind, id);
  const open = useSyncExternalStore(subscribe, () => opened.has(key));
  const toggle = useCallback(() => {
    if (!opened.delete(key)) opened.add(key);
    tell();
  }, [key]);
  return [open, toggle];
}

/** Where a point or story opens from its line (a call's phone layout, below 1024 px, or a short window) its card cuts nothing, so one press shows every
 *  word. Elsewhere the card stands open by itself and keeps its own "show more". */
export const EVERY_WORD = 'max-lg:[&_[class*=line-clamp-]]:line-clamp-none [@media(max-height:700px)]:[&_[class*=line-clamp-]]:line-clamp-none';
