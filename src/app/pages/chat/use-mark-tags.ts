/**
 * @file use-mark-tags.ts
 * @description P1521: marks a set of unseen tags as seen while they are on screen. The first try is at once. When the tags come back (the call
 * failed, or the server keeps them) it tries again later, with growing and uneven gaps, MARK_TRIES times in all; leaving the place starts afresh.
 */
import { useEffect, useRef } from 'react';

export const MARK_TRIES = 3;
/** Before try 2 and 3: 4 s and 16 s, each varied by a quarter either way. */
const waitBefore = (tries: number): number => (tries === 0 ? 0 : 1000 * 4 ** tries * (0.75 + Math.random() * 0.5));

/** `key` names the set ('' for none); `inView` false resets the count. */
export function useMarkTags(inView: boolean, key: string, mark: () => void): void {
  const tried = useRef({ key: '', n: 0 });
  const latest = useRef(mark);
  latest.current = mark;
  useEffect(() => {
    if (!inView) tried.current = { key: '', n: 0 };
    if (!inView || !key) return;
    if (tried.current.key !== key) tried.current = { key, n: 0 };
    const { n } = tried.current;
    if (n >= MARK_TRIES) return;
    const go = () => {
      tried.current = { key, n: n + 1 };
      latest.current();
    };
    if (n === 0) return go();
    const t = setTimeout(go, waitBefore(n));
    return () => clearTimeout(t);
  }, [inView, key]);
}
