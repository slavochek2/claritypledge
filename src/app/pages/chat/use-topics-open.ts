/**
 * @file use-topics-open.ts
 * @description P1733: whether "Topics the Mirror found" is open: closed by default, and per set, so a new press's list
 * starts closed. Held once per Clarify thread (P1725 review: every place in the thread draws its own view, so a state
 * held per view let an earlier place keep a refusal's suggestions on screen while the list was open at the end).
 */
import { useState } from 'react';

export function useTopicsOpen(setId: string | undefined): [boolean, () => void] {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const id = setId ?? null;
  return [id !== null && openFor === id, () => setOpenFor((o) => (o === id ? null : id))];
}

/** The thread's one open state, from its topics control (none while the topics have not been read). */
export function useThreadTopicsOpen(topics: { set?: { id: string } | null } | null | undefined): [boolean, () => void] {
  return useTopicsOpen(topics?.set?.id);
}
