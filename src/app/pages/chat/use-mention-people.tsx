/**
 * @file use-mention-people.tsx
 * @description P1521: the people of a chat as entries of the @ picker. Read the first time @ is typed (an opened chat where nobody types @ costs
 * nothing), again after a minute, and dropped when the chat changes.
 */
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getMentionPeople, type ChatKind, type MentionPerson } from '@/app/data/chat-service';
import { PersonMark } from './chat-kit';
import type { MentionEntry } from './mention-picker';
import { tokenName } from './mention-text';

const FRESH_MS = 60_000;
/** How long Enter waits for the first list; after that the words are sent as typed. */
const WAIT_MS = 5_000;

/** The chats where people can be tagged (the server has the same rule). */
export const takesMentions = (kind: ChatKind): boolean => kind === 'group' || kind === 'event' || kind === 'circle';

const entryOf = (p: MentionPerson): MentionEntry => ({
  id: p.id,
  label: p.name,
  detail: p.slug ? `@${p.slug}` : '',
  mark: <PersonMark person={p} size="sm" />,
  keywords: p.slug ? [p.slug] : undefined,
  person: { id: p.id, name: p.name },
});

/** `first` (the mirror) leads the list. `entries` is undefined where typing @ offers nothing. `loading`: the chat's people are being read for the first time. */
export function useMentionPeople(conversationId: string, kind: ChatKind, first?: MentionEntry[]): { entries: MentionEntry[] | undefined; load: () => void; loading: boolean } {
  const on = takesMentions(kind);
  const [people, setPeople] = useState<MentionPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const asked = useRef(0); // when the list was last asked for; 0: not yet for this chat
  const chat = useRef(conversationId);
  useEffect(() => {
    chat.current = conversationId;
    asked.current = 0;
    setPeople([]);
    setLoading(false);
  }, [conversationId]);

  const load = useCallback(() => {
    if (!on || (asked.current && Date.now() - asked.current < FRESH_MS)) return;
    if (!asked.current) setLoading(true);
    asked.current = Date.now();
    getMentionPeople(conversationId).then(
      (rows) => {
        if (chat.current !== conversationId) return;
        setPeople(rows.filter((p) => tokenName(p.name)));
        setLoading(false);
      },
      () => {
        if (chat.current !== conversationId) return;
        asked.current = 0; // the next @ asks again
        setLoading(false);
        toast.error(t`Could not load the people in this chat.`, { id: 'mention-people' });
      },
    );
  }, [on, conversationId]);

  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setLoading(false), WAIT_MS);
    return () => clearTimeout(t);
  }, [loading]);

  const entries = useMemo(() => (on ? [...(first ?? []), ...people.map(entryOf)] : first), [on, first, people]);
  return { entries, load, loading };
}
