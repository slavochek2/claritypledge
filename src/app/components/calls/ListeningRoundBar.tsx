/**
 * @file ListeningRoundBar.tsx
 * @description P1725: compact bar above the call stage for Listening Game controls that live
 * outside the round thread (watcher Pause/Resume game, host End round, pre-start partner picker,
 * pending request banner, and self-only "Opt in for card").
 */
import { Bell, Pause, Play, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

interface Props {
  game: ListeningGameState;
  tiles: readonly CallTile[];
  userId: string | null;
  authorNames: Record<string, string>;
  onOpenRoundThread: (rootId: string) => void;
  onOpenOptIn: () => void;
}

function ActiveRoundBar({
  round,
  game,
  userId,
  onOpenRoundThread,
}: {
  round: ListeningRound;
  game: ListeningGameState;
  userId: string | null;
  onOpenRoundThread: (rootId: string) => void;
}) {
  const canHostEnd = game.isHost && !isInRoundPair(round, userId);
  return (
    <div
      data-testid="listening-round-bar"
      data-paused={round.paused ? 'true' : 'false'}
      className="flex flex-nowrap items-center justify-between gap-1.5 border-b border-white/10 bg-neutral-800/95 px-2 py-1 text-xs text-white sm:px-3"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600/90 px-2 py-0.5 font-semibold text-white">
          <Bell className="h-3 w-3" aria-hidden="true" />
          <span className="hidden min-[380px]:inline">{LISTENING_GAME_UI.roundThreadTitle}</span>
          <span className="min-[380px]:hidden">Round</span>
        </span>
        {round.paused && (
          <span data-testid="listening-round-paused-badge" className="rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white">
            {LISTENING_GAME_UI.gamePaused}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {round.threadRootId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="listening-open-thread"
            className="min-h-10 border-blue-400/70 bg-transparent px-2 text-xs text-white hover:bg-white/15 hover:text-white sm:px-2.5"
            onClick={() => { if (round.threadRootId) onOpenRoundThread(round.threadRootId); }}
          >
            {LISTENING_GAME_UI.openRoundThread}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="listening-pause-toggle"
          disabled={game.busyAction === 'pause'}
          className="min-h-10 border-blue-400/70 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white"
          onClick={() => void game.togglePause()}
        >
          {round.paused ? (
            <><Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{LISTENING_GAME_UI.resumeGame}</>
          ) : (
            <><Pause className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{LISTENING_GAME_UI.pauseGame}</>
          )}
        </Button>
        {canHostEnd && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="listening-host-end-round"
            disabled={game.busyAction === 'end'}
            className="min-h-10 border-blue-400/70 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white"
            onClick={() => void game.endRound(round.id)}
          >
            {LISTENING_GAME_UI.endRound}
          </Button>
        )}
      </div>
    </div>
  );
}

function PendingRoundBar({
  round,
  game,
  userId,
  nameOf,
  onOpenRoundThread,
}: {
  round: ListeningRound;
  game: ListeningGameState;
  userId: string | null;
  nameOf: (id: string) => string;
  onOpenRoundThread: (rootId: string) => void;
}) {
  const isStarter = round.starterId === userId;
  const isPartner = round.partnerId === userId;
  const partnerRole = round.speakerId === round.partnerId ? 'speaker' : 'listener';
  const prompt = isPartner
    ? LISTENING_GAME_UI.requestPrompt(nameOf(round.starterId), partnerRole)
    : isStarter
      ? LISTENING_GAME_UI.waitingForPartner(nameOf(round.partnerId))
      : LISTENING_GAME_UI.mainChatLine(nameOf(round.starterId), nameOf(round.partnerId));
  return (
    <div data-testid="listening-pending-bar" className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-neutral-800/95 px-3 py-1.5 text-xs text-white">
      <p className="min-w-0 flex-1 text-white/90">{prompt}</p>
      <div className="flex items-center gap-1.5">
        {round.threadRootId && (
          <Button
            type="button"
            size="sm"
            variant={isPartner ? 'default' : 'outline'}
            data-testid="listening-open-pending-thread"
            className={isPartner ? 'min-h-10 text-xs' : 'min-h-10 border-blue-400/70 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white'}
            onClick={() => { if (round.threadRootId) onOpenRoundThread(round.threadRootId); }}
          >
            {LISTENING_GAME_UI.openRoundThread}
          </Button>
        )}
        {(isStarter || game.isHost) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="listening-cancel-pending"
            disabled={game.busyAction === 'cancel'}
            className="min-h-10 border-blue-400/70 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white"
            onClick={() => void game.cancelPending(round.id)}
          >
            {LISTENING_GAME_UI.cancelRequest}
          </Button>
        )}
      </div>
    </div>
  );
}

function DraftPartnerBar({
  game,
  tiles,
  userId,
}: {
  game: ListeningGameState;
  tiles: readonly CallTile[];
  userId: string | null;
}) {
  if (!game.draftRole) return null;
  const eligiblePartners = tiles.filter((t) => t.identity !== userId && game.optedInIds.has(t.identity));
  return (
    <div data-testid="listening-draft-bar" className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-neutral-800/95 px-3 py-2 text-xs text-white">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium text-white/90">{LISTENING_GAME_UI.pickPartnerPrompt(game.draftRole)}</span>
        {eligiblePartners.length === 0 ? (
          <span className="text-white/65" data-testid="listening-no-partners">{LISTENING_GAME_UI.noOptedInPartners}</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="listening-partner-choices">
            {eligiblePartners.map((p) => (
              <Button
                key={p.identity}
                type="button"
                size="sm"
                variant="outline"
                data-testid={`listening-pick-partner-${p.identity}`}
                disabled={game.busyAction === 'start'}
                className="min-h-10 border-blue-400/80 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white"
                onClick={() => void game.pickPartner(p.identity)}
              >
                {p.name}
              </Button>
            ))}
          </div>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        data-testid="listening-cancel-draft"
        aria-label="Cancel"
        className="min-h-10 text-white/80 hover:bg-white/10 hover:text-white"
        onClick={game.cancelDraft}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function ListeningRoundBar({ game, tiles, userId, authorNames, onOpenRoundThread, onOpenOptIn }: Props) {
  if (!game.enabled) return null;
  const nameOf = (id: string) => tiles.find((t) => t.identity === id)?.name || authorNames[id] || 'Participant';

  if (game.activeRound) {
    return <ActiveRoundBar round={game.activeRound} game={game} userId={userId} onOpenRoundThread={onOpenRoundThread} />;
  }
  if (game.openRound?.status === 'pending') {
    return <PendingRoundBar round={game.openRound} game={game} userId={userId} nameOf={nameOf} onOpenRoundThread={onOpenRoundThread} />;
  }
  if (game.draftRole) {
    return <DraftPartnerBar game={game} tiles={tiles} userId={userId} />;
  }
  if (game.rosterLoaded && !game.selfOptedIn) {
    return (
      <div data-testid="listening-optin-bar" className="flex items-center justify-end border-b border-white/10 bg-neutral-900/90 px-3 py-1 text-xs text-white/80">
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="listening-optin-button"
          className="min-h-10 border-blue-400/70 bg-transparent text-xs text-white hover:bg-white/15 hover:text-white"
          onClick={onOpenOptIn}
        >
          <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.optInForCard}
        </Button>
      </div>
    );
  }
  return null;
}
