/**
 * @file WhoListensSheet.tsx
 * @description P1857 (D5, D6): in a group, the one question before a request: who should listen. Everyone in the call can
 * be asked; a person who has not opted in sees the principle when they accept.
 */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { othersInCall } from '@/app/hooks/listening-partners';
import { CallSheet } from './CallSheet';

export function WhoListensSheet({ tiles, userId, authors, authorNames, optedInIds, isDesktop, onClose, onSend }: {
  tiles: readonly CallTile[];
  userId: string;
  authors: Record<string, ChatAuthor>;
  authorNames: Record<string, string>;
  optedInIds: ReadonlySet<string>;
  isDesktop: boolean;
  onClose: () => void;
  onSend: (partnerId: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const people = useMemo(() => {
    const byId = new Map(tiles.map((t) => [t.identity, t]));
    return othersInCall(userId, tiles.map((t) => t.identity))
      .map((id) => ({ id, name: authorNames[id] || byId.get(id)?.name || '' }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [tiles, userId, authorNames]);
  // The person picked may leave while the sheet is open.
  const pick = people.some((p) => p.id === picked) ? picked : null;
  return (
    <CallSheet
      title={LISTENING_GAME_UI.whoShouldListen}
      testId="call-who-listens"
      isDesktop={isDesktop}
      onClose={onClose}
      footer={pick
        ? <Button type="button" data-testid="call-send-request" className="h-11 w-full text-base" onClick={() => onSend(pick)}>{LISTENING_GAME_UI.sendRequest}</Button>
        : undefined}
    >
      <ul className="divide-y">
        {people.map((p) => (
          <li key={p.id}>
            <button type="button" data-testid={`call-who-${p.id}`} aria-pressed={p.id === pick} onClick={() => setPicked(p.id)} className={cn('flex min-h-[56px] w-full items-center gap-3 px-4 py-2 text-left focus-visible:bg-muted focus-visible:outline-none', p.id === pick ? 'bg-blue-50' : 'hover:bg-muted')}>
              <PersonAvatar person={{ name: p.name, avatarUrl: authors[p.id]?.avatarUrl ?? null, avatarColor: authors[p.id]?.avatarColor ?? undefined, hasPledged: authors[p.id]?.hasPledged ?? false }} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                <span className="block text-xs text-muted-foreground">{optedInIds.has(p.id) ? LISTENING_GAME_UI.optedInMark : LISTENING_GAME_UI.seesPrincipleOnAccept}</span>
              </span>
              <span aria-hidden="true" className={cn('h-5 w-5 shrink-0 rounded-full', p.id === pick ? 'border-[6px] border-blue-600' : 'border-2 border-gray-300')} />
            </button>
          </li>
        ))}
      </ul>
    </CallSheet>
  );
}
