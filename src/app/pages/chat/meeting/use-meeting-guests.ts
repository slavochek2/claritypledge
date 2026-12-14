/**
 * @file use-meeting-guests.ts
 * @description P1809: which people in a meeting are still held accounts, read when the people list changes (the panel is open
 * while this runs). Never in a hidden tab (metered rule 3); a failed read is no labels and no noise.
 */
import { useEffect, useState } from 'react';
import { getGuestIds } from '@/app/data/meeting-service';

const NONE: ReadonlySet<string> = new Set();

export function useMeetingGuests(conversationId: string | null, peopleKey: string): ReadonlySet<string> {
  const [guests, setGuests] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    if (!conversationId || document.visibilityState === 'hidden') return;
    let live = true;
    getGuestIds(conversationId)
      .then((ids) => live && setGuests(ids.length ? new Set(ids) : NONE))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [conversationId, peopleKey]);
  return guests;
}
