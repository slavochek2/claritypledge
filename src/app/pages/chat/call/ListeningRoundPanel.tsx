/**
 * @file ListeningRoundPanel.tsx
 * @description P1767: the round panel's frame: the header with End round in its one place, the body, and the end
 * question over it (ListeningEndRound.tsx).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { useMediaQuery } from '@/app/hooks/use-media-query';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { EndRoundButton, EndRoundQuestion } from './ListeningEndRound';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { useEndQuestionFocus } from './use-end-question-focus';
import { useEndRoundAsk } from './use-end-round-ask';

function canViewerEndRound(round: ListeningRound, viewerId: string, isHost: boolean, revealed: boolean): boolean {
  if (round.status !== 'pending' && round.status !== 'active') return false;
  if (round.speakerId === viewerId || isHost) return true;
  return round.status === 'active' && round.listenerId === viewerId && revealed;
}

const SIDEWAYS_PHONE = '(max-height: 500px)';

/** The panel's frame: the header with End round, the body, and the end question over it. */
export function ListeningRoundPanel({ round, viewerId, revealed, liveGame, handlers, close, body }: {
  round: ListeningRound;
  viewerId: string;
  revealed: boolean;
  liveGame: ListeningGameState | null;
  handlers: { busy: string | null; onEndOrCancel: () => void };
  close?: () => void;
  /** `ownEnd`: the 10/10 view has room for its own End round. */
  body: (onCelebrating: (shown: boolean) => void, ownEnd: boolean) => ReactNode;
}) {
  const endAsk = useEndRoundAsk(liveGame?.endAskedFor === round.id, liveGame?.dismissEndAsk);
  const panel = useRef<HTMLDivElement>(null);
  const [celebrating, setCelebrating] = useState(false);
  const canEnd = round.status === 'active' && canViewerEndRound(round, viewerId, Boolean(liveGame?.isHost), revealed);
  const asking = canEnd && endAsk.asking;
  useEndQuestionFocus(panel, asking);
  // Under an open question the 10/10 view is covered, not shown: the strap must not end the round past the question.
  useReportSuccessShown(liveGame?.noteSuccessShown, celebrating && !asking ? round.id : null);
  // P1767: the 10/10 view carries its own End round, which ends at once; in every other state this one asks first.
  const ownEnd = !useMediaQuery(SIDEWAYS_PHONE);
  const headerEnd = canEnd && (asking || !celebrating || !ownEnd);
  const onHeaderEnd = asking ? endAsk.dismiss : celebrating ? handlers.onEndOrCancel : endAsk.ask;

  return (
    <div ref={panel} data-testid="listening-round-thread" data-round-status={round.status} data-viewer-role={isInRoundPair(round, viewerId) ? 'pair' : 'watcher'} className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      {(close || headerEnd) && (
        <ListeningPanelHeader
          onClose={close}
          closeLabel={LISTENING_GAME_UI.backToChat}
          end={headerEnd ? <EndRoundButton main={celebrating && !asking} asking={asking} busy={handlers.busy !== null} onClick={onHeaderEnd} /> : null}
        />
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* What the question covers takes no focus and no clicks while it is open. */}
        <div inert={asking} className="flex min-h-0 flex-1 flex-col">
          {body(setCelebrating, ownEnd)}
        </div>
        {asking && (
          <EndRoundQuestion
            busy={handlers.busy !== null}
            onDismiss={endAsk.dismiss}
            onConfirm={() => { endAsk.dismiss(); handlers.onEndOrCancel(); }}
          />
        )}
      </div>
    </div>
  );
}

/** Tells the call which round's 10/10 view is on screen, so the strap on your tile can end it without asking. */
function useReportSuccessShown(note: ((roundId: string | null) => void) | undefined, roundId: string | null) {
  useEffect(() => {
    if (!note || !roundId) return;
    note(roundId);
    return () => note(null);
  }, [note, roundId]);
}
