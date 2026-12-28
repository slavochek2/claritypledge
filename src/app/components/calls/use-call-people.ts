/**
 * @file use-call-people.ts
 * @description P1777: the people list of a call. Rows come from the call's own tiles; profile
 * address and photo come from the public profile read the chat already uses, once per opening,
 * for people not loaded yet. No retry.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CallTile } from '@/lib/calls/use-call';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';

export interface CallPerson {
  identity: string;
  name: string;
  isLocal: boolean;
  micMuted: boolean;
  slug: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  hasPledged: boolean;
  /** P1908: the breakout room, or the main room, where this person is when it is not yours. */
  where?: string;
}

export function filterPeople(people: CallPerson[], query: string): CallPerson[] {
  const q = query.trim().toLowerCase();
  if (!q) return people;
  return people.filter((p) => p.name.toLowerCase().includes(q));
}

function uniqueTiles(tiles: CallTile[]): CallTile[] {
  const byId = new Map<string, CallTile>();
  for (const t of tiles) {
    const seen = byId.get(t.identity);
    if (!seen || (t.isLocal && !seen.isLocal)) byId.set(t.identity, t);
  }
  return [...byId.values()];
}

export function useCallPeople(tiles: CallTile[], open: boolean, known?: Record<string, ChatAuthor>): CallPerson[] {
  const [loaded, setLoaded] = useState<Record<string, ChatAuthor>>({});
  const requested = useRef<Set<string>>(new Set());
  const unique = useMemo(() => uniqueTiles(tiles), [tiles]);
  const idsKey = unique.map((t) => t.identity).join('|');
  const wasOpen = useRef(false);
  const readThisOpening = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (!wasOpen.current) {
      wasOpen.current = true;
      readThisOpening.current = false;
    }
    if (readThisOpening.current) return;
    const missing = unique
      .map((t) => t.identity)
      .filter((id) => !known?.[id] && !requested.current.has(id));
    // Metered-services rule 3: no read from a hidden tab (it may keep only its media connection).
    if (missing.length === 0 || document.visibilityState === 'hidden') return;
    readThisOpening.current = true;
    missing.forEach((id) => requested.current.add(id));
    // The answer is kept even when the roster changed meanwhile (review: Codex 8): the people stay marked as requested,
    // so dropping it would leave them unlinked for the rest of this screen.
    getChatAuthors(missing)
      .then((rows) => {
        setLoaded((prev) => ({ ...prev, ...Object.fromEntries(rows.map((r) => [r.id, r])) }));
      })
      .catch((err: unknown) => {
        // Not marked as loaded: a later opening may read them again; this opening does not retry.
        missing.forEach((id) => requested.current.delete(id));
        console.warn('call people: profile read failed', err);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, idsKey, known]);

  return useMemo(() => {
    const people = unique.map<CallPerson>((t) => {
      const a = known?.[t.identity] ?? loaded[t.identity];
      return {
        identity: t.identity,
        name: t.name,
        isLocal: t.isLocal,
        micMuted: t.micMuted,
        slug: a?.slug ?? null,
        avatarUrl: a?.avatarUrl ?? null,
        avatarColor: a?.avatarColor ?? null,
        hasPledged: a?.hasPledged ?? false,
      };
    });
    return people.sort((a, b) => (a.isLocal === b.isLocal ? a.name.localeCompare(b.name) : a.isLocal ? -1 : 1));
  }, [unique, known, loaded]);
}
