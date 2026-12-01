/**
 * @file ListeningRoundBar.tsx
 * @description P1725: compact bar above the call stage for Listening Game controls that live
 * outside the round thread (watcher Pause/Resume game, caller-attributed Ring for mobile
 * drawers, host End round, pre-start partner picker, pending request banner, self-only opt-in).
 */
import { Bell, Pause, Play, Sparkles, Square, X } from 'lucide-react';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import type { CallTile } from '@/lib/calls/use-call';

interface Props {
  game: ListeningGameState;
  tiles: readonly CallTile[];
  userId: string;
  authorNames: Record<string, string>;
  onOpenRoundThread: (rootId: string) => void;
  onOpenOptIn: () => void;
}
const DARK_OUTLINE_BTN =
  'inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md border border-blue-400/70 bg-transparent px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';
const DARK_PRIMARY_BTN =
  'inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';
const DARK_GHOST_BTN =
  'inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50';

function ActiveRoundBar({
  game,
  round,
  userId,
  onOpenRoundThread,
}: {
  game: ListeningGameState;
  round: ListeningRound;
  userId: string;
  onOpenRoundThread: (rootId: string) => void;
}) {
  const isPair = isInRoundPair(round, userId);
  const canHostEnd = game.isHost && !isPair;
  return (
    <div
      data-testid="listening-round-bar"
      data-paused={round.paused ? 'true' : 'false'}
      className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-white/10 bg-neutral-800/95 px-2.5 py-1.5 text-xs text-white"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600/90 px-2 py-0.5 text-[11px] font-semibold text-white">
          <Bell className="h-3 w-3" aria-hidden="true" />
          <span className="hidden min-[380px]:inline">{LISTENING_GAME_UI.roundThreadTitle}</span>
          <span className="min-[380px]:hidden">Round</span>
        </span>
        {round.paused && (
          <span
            data-testid="listening-round-paused-badge"
            className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white"
          >
            {LISTENING_GAME_UI.gamePaused}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="listening-bar-ring"
          aria-label={LISTENING_GAME_UI.ringBellAction}
          disabled={game.busyAction === 'ring'}
          onClick={() => void game.ring()}
          className={DARK_OUTLINE_BTN}
        >
          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{LISTENING_GAME_UI.ring}</span>
        </button>

        {round.threadRootId && (
          <button
            type="button"
            data-testid="listening-open-thread"
            onClick={() => { if (round.threadRootId) onOpenRoundThread(round.threadRootId); }}
            className={DARK_OUTLINE_BTN}
          >
            {LISTENING_GAME_UI.openRoundThread}
          </button>
        )}

        <button
          type="button"
          data-testid="listening-pause-toggle"
          disabled={game.busyAction === 'pause'}
          onClick={() => void game.togglePause()}
          className={round.paused ? DARK_PRIMARY_BTN : DARK_OUTLINE_BTN}
        >
          {round.paused ? (
            <>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {LISTENING_GAME_UI.resumeGame}
            </>
          ) : (
            <>
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              {LISTENING_GAME_UI.pauseGame}
            </>
          )}
        </button>

        {canHostEnd && (
          <button
            type="button"
            data-testid="listening-host-end-round"
            disabled={game.busyAction === 'end'}
            onClick={() => void game.endRound(round.id)}
            className={DARK_OUTLINE_BTN}
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            {LISTENING_GAME_UI.endRound}
          </button>
        )}
      </div>
    </div>
  );
}

function PendingRoundBar({
  game,
  round,
  userId,
  nameOf,
  onOpenRoundThread,
}: {
  game: ListeningGameState;
  round: ListeningRound;
  userId: string;
  nameOf: (id: string) => string;
  onOpenRoundThread: (rootId: string) => void;
}) {
  const isStarter = round.starterId === userId;
  const isPartner = round.partnerId === userId;
  const partnerRole = round.speakerId === round.partnerId ? 'speaker' : 'listener';
  return (
    <div
      data-testid="listening-pending-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-neutral-800/95 px-3 py-1.5 text-xs text-white"
    >
      <span className="min-w-0 truncate">
        {isPartner
          ? LISTENING_GAME_UI.requestPrompt(nameOf(round.starterId), partnerRole)
          : isStarter
            ? LISTENING_GAME_UI.waitingForPartner(nameOf(round.partnerId))
            : LISTENING_GAME_UI.mainChatLine(nameOf(round.starterId), nameOf(round.partnerId))}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {round.threadRootId && (
          <button
            type="button"
            data-testid="listening-open-pending-thread"
            onClick={() => { if (round.threadRootId) onOpenRoundThread(round.threadRootId); }}
            className={isPartner ? DARK_PRIMARY_BTN : DARK_OUTLINE_BTN}
          >
            {LISTENING_GAME_UI.openRoundThread}
          </button>
        )}
        {(isStarter || game.isHost) && (
          <button
            type="button"
            data-testid="listening-cancel-pending"
            disabled={game.busyAction === 'cancel'}
            onClick={() => void game.cancelPending(round.id)}
            className={DARK_GHOST_BTN}
          >
            {LISTENING_GAME_UI.cancelRequest}
          </button>
        )}
      </div>
    </div>
  );
}

function DraftPartnerPickerBar({
  game,
  tiles,
  userId,
}: {
  game: ListeningGameState;
  tiles: readonly CallTile[];
  userId: string;
}) {
  if (!game.draftRole) return null;
  const eligiblePartners = tiles.filter((t) => t.identity !== userId && game.optedInIds.has(t.identity));
  return (
    <div
      data-testid="listening-draft-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-neutral-800/95 px-3 py-2 text-xs text-white"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-white">{LISTENING_GAME_UI.pickPartnerPrompt(game.draftRole)}</p>
        {eligiblePartners.length === 0 ? (
          <p className="text-white/70">{LISTENING_GAME_UI.noOptedInPartners}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {eligiblePartners.map((p) => (
              <button
                key={p.identity}
                type="button"
                data-testid={`listening-pick-partner-${p.identity}`}
                disabled={game.busyAction === 'start'}
                onClick={() => void game.pickPartner(p.identity)}
                className={DARK_OUTLINE_BTN}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        data-testid="listening-cancel-draft"
        aria-label="Cancel"
        onClick={game.cancelDraft}
        className={DARK_GHOST_BTN}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ListeningRoundBar({ game, tiles, userId, authorNames, onOpenRoundThread, onOpenOptIn }: Props) {
  if (!game.enabled) return null;
  const nameOf = (id: string) => authorNames[id] || tiles.find((t) => t.identity === id)?.name || 'Participant';

  if (game.activeRound) {
    return <ActiveRoundBar game={game} round={game.activeRound} userId={userId} onOpenRoundThread={onOpenRoundThread} />;
  }
  if (game.openRound?.status === 'pending') {
    return <PendingRoundBar game={game} round={game.openRound} userId={userId} nameOf={nameOf} onOpenRoundThread={onOpenRoundThread} />;
  }
  if (game.draftRole) {
    return <DraftPartnerPickerBar game={game} tiles={tiles} userId={userId} />;
  }
  if (game.rosterLoaded && !game.selfOptedIn) {
    return (
      <div
        data-testid="listening-optin-bar"
        className="flex items-center justify-end border-b border-white/10 bg-neutral-900/90 px-3 py-1 text-xs text-white/80"
      >
        <button
          type="button"
          data-testid="listening-optin-button"
          onClick={onOpenOptIn}
          className={DARK_OUTLINE_BTN}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.optInForCard}
        </button>
      </div>
    );
  }
  return null;
}
