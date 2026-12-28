/**
 * @file RoomsPill.tsx
 * @description P1908: the breakout rooms' part of the call's top bar: the room you are in (in the main call, "Breakout
 * rooms") and the time left. Pressing it opens the list of rooms, for anyone. Red for the last seconds in a room.
 */
import { UsersRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { LAST_SECONDS } from '@/lib/calls/breakout';
import type { RoomSheets } from '../room/use-room-sheets';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { useSecondsLeft } from './use-seconds-left';

/** On a narrow phone the room's name goes first, then the words "Breakout rooms"; the icon and the time stay. */
const WORDS = {
  room: 'hidden [@container(min-width:9.5rem)]:inline',
  main: 'hidden [@container(min-width:15rem)]:inline',
  wide: '',
} as const;

export function RoomsPill({ b, sheets, reconnecting, isDesktop, className }: {
  b: Breakouts;
  sheets: RoomSheets;
  /** The call's own word while its connection is lost; it stands where the room's name does. */
  reconnecting: string | null;
  isDesktop: boolean;
  /** The top bar's own look for its buttons. */
  className: string;
}) {
  const left = useSecondsLeft(b.copy, b.open);
  const room = b.room?.name ?? null;
  const last = room !== null && left !== null && left <= LAST_SECONDS;
  const open = sheets.open === 'breakouts';
  const label = open ? COPY.closeList : COPY.openList(room, left);
  const words = isDesktop ? WORDS.wide : reconnecting || room ? WORDS.room : WORDS.main;
  return (
    <button
      type="button"
      data-testid="call-rooms"
      data-tone={last ? 'red' : 'plain'}
      aria-label={reconnecting ? `${label}. ${reconnecting}` : label}
      aria-expanded={open}
      title={label}
      onClick={() => (open ? sheets.close() : sheets.show('breakouts'))}
      className={cn(className, 'px-3 text-white', last ? 'bg-red-700 hover:bg-red-800' : 'bg-black/45 hover:bg-black/60', isDesktop ? 'max-w-[16rem]' : 'min-w-0 flex-1 justify-center')}
    >
      <UsersRound size={14} className="shrink-0" aria-hidden="true" />
      <span data-testid="call-rooms-name" className={cn('min-w-0 truncate', words)}>{reconnecting ?? room ?? COPY.title}</span>
      {left !== null && <span data-testid="call-rooms-left" className="shrink-0 whitespace-nowrap tabular-nums"><span className={words}>· </span>{COPY.timeLeft(left)}</span>}
    </button>
  );
}
