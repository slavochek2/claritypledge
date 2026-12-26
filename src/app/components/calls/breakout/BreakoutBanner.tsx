/**
 * @file BreakoutBanner.tsx
 * @description P1908: the line across the top of the call while breakout rooms are open: where you are, when they end, and
 * the one or two things to press. Red for the last seconds in a room.
 */
import { ClarityLoader } from '@/components/ui/clarity-loader';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { LAST_SECONDS } from '@/lib/calls/breakout';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { useSecondsLeft } from './use-seconds-left';

const TONE = { grey: 'bg-neutral-700 text-white', blue: 'bg-blue-700 text-white', red: 'bg-red-700 text-white' } as const;
const ACTION = 'min-h-10 shrink-0 rounded-md px-3 text-sm font-semibold underline underline-offset-4 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

function Action({ testId, onClick, children }: { testId: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" data-testid={testId} onClick={onClick} className={ACTION}>{children}</button>;
}

/** The button changes with the request: ask, take it back, or the host is here. The host asks nobody. */
function Help({ b, me }: { b: Breakouts; me: string }) {
  const { copy, room } = b;
  if (!copy || !room || b.isHost) return null;
  if (copy.host && copy.people[copy.host]?.current === room.id && copy.people[copy.host]?.present) return <span data-testid="breakout-host-here" className="px-3 text-sm font-semibold">{COPY.hostHere}</span>;
  if (!room.helpBy) return <Action testId="breakout-ask-help" onClick={() => b.help(true)}>{COPY.askHelp}</Action>;
  if (room.helpBy !== me) return <span className="px-3 text-sm font-semibold">{COPY.askedHelp}</span>;
  return <Action testId="breakout-cancel-help" onClick={() => b.help(false)}>{COPY.cancelHelp}</Action>;
}

function bannerOf(b: Breakouts, left: number | null, me: string): { tone: keyof typeof TONE; text: ReactNode; actions: ReactNode } | null {
  const last = left !== null && left <= LAST_SECONDS;
  if (b.room) {
    const back = <Action testId="breakout-return" onClick={b.returnToMain}>{COPY.returnToMain}</Action>;
    if (last) return { tone: 'red', text: <><span className="font-semibold">{COPY.lastSeconds(b.room.name)}<span className="sr-only"> · </span><span className="ml-2 inline-flex h-7 min-w-7 items-center justify-center rounded-full border-2 border-white px-1 tabular-nums">{left}</span></span><span className="block text-xs">{COPY.lastLine}</span></>, actions: back };
    return { tone: 'blue', text: COPY.inRoom(b.room.name, left), actions: <><Help b={b} me={me} />{back}</> };
  }
  if (last) return { tone: 'grey', text: COPY.endingBanner(left), actions: null };
  const { invitedTo } = b;
  if (invitedTo) return { tone: 'blue', text: COPY.inviteBanner(invitedTo.name, left), actions: <Action testId="breakout-banner-join" onClick={() => b.join(invitedTo.id)}>{COPY.join}</Action> };
  return { tone: 'grey', text: COPY.hostBanner(left), actions: null };
}

export function BreakoutBanner({ b, me, topPad }: { b: Breakouts; me: string; topPad: string }) {
  const left = useSecondsLeft(b.copy, b.open);
  if (!b.open || b.joining) return null;
  const banner = bannerOf(b, left, me);
  if (!banner) return null;
  return (
    <div data-testid="breakout-banner" data-tone={banner.tone} className={cn('relative z-30 flex shrink-0 flex-wrap items-center justify-center gap-x-2 px-3 pb-1.5 text-sm', topPad, TONE[banner.tone])}>
      <p className="min-w-0 break-words py-1 text-center">{banner.text}</p>
      {banner.actions && <div className="flex flex-wrap items-center justify-center">{banner.actions}</div>}
    </div>
  );
}

/** The banner above the call itself, which then starts under it. `children` gets the top padding that is left for the call. */
export function BreakoutFrame({ b, me, topPad, children }: { b: Breakouts | undefined; me: string; topPad: string; children: (topPad: string) => ReactNode }) {
  const shown = b !== undefined && b.open && !b.joining;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {shown && <BreakoutBanner b={b} me={me} topPad={topPad} />}
      {children(shown ? 'pt-2' : topPad)}
    </div>
  );
}

/** Between two rooms: the whole call is covered, as nothing in it belongs to the next room yet. */
export function BreakoutJoining({ b }: { b: Breakouts }) {
  if (!b.joining) return null;
  return (
    <div role="status" data-testid="breakout-joining" className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
      <p className="break-words text-lg font-medium">{b.joining.name ? COPY.joining(b.joining.name) : COPY.returning}</p>
      <span aria-hidden="true"><ClarityLoader size="sm" /></span>
    </div>
  );
}
