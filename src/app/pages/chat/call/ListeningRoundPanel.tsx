/**
 * @file ListeningRoundPanel.tsx
 * @description P1767: the round panel's frame: the header, the body, End round in its one place, and the end question
 * over the body (ListeningEndRound.tsx). P1857 round 5, D67 (founder: "Information at the top, action buttons at the
 * bottom"): the body puts what is known at the top and what to do at the bottom (RoundParts.tsx), with End round under it,
 * on a phone and a desktop alike.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { cn } from '@/lib/utils';
import { EndRoundButton, EndRoundQuestion } from './ListeningEndRound';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { useEndQuestionFocus } from './use-end-question-focus';
import { useEndRoundAsk } from './use-end-round-ask';
import { RoundRemindRoles } from '@/app/components/calls/room/RemindRolesButton';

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

/** The panel's frame: the header, the body with the end question over it, and End round at the bottom edge. */
export function ListeningRoundPanel({ round, viewerId, liveGame, handlers, close, closeLabel, onHide, body }: {
  round: ListeningRound;
  viewerId: string;
  liveGame: ListeningGameState | null;
  handlers: { busy: string | null; onEndOrCancel: () => void };
  close?: () => void;
  closeLabel: string;
  /** D65: while it waits or runs, in place of ×. */
  onHide?: () => void;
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
      {(close || onHide) && <ListeningPanelHeader onClose={close} closeLabel={closeLabel} onHide={onHide} hideAway={asking} action={<RoundRemindRoles round={round} viewerId={viewerId} liveGame={liveGame} />} />}
      {/* A short step (one line while you wait) grows to hold the whole question. Only a panel that can end the round is marked
          as the round area a watcher's phone sheet keeps the question's room for (room-style.ts, SHEET_FRAME.phoneRound). */}
      <div data-round-area={canEnd ? '' : undefined} className={cn('relative flex flex-1 flex-col', asking ? 'min-h-[11.25rem]' : 'min-h-0')}>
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
        <div data-testid="listening-round-footer" className={cn('shrink-0 px-3', celebrating && !asking ? 'border-t bg-white/90 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:700px)]:pt-1.5 [@media(max-height:700px)]:pb-[max(0.375rem,env(safe-area-inset-bottom))]' : 'bg-white/90 pb-[max(0.25rem,env(safe-area-inset-bottom))]')}>
          <EndRoundButton main={celebrating && !asking} asking={asking} busy={handlers.busy !== null} onClick={endPress(asking, celebrating, endAsk, handlers.onEndOrCancel)} />
        </div>
      )}
    </div>
  );
}

/** Tells the call which round's 10/10 view is on screen: ending it from there asks nothing. */
function useReportSuccessShown(note: ((roundId: string | null) => void) | undefined, roundId: string | null) {
  useEffect(() => {
    if (!note || !roundId) return;
    note(roundId);
    return () => note(null);
  }, [note, roundId]);
}
