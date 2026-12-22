/**
 * @file ListeningRoundThreadView.tsx
 * @description P1725: the listening-round panel inside the call side panel (and a round thread
 * opened from chat). P1857 round 5: what is known is at the top, what to do at the bottom edge (D67); in a call the header
 * has Hide while your request waits or your round runs, and × in every other state (D65).
 */
import type { RoundTopicPreview } from '@/app/data/call-listening-topics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import {
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  getListeningDeclineReason,
  getListeningRoundByRoot,
  isHiddenTabDeferredError,
  isInRoundPair,
  isRoundCheckRevealed,
  mergeListeningRound,
  onListeningCheck,
  onListeningRound,
  submitListeningRating,
  updateListeningSlider,
  upsertListeningCheck,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { usePageVisible } from '../chat-hooks';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { useListeningGameContext } from './ListeningGameContext';
import { ActivePreRevealSection, PendingView, PostRevealLiveSliders } from './ListeningRoundSections';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { ListeningRoundPanel } from './ListeningRoundPanel';
import { RoundTopic } from './RoundTopic';
import { RoundInfo } from './RoundParts';
import { useRoundNames } from './use-round-names';
import { useTopicPreview } from './use-topic-preview';

interface Props {
  conversationId: string;
  rootId: string;
  viewerId: string;
  authors: Record<string, ChatAuthor>;
  onBackToChat?: () => void;
  onClose?: () => void;
  /** The round stands in the call's own card on a phone: no way back to a chat, a fold instead (P1857). */
  onFold?: () => void;
  /** P1857 D65: in a call's side panel, closes the panel (the round's Hide, or ×). */
  closePanel?: () => void;
  /** What × says: on a phone it closes the round's sheet, not the chat. */
  closeName?: string;
}

const isTabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function useStandaloneListeningRound(conversationId: string, rootId: string, hasLiveRound: boolean) {
  const [fetchedRound, setFetchedRound] = useState<ListeningRound | null>(null);
  const [fetchedChecks, setFetchedChecks] = useState<ListeningCheck[]>([]);
  const [loading, setLoading] = useState(!hasLiveRound);
  const [failed, setFailed] = useState(false);
  const roundIdRef = useRef<string | null>(null);
  const bufferedChecksRef = useRef<ListeningCheck[]>([]);
  const staleWhileHiddenRef = useRef(false);

  // A read that answers after the panel closed writes nothing.
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);

  const load = useCallback(async () => {
    if (isTabHidden()) { staleWhileHiddenRef.current = true; return; }
    staleWhileHiddenRef.current = false;
    setLoading(true);
    setFailed(false);
    try {
      const res = await getListeningRoundByRoot(conversationId, rootId);
      if (!aliveRef.current) return;
      roundIdRef.current = res.round?.id ?? roundIdRef.current;
      setFetchedRound((prev) => (res.round ? mergeListeningRound(prev ?? undefined, res.round) : prev));
      const buffered = bufferedChecksRef.current;
      bufferedChecksRef.current = [];
      setFetchedChecks((prev) => {
        let next = prev;
        for (const c of res.checks) next = upsertListeningCheck(next, c);
        for (const c of buffered) {
          if (res.round && c.roundId === res.round.id) next = upsertListeningCheck(next, c);
        }
        return next;
      });
    } catch (err) {
      if (isHiddenTabDeferredError(err)) staleWhileHiddenRef.current = true;
      else if (aliveRef.current) setFailed(true);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [conversationId, rootId]);

  useEffect(() => {
    if (hasLiveRound) { setLoading(false); setFailed(false); return; }
    void load();
    const onVisibility = () => { if (!isTabHidden() && staleWhileHiddenRef.current) void load(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => { if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility); };
  }, [hasLiveRound, load]);

  useEffect(() => {
    if (hasLiveRound) return;
    const unsubRound = onListeningRound((r) => {
      if (r.threadRootId === rootId || (roundIdRef.current && r.id === roundIdRef.current)) {
        roundIdRef.current = r.id;
        setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, r));
      }
    });
    const unsubCheck = onListeningCheck((c) => {
      if (c.conversationId !== conversationId) return;
      if (roundIdRef.current) {
        if (c.roundId === roundIdRef.current) setFetchedChecks((prev) => upsertListeningCheck(prev, c));
      } else {
        bufferedChecksRef.current.push(c);
      }
    });
    return () => { unsubRound(); unsubCheck(); };
  }, [hasLiveRound, conversationId, rootId]);

  return { fetchedRound, setFetchedRound, fetchedChecks, setFetchedChecks, loading, failed, retry: load };
}

function useDeclineReason(round: ListeningRound | null, viewerId: string) {
  const [read, setRead] = useState<{ roundId: string; reason: string | null } | null>(null);
  const visible = usePageVisible(); // a hidden tab reads nothing (metered-services rule 3)
  const isDeclinedPair = Boolean(round && round.status === 'declined' && isInRoundPair(round, viewerId));
  const roundId = isDeclinedPair ? round?.id ?? null : null;
  const have = read !== null && read.roundId === roundId;
  useEffect(() => {
    if (!roundId || !visible || have) return;
    let alive = true;
    void getListeningDeclineReason(roundId).then((reason) => { if (alive) setRead({ roundId, reason }); });
    return () => { alive = false; };
  }, [roundId, visible, have]);
  return have ? read.reason : null;
}

function useThreadHandlers(
  round: ListeningRound | null,
  liveGame: ReturnType<typeof useListeningGameContext> extends infer T ? (T extends { game: infer G } ? G : null) : null,
  standalone: ReturnType<typeof useStandaloneListeningRound>,
) {
  const [localBusy, setLocalBusy] = useState<string | null>(null);
  const runDirect = useCallback(async (key: string, fn: () => Promise<void>) => {
    setLocalBusy(key);
    try {
      await fn();
    } catch (err) {
      const msg = (err instanceof Error ? err.message : 'Action failed').replace(/^listening_game:\s*/i, '');
      if (key !== 'slider' || !/not active|has ended|already closed|call ending/i.test(msg)) toast.error(msg);
    } finally {
      setLocalBusy(null);
    }
  }, []);
  const id = round?.id ?? '';
  const commitRef = useRef<(val: number) => void>(() => {});
  commitRef.current = (val: number) => {
    if (!id) return;
    if (liveGame) return void liveGame.commitSliderValue(id, val);
    void runDirect('slider', async () => {
      const updated = await updateListeningSlider(id, val);
      standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
    });
  };
  const onCommitSlider = useCallback((val: number) => commitRef.current(val), []);

  return {
    busy: liveGame?.busyAction ?? localBusy,
    onEndOrCancel: () => {
      if (liveGame) return void liveGame.endRound(id);
      void runDirect('end', async () => {
        const updated = await endListeningRound(id, 'ended');
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
      });
    },
    onNotNow: () => {
      const reason = LISTENING_GAME_UI.notNowReason;
      if (liveGame) return void liveGame.decline(id, reason);
      void runDirect('decline', async () => {
        const updated = await declineListeningRound(id, reason);
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
      });
    },
    onCancel: () => {
      if (liveGame) return void liveGame.cancelRound(id);
      void runDirect('cancel', async () => {
        const updated = await cancelListeningRound(id);
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
      });
    },
    onSubmitRating: (rating: number) => {
      if (liveGame) return void liveGame.submitRating(id, rating);
      void runDirect('rate:1', async () => {
        const res = await submitListeningRating(id, 1, rating);
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, res.round));
        standalone.setFetchedChecks((prev) => upsertListeningCheck(prev, res.check));
      });
    },
    onCommitSlider,
  };
}

/** How a request or a round that is over came to its end, in one line. `ran`: it was running here; the server stores an End
 *  round before both numbers as 'cancelled', the same word as a withdrawn request (D74). */
function terminalLine(round: ListeningRound, ran: boolean, nameOf: (id: string) => string, declineReason: string | null): { testId: string; text: string } | null {
  if (round.status === 'declined') return { testId: 'listening-declined-notice', text: LISTENING_GAME_UI.declinedNotice(nameOf(round.partnerId), declineReason) };
  if (round.status === 'ended' || (round.status === 'cancelled' && ran)) return { testId: 'listening-ended-notice', text: LISTENING_GAME_UI.endedNotice(round.endedBy ? nameOf(round.endedBy) : null) };
  return round.status === 'cancelled' ? { testId: 'listening-cancelled-notice', text: LISTENING_GAME_UI.cancelledNotice } : null;
}

function RoundBodyContent({
  round, check1, checks, revealed, viewerId, nameOf, handlers, declineReason, onQueueSlider, topicPreview, onCelebrating, ran,
}: {
  round: ListeningRound;
  check1: ListeningCheck | null;
  checks: readonly ListeningCheck[];
  revealed: boolean;
  viewerId: string;
  nameOf: (id: string) => string;
  handlers: ReturnType<typeof useThreadHandlers>;
  declineReason: string | null;
  onQueueSlider: (v: number) => void;
  topicPreview: RoundTopicPreview | null;
  onCelebrating: (shown: boolean) => void;
  /** It was running while this view showed it. */
  ran: boolean;
}) {
  const over = round.status !== 'active' && round.status !== 'pending';
  const line = terminalLine(round, ran, nameOf, declineReason);
  const notice = line && <p data-testid={line.testId} className="shrink-0 text-sm font-medium text-muted-foreground">{line.text}</p>;
  // A round that ended in front of you leaves its line and the last result on a desktop (the state table); a phone keeps the
  // point or story too (D83), as a round opened later from More or the chat does.
  const about = <RoundTopic round={round} viewerId={viewerId} topicPreview={topicPreview} />;
  const topic = over && ran ? <div className="lg:hidden [@media(max-height:500px)]:block">{about}</div> : about;
  const body = () => {
    if (round.status === 'pending') return <PendingView round={round} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onCancel={handlers.onCancel} onNotNow={handlers.onNotNow} topic={topic} />;
    if ((round.status === 'active' || round.status === 'ended') && revealed && check1) {
      return <PostRevealLiveSliders round={round} check1={check1} checks={checks} viewerId={viewerId} nameOf={nameOf} onQueueSlider={onQueueSlider} onCommitSlider={handlers.onCommitSlider} onCelebrating={onCelebrating} topic={topic} notice={notice} ran={ran} />;
    }
    if (round.status === 'active') return <ActivePreRevealSection round={round} check1={check1} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onSubmitRating={handlers.onSubmitRating} topic={topic} cardTopic={<RoundTopic inCard round={round} viewerId={viewerId} topicPreview={topicPreview} />} />;
    return <RoundInfo>{notice}{topic}</RoundInfo>;
  };
  // A window too low for both parts scrolls as a whole (P1843).
  return <div data-testid="listening-round-panel-scroll" className="flex min-h-0 flex-1 flex-col overflow-y-auto">{body()}</div>;
}

function resolveRoundAndChecks(
  liveGame: ReturnType<typeof useListeningGameContext> extends infer T ? (T extends { game: infer G } ? G : null) : null,
  rootId: string,
  standalone: ReturnType<typeof useStandaloneListeningRound>,
) {
  const liveRound = liveGame?.rounds.find((r) => r.threadRootId === rootId) ?? null;
  const round = liveRound ?? standalone.fetchedRound;
  const checks = liveRound && liveGame ? (liveGame.checksByRound.get(liveRound.id) ?? []) : standalone.fetchedChecks;
  return { round, checks, check1: checks.find((c) => c.checkIndex === 1) ?? null };
}

/** While the round loads, fails or is gone there is nothing to hide, so × closes the panel (in a call) or goes back. */
function ThreadShell({ close, closeLabel, children }: { close?: () => void; closeLabel: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      {close && <ListeningPanelHeader onClose={close} closeLabel={closeLabel} />}
      {children}
    </div>
  );
}

/** D65: your request while it waits and your round while it runs are hidden, never closed. */
function isYoursAndOpen(round: ListeningRound, viewerId: string): boolean {
  return (round.status === 'pending' || round.status === 'active') && isInRoundPair(round, viewerId);
}

/** Whether this view has shown the round running. */
function useRanHere(round: ListeningRound | null): boolean {
  const ran = useRef<string | null>(null);
  if (round?.status === 'active') ran.current = round.id;
  return round !== null && ran.current === round.id;
}

export function ListeningRoundThreadView({ conversationId, rootId, viewerId, authors, onBackToChat, onClose, onFold, closePanel, closeName = CALL_SCREEN_COPY.closeChat }: Props) {
  const callCtx = useListeningGameContext();
  const liveGame = callCtx?.game ?? null;
  const callNames = callCtx?.authorNames;
  const hasLive = Boolean(liveGame?.rounds.some((r) => r.threadRootId === rootId));
  const standalone = useStandaloneListeningRound(conversationId, rootId, hasLive);
  const { round, checks, check1 } = resolveRoundAndChecks(liveGame, rootId, standalone);
  const revealed = isRoundCheckRevealed(round, checks);
  useRoundNames(round);
  const topicPreview = useTopicPreview(round?.id, round?.pointId, round?.storyId);
  const declineReason = useDeclineReason(round, viewerId);
  const handlers = useThreadHandlers(round, liveGame, standalone);
  const ran = useRanHere(round);
  const close = closePanel ?? onBackToChat ?? onClose;
  const closeLabel = closePanel ? closeName : LISTENING_GAME_UI.backToChat;

  if (standalone.loading) {
    return (
      <ThreadShell close={close} closeLabel={closeLabel}>
        <div className="space-y-2 p-4" data-testid="listening-round-loading"><Skeleton className="h-5 w-40" /><Skeleton className="h-24 w-full" /></div>
      </ThreadShell>
    );
  }
  if (standalone.failed) {
    return (
      <ThreadShell close={close} closeLabel={closeLabel}>
        <div className="space-y-2 p-4 text-sm text-muted-foreground" data-testid="listening-round-error">
          <p>Could not load this listening round.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void standalone.retry()}>Try again</Button>
        </div>
      </ThreadShell>
    );
  }
  if (!round) {
    return (
      <ThreadShell close={close} closeLabel={closeLabel}>
        <div className="p-4 text-sm text-muted-foreground" data-testid="listening-round-empty">This listening round is no longer open.</div>
      </ThreadShell>
    );
  }

  const nameOf = (id: string) => authors[id]?.name || callNames?.[id] || 'Participant';
  return (
    <ListeningRoundPanel
      round={round}
      viewerId={viewerId}
      liveGame={liveGame}
      handlers={handlers}
      close={close}
      closeLabel={closeLabel}
      onHide={onFold ?? (isYoursAndOpen(round, viewerId) ? closePanel : undefined)}
      body={(onCelebrating) => (
        <RoundBodyContent
          round={round}
          check1={check1}
          checks={checks}
          revealed={revealed}
          viewerId={viewerId}
          nameOf={nameOf}
          handlers={handlers}
          declineReason={declineReason}
          onCelebrating={onCelebrating}
          onQueueSlider={(v) => liveGame?.queueSliderValue(round.id, v)}
          ran={ran}
          topicPreview={topicPreview}
        />
      )}
    />
  );
}
