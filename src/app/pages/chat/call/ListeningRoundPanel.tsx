/**
 * @file ListeningRoundPanel.tsx
 * @description P1767: the round panel's frame: the header with End round in its one place, the body, and the end
 * question over it (ListeningEndRound.tsx). P1857 round 3, D42 (founder: "End has to be at the bottom"): in a desktop
 * call's side panel End round's one place is the panel's bottom edge, with the question and the sliders right above it,
 * so the panel fills from the bottom up. The phone keeps it in the round sheet's header.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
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

/** The header's End round asks first, takes its question back when pressed again, and at 10/10 ends at once. */
function headerEndPress(asking: boolean, celebrating: boolean, endAsk: ReturnType<typeof useEndRoundAsk>, endNow: () => void) {
  if (asking) return endAsk.dismiss;
  return celebrating ? endNow : endAsk.ask;
}

const SIDEWAYS_PHONE = '(max-height: 500px)';

/** D27: in the call's side panel × closes the panel; elsewhere it goes back to the chat. */
function closeLabelFor(onChat: (() => void) | undefined): string {
  return onChat ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.backToChat;
}

/** The panel's frame: the header with End round, the body, and the end question over it. */
export function ListeningRoundPanel({ round, viewerId, liveGame, handlers, close, onChat, onFold, body }: {
  round: ListeningRound;
  viewerId: string;
  liveGame: ListeningGameState | null;
  handlers: { busy: string | null; onEndOrCancel: () => void };
  close?: () => void;
  /** P1857 D27: the call's side panel: "Chat" shows the chat, and × (`close`) closes the panel. */
  onChat?: () => void;
  onFold?: () => void;
  /** `ownEnd`: the 10/10 view has room for its own End round. `fromBottom` (D42): the content sits right above End round. */
  body: (onCelebrating: (shown: boolean) => void, ownEnd: boolean, fromBottom: boolean) => ReactNode;
}) {
  const endAsk = useEndRoundAsk(liveGame?.endAskedFor === round.id, liveGame?.dismissEndAsk);
  const panel = useRef<HTMLDivElement>(null);
  const [celebrating, setCelebrating] = useState(false);
  const canEnd = canViewerEndRound(round, viewerId, Boolean(liveGame?.isHost));
  const asking = canEnd && endAsk.asking;
  useEndQuestionFocus(panel, asking);
  // Under an open question the 10/10 view is covered, not shown: nothing may end the round past the question.
  useReportSuccessShown(liveGame?.noteSuccessShown, celebrating && !asking ? round.id : null);
  // P1767: the 10/10 view carries its own End round, which ends at once; in every other state this one asks first.
  const ownEnd = !useMediaQuery(SIDEWAYS_PHONE);
  // D42: a desktop call's side panel (the one with its own way back to the chat).
  const fromBottom = useMediaQuery(DESKTOP_QUERY) && Boolean(onChat);
  const end = canEnd && (asking || !celebrating || !ownEnd)
    ? <EndRoundButton main={celebrating && !asking} asking={asking} busy={handlers.busy !== null} wide={fromBottom} onClick={headerEndPress(asking, celebrating, endAsk, handlers.onEndOrCancel)} />
    : null;

  return (
    <div ref={panel} data-testid="listening-round-thread" data-round-status={round.status} data-viewer-role={isInRoundPair(round, viewerId) ? 'pair' : 'watcher'} className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <RoundPanelTop close={close} onChat={onChat} onFold={onFold} asking={asking} end={fromBottom ? null : end} />
      {/* A short step (one line while you wait) grows to hold the whole question. */}
      <div className={cn('relative flex flex-1 flex-col', asking ? 'min-h-[11.25rem]' : 'min-h-0')}>
        {/* What the question covers takes no focus and no clicks, and shows no second filled button (P1857, D19). */}
        <div inert={asking} className={cn('flex min-h-0 flex-1 flex-col', asking && 'invisible')}>
          {body(setCelebrating, ownEnd, fromBottom)}
        </div>
        {asking && (
          <EndRoundQuestion
            atBottom={fromBottom}
            busy={handlers.busy !== null}
            onDismiss={endAsk.dismiss}
            onConfirm={() => { endAsk.dismiss(); handlers.onEndOrCancel(); }}
          />
        )}
      </div>
      {fromBottom && <RoundPanelFooter end={end} />}
      <WatcherBell round={round} viewerId={viewerId} liveGame={liveGame} />
    </div>
  );
}

/** The header, when it has something to hold: ×, Chat, fold, or (away from a desktop call's panel) End round. */
function RoundPanelTop({ close, onChat, onFold, asking, end }: {
  close?: () => void; onChat?: () => void; onFold?: () => void; asking: boolean; end: ReactNode;
}) {
  if (!close && !onChat && !onFold && !end) return null;
  return <ListeningPanelHeader onClose={close} onChat={onChat} onFold={onFold} foldHidden={asking} closeLabel={closeLabelFor(onChat)} end={end} />;
}

/** D42: End round's one place in a desktop call's side panel, the bottom edge. */
function RoundPanelFooter({ end }: { end: ReactNode }) {
  if (!end) return null;
  return <div data-testid="listening-round-footer" className="shrink-0 border-t bg-white/90 p-3">{end}</div>;
}

/** Tells the call which round's 10/10 view is on screen: ending it from there asks nothing. */
function useReportSuccessShown(note: ((roundId: string | null) => void) | undefined, roundId: string | null) {
  useEffect(() => {
    if (!note || !roundId) return;
    note(roundId);
    return () => note(null);
  }, [note, roundId]);
}
