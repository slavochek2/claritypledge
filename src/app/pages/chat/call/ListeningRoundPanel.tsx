/**
 * @file ListeningRoundPanel.tsx
 * @description P1767: the round panel's frame: the header, the body, End round in its one place, and the end question
 * over the body (ListeningEndRound.tsx). P1857 round 4, D53 (founder: "the shared understanding at the top, controls at
 * the bottom"): the body fills from the top, and End round stands alone at the bottom edge, on a phone and a desktop, in
 * every state, 10/10 included.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { cn } from '@/lib/utils';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { EndRoundButton, EndRoundQuestion } from './ListeningEndRound';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { useEndQuestionFocus } from './use-end-question-focus';
import { useEndRoundAsk } from './use-end-round-ask';
import { WatcherBell } from './WatcherBell';

/** Both people, at any time once the request is accepted (P1857, D8), and a host. Before it: Cancel and Not now. */
function canViewerEndRound(round: ListeningRound, viewerId: string, isHost: boolean): boolean {
  if (round.status !== 'active') return false;
  return isHost || isInRoundPair(round, viewerId);
}

/** End round asks first, takes its question back when pressed again, and at 10/10 ends at once. */
function endPress(asking: boolean, celebrating: boolean, endAsk: ReturnType<typeof useEndRoundAsk>, endNow: () => void) {
  if (asking) return endAsk.dismiss;
  return celebrating ? endNow : endAsk.ask;
}

/** D27: in the call's side panel × closes the panel; elsewhere it goes back to the chat. */
function closeLabelFor(onChat: (() => void) | undefined): string {
  return onChat ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.backToChat;
}

/** The panel's frame: the header, the body with the end question over it, and End round at the bottom edge. */
export function ListeningRoundPanel({ round, viewerId, liveGame, handlers, close, onChat, onFold, body }: {
  round: ListeningRound;
  viewerId: string;
  liveGame: ListeningGameState | null;
  handlers: { busy: string | null; onEndOrCancel: () => void };
  close?: () => void;
  /** P1857 D27: the call's side panel: "Chat" shows the chat, and × (`close`) closes the panel. */
  onChat?: () => void;
  onFold?: () => void;
  body: (onCelebrating: (shown: boolean) => void) => ReactNode;
}) {
  const endAsk = useEndRoundAsk(liveGame?.endAskedFor === round.id, liveGame?.dismissEndAsk);
  const panel = useRef<HTMLDivElement>(null);
  const [celebrating, setCelebrating] = useState(false);
  const canEnd = canViewerEndRound(round, viewerId, Boolean(liveGame?.isHost));
  const asking = canEnd && endAsk.asking;
  useEndQuestionFocus(panel, asking);
  // Under an open question the 10/10 view is covered, not shown: nothing may end the round past the question.
  useReportSuccessShown(liveGame?.noteSuccessShown, celebrating && !asking ? round.id : null);

  return (
    <div ref={panel} data-testid="listening-round-thread" data-round-status={round.status} data-viewer-role={isInRoundPair(round, viewerId) ? 'pair' : 'watcher'} className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <RoundPanelTop close={close} onChat={onChat} onFold={onFold} asking={asking} />
      {/* A short step (one line while you wait) grows to hold the whole question. */}
      <div className={cn('relative flex flex-1 flex-col', asking ? 'min-h-[11.25rem]' : 'min-h-0')}>
        {/* What the question covers takes no focus and no clicks, and shows no second filled button (P1857, D19). */}
        <div inert={asking} className={cn('flex min-h-0 flex-1 flex-col', asking && 'invisible')}>
          {body(setCelebrating)}
        </div>
        {asking && (
          <EndRoundQuestion
            busy={handlers.busy !== null}
            onDismiss={endAsk.dismiss}
            onConfirm={() => { endAsk.dismiss(); handlers.onEndOrCancel(); }}
          />
        )}
      </div>
      {/* P1767: at 10/10 it is the filled button and ends at once; in every other state it asks first. */}
      {canEnd && (
        <div data-testid="listening-round-footer" className="shrink-0 border-t bg-white/90 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:700px)]:pt-1.5 [@media(max-height:500px)]:pt-1 [@media(max-height:700px)]:pb-[max(0.375rem,env(safe-area-inset-bottom))]">
          <EndRoundButton main={celebrating && !asking} asking={asking} busy={handlers.busy !== null} onClick={endPress(asking, celebrating, endAsk, handlers.onEndOrCancel)} />
        </div>
      )}
      <WatcherBell round={round} viewerId={viewerId} liveGame={liveGame} />
    </div>
  );
}

/** The header, when it has something to hold: ×, Back or fold. */
function RoundPanelTop({ close, onChat, onFold, asking }: { close?: () => void; onChat?: () => void; onFold?: () => void; asking: boolean }) {
  if (!close && !onChat && !onFold) return null;
  return <ListeningPanelHeader onClose={close} onChat={onChat} onFold={onFold} foldHidden={asking} closeLabel={closeLabelFor(onChat)} />;
}

/** Tells the call which round's 10/10 view is on screen: ending it from there asks nothing. */
function useReportSuccessShown(note: ((roundId: string | null) => void) | undefined, roundId: string | null) {
  useEffect(() => {
    if (!note || !roundId) return;
    note(roundId);
    return () => note(null);
  }, [note, roundId]);
}
