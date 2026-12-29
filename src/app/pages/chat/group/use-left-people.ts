/**
 * @file use-left-people.ts
 * @description P1964: the people of the Members list's "Left" part, most recent first. A guest has no profile page to show,
 * whatever address the profile holds, so theirs is dropped.
 */
import { useCallback, useRef, useState } from 'react';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { getLeftPeople } from '@/app/data/meeting-people-service';

export interface LeftRow {
  person: ChatAuthor;
  isGuest: boolean;
}

export function useLeftPeople(conversationId: string): { left: LeftRow[]; readLeft: () => Promise<void> } {
  const [left, setLeft] = useState<LeftRow[]>([]);
  /** The newest read wins: one begun before a removal must not bring back the list without that person. */
  const newest = useRef(0);
  const readLeft = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const gone = await getLeftPeople(conversationId);
      const found = new Map((await getChatAuthors(gone.map((g) => g.id))).map((p) => [p.id, p]));
      if (mine !== newest.current) return;
      setLeft(gone.flatMap(({ id, isGuest }) => {
        const person = found.get(id);
        return person ? [{ person: isGuest ? { ...person, slug: null } : person, isGuest }] : [];
      }));
    } catch {
      /* The members are right without it, and no line says that nobody left. The service has logged it. */
    }
  }, [conversationId]);
  return { left, readLeft };
}
