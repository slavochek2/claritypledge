/**
 * @file ThinRow.tsx
 * @description P1857 round 9, D116 (founder: the pair "don't see the third person who joins until the round ends"): on a phone
 * too low for the strip, everyone outside the round as a thin row of small round pictures, so nobody in the call is hidden.
 * It scrolls sideways when it is full. Its height is counted in `--pair-room` (room/room-style.ts).
 */
import { useLanguage } from '@/i18n/use-language';
import { PersonAvatar } from '@/components/ui/person-avatar';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { cn } from '@/lib/utils';
import { TrackVideo } from './CallVideo';

function SmallPicture({ tile, author }: { tile: CallTile; author?: ChatAuthor }) {
  return (
    <span
      role="img"
      aria-label={tile.name}
      title={tile.name}
      data-testid="call-thin-person"
      data-local={tile.isLocal || undefined}
      className={cn('flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-neutral-800', tile.isSpeaking && 'ring-2 ring-blue-500')}
    >
      {tile.video
        ? <TrackVideo track={tile.video} mirror={tile.isLocal} className="h-full w-full object-cover" />
        : <PersonAvatar person={{ name: tile.name, avatarUrl: author?.avatarUrl ?? null, avatarColor: author?.avatarColor ?? undefined, hasPledged: false }} size="sm" className="!h-8 !w-8 !text-[11px]" />}
    </span>
  );
}

export function ThinRow({ tiles, authors }: { tiles: CallTile[]; authors?: Record<string, ChatAuthor> }) {
  useLanguage();
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls sideways: the arrow keys need a stop
    <div data-testid="call-thin-row" role="group" aria-label={LISTENING_GAME_UI.othersHere} tabIndex={0} className="flex shrink-0 gap-1.5 overflow-x-auto px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white lg:hidden [@media(min-height:720px)]:hidden">
      {tiles.map((t) => <SmallPicture key={t.identity} tile={t} author={authors?.[t.identity]} />)}
    </div>
  );
}
