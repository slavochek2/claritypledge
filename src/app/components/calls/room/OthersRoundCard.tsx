/**
 * @file OthersRoundCard.tsx
 * @description P1857 D39: two other people are in a listening round. On a phone it is the step card above the controls; on a
 * desktop it stands with the call's notices at the top right of the stage (RoomNotices.tsx).
 */
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getFirstName } from '@/app/components/partners/utils';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { RoomGame } from '../use-call-listening-wiring';
import { ASK_YIELDS_LIGHT, PHONE_CARD } from './room-style';

export type WatcherBell = { busy: boolean; onRing: () => void } | null;

export function OthersRoundCard({ round, game, isDesktop, quiet, bell }: {
  round: ListeningRound;
  game: Pick<RoomGame, 'authorNames' | 'activeThreadId' | 'openThreadInCall'>;
  isDesktop: boolean;
  quiet: boolean;
  /** A desktop watcher's bell (D3, D39). */
  bell: WatcherBell;
}) {
  const nameOf = (id: string) => getFirstName(game.authorNames[id] ?? LISTENING_GAME_UI.someone);
  const second = round.status === 'pending' ? round.partnerId : round.listenerId;
  // Nothing to offer while you are already watching it.
  const rootId = round.threadRootId;
  const onWatch = rootId && game.activeThreadId !== rootId ? () => game.openThreadInCall(rootId) : undefined;
  return (
    <section data-testid="next-step" data-step="others" data-floating={isDesktop ? '' : undefined} data-primary-action="next-step" aria-label={LISTENING_GAME_UI.nextStep} className={cn(isDesktop ? 'w-full shrink-0 rounded-2xl bg-white text-foreground shadow-xl' : PHONE_CARD, 'space-y-2 px-4 py-3')}>
      <div className="space-y-0.5">
        <p className="text-base font-semibold leading-snug">{LISTENING_GAME_UI.othersRound(nameOf(round.speakerId), nameOf(second))}</p>
        {/* One line on a desktop, so in a low window the card ends above the role card under it. */}
        <p className={cn('leading-snug text-muted-foreground', isDesktop ? 'text-xs' : 'text-sm')}>{LISTENING_GAME_UI.othersRoundBody}</p>
      </div>
      {/* Side by side, so on a desktop the card ends above the role card of the picture under it (D51). */}
      <div className="flex gap-2 empty:hidden">
        {onWatch && (
          <Button type="button" variant={quiet ? 'outline' : 'default'} data-testid="call-watch-round" onClick={onWatch} className={cn('h-11 min-w-0 flex-1 px-2 text-base', !quiet && ASK_YIELDS_LIGHT)}>{LISTENING_GAME_UI.watchRound}</Button>
        )}
        {/* D39: a desktop watcher's bell (D3) is here, since their pictures no longer change for the round; also while you
            watch it in the panel, whose own bell (WatcherBell) is phone-only. */}
        {isDesktop && bell && (
          <Button type="button" variant="outline" data-testid="tile-ring" disabled={bell.busy} onClick={bell.onRing} className="h-11 min-w-0 flex-1 px-2 text-base">
            <Bell className="h-4 w-4" aria-hidden="true" />{LISTENING_GAME_UI.ringBellAction}
          </Button>
        )}
      </div>
    </section>
  );
}
