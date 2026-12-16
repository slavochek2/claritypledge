/**
 * @file WatcherBell.tsx
 * @description P1857: the bell for someone watching a round on a phone. The round opens as a sheet over the pictures, and
 * the stage's own bell is under it; on a desktop that one stays in sight beside the round.
 */
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function WatcherBell({ round, viewerId, liveGame }: { round: ListeningRound; viewerId: string; liveGame: ListeningGameState | null }) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  if (isDesktop || liveGame?.activeRound?.id !== round.id || isInRoundPair(round, viewerId)) return null;
  return (
    <div className="shrink-0 border-t px-3 py-2 text-center">
      <Button type="button" variant="outline" data-testid="round-ring" className="min-h-11" disabled={liveGame.busyAction === 'ring'} onClick={() => void liveGame.ring()}>
        <Bell className="h-4 w-4" aria-hidden="true" />
        {LISTENING_GAME_UI.ringBellAction}
      </Button>
    </div>
  );
}
