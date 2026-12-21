/**
 * @file RoundLine.tsx
 * @description P1857 round 7, D99: someone not in the round, with its panel closed, gets one line right under the top bar:
 * "{A} and {B} are in a listening round", "See the round" and "Remind roles". It takes its own height (`--round-line`, set
 * by RoomColumn), so the pictures move down instead of being covered (it replaced D39's floating card). On a phone the
 * reminder is the bell alone when the words do not fit.
 */
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { RoomGame } from '../use-call-listening-wiring';
import { RemindRolesButton } from './RemindRolesButton';
import { firstNameOf } from './remind-roles';
import { ROUND_LINE_TOP } from './room-style';

export function RoundLine({ round, game, userId }: { round: ListeningRound; game: RoomGame; userId: string }) {
  const nameOf = firstNameOf(game.authorNames);
  const rootId = round.threadRootId;
  return (
    <div data-testid="call-round-line" className={cn('pointer-events-none absolute inset-x-0 z-20 flex justify-center px-2', ROUND_LINE_TOP)}>
      <div className="pointer-events-auto flex h-12 min-w-0 max-w-full items-center gap-2 rounded-full bg-white py-1 pl-4 pr-1 text-foreground shadow-xl ring-1 ring-black/10">
        {/* Two lines fit the line's height: on a phone one line cut the sentence to "Ada and Ben …" (round 7's walk). */}
        <p data-testid="call-round-line-text" className="line-clamp-2 min-w-0 flex-1 text-sm font-medium leading-tight">{LISTENING_GAME_UI.othersRound(nameOf(round.speakerId), nameOf(round.listenerId))}</p>
        {rootId && (
          <Button type="button" variant="outline" size="sm" data-testid="call-see-round" onClick={() => game.openThreadInCall(rootId)} className="h-10 min-h-10 shrink-0 px-3 text-sm">
            {LISTENING_GAME_UI.seeRound}
          </Button>
        )}
        <RemindRolesButton game={game.listening} round={round} viewerId={userId} authorNames={game.authorNames} iconBelowLg />
      </div>
    </div>
  );
}
