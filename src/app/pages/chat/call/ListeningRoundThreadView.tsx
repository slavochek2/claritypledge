/**
 * @file ListeningRoundThreadView.tsx
 * @description P1725: the listening-round panel inside the call side panel (and a round thread
 * opened from chat). The header holds "Listening round" and X (back to chat); End round is at the bottom edge (P1857,
 * D53). A request still waiting has the Speaker's Cancel under the waiting line, at the top (D55).
 */
import type { RoundTopicPreview } from '@/app/data/call-listening-topics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  getListeningDeclineReason,
  getListeningRoundByRoot,
  getRoundTopicPreview,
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
import { LISTENING_GAME_UI } from './call-listening-copy';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { useListeningGameContext } from './ListeningGameContext';
import { ActivePreRevealSection, PendingSection, PostRevealLiveSliders } from './ListeningRoundSections';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { ListeningRoundPanel } from './ListeningRoundPanel';
import { RoundTopic } from './RoundTopic';
import { TOPIC_OPEN_FULL } from './round-topics';
import { useRoundNames } from './use-round-names';

interface Props {
  conversationId: string;
  rootId: string;
  viewerId: string;
  authors: Record<string, ChatAuthor>;
  onBackToChat?: () => void;
  onClose?: () => void;
  /** The round stands in the call's own card on a phone: no way back to a chat, a fold instead (P1857). */
  onFold?: () => void;
  /** P1857 D27: in a call's side panel, × closes the panel and "Chat" (`onBackToChat`) shows the chat. */
  closePanel?: () => void;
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

function useTopicPreview(
  roundId: string | null | undefined,
  pointId: string | null | undefined,
  storyId: string | null | undefined,
) {
  const [preview, setPreview] = useState<RoundTopicPreview | null>(null);
  useEffect(() => {
    if (!pointId && !storyId) { setPreview(null); return; }
    let alive = true;
    void getRoundTopicPreview(roundId, pointId ?? null, storyId ?? null).then((p) => { if (alive) setPreview(p); });
    return () => { alive = false; };
  }, [roundId, pointId, storyId]);
  return preview;
}

function useDeclineReason(round: ListeningRound | null, viewerId: string) {
  const [reason, setReason] = useState<string | null>(null);
  const isDeclinedPair = Boolean(round && round.status === 'declined' && isInRoundPair(round, viewerId));
  const roundId = isDeclinedPair ? round?.id ?? null : null;
  useEffect(() => {
    if (!roundId) { setReason(null); return; }
    let alive = true;
    void getListeningDeclineReason(roundId).then((r) => { if (alive) setReason(r); });
    return () => { alive = false; };
  }, [roundId]);
  return reason;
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

function RoundTerminalBanner({
  round,
  nameOf,
  declineReason,
}: {
  round: ListeningRound;
  nameOf: (id: string) => string;
  declineReason: string | null;
}) {
  if (round.status === 'declined') {
    return (
      <p data-testid="listening-declined-notice" className="rounded-lg border bg-white px-3 py-2 text-xs text-muted-foreground">
        {LISTENING_GAME_UI.declinedNotice(nameOf(round.partnerId), declineReason)}
      </p>
    );
  }
  if (round.status === 'cancelled') {
    return <p data-testid="listening-cancelled-notice" className="rounded-lg border bg-white px-3 py-2 text-xs text-muted-foreground">{LISTENING_GAME_UI.cancelledNotice}</p>;
  }
  if (round.status === 'ended') {
    return <p data-testid="listening-ended-notice" className="rounded-lg border bg-white px-3 py-2 text-xs text-muted-foreground">{LISTENING_GAME_UI.endedNotice(round.endedBy ? nameOf(round.endedBy) : null)}</p>;
  }
  return null;
}

function RoundBodyContent({
  round, check1, checks, revealed, viewerId, nameOf, handlers, declineReason, onQueueSlider, topicPreview, onCelebrating, onAccept,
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
  /** Inside the call only: accepting goes through the principle when the person has not opted in. */
  onAccept?: () => void;
}) {
  const showPostReveal = (round.status === 'active' || round.status === 'ended') && revealed && check1;
  const topic = <RoundTopic round={round} viewerId={viewerId} topicPreview={topicPreview} />;
  const asksYou = round.status === 'pending' && round.partnerId === viewerId;
  const waits = round.status === 'pending' && !asksYou;
  const pending = <PendingSection round={round} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onCancel={handlers.onCancel} onNotNow={handlers.onNotNow} onAccept={onAccept} />;
  return (
    <div data-testid="listening-round-panel-scroll" className="flex min-h-0 flex-1 flex-col gap-3 [@media(max-height:700px)]:gap-1.5 overflow-y-auto px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] [@media(max-height:700px)]:pt-1.5 [@media(max-height:500px)]:pt-1 [@media(max-height:700px)]:pb-[max(0.375rem,env(safe-area-inset-bottom))]">
      {/* D53, D55: information first. What became of your request, or the wait with its Cancel, stands above the point or
          story, where a card that loads late cannot move it. */}
      {(round.status === 'declined' || round.status === 'cancelled') && <RoundTerminalBanner round={round} nameOf={nameOf} declineReason={declineReason} />}
      {waits && <div className="flex shrink-0 flex-col" data-testid="listening-round-actions">{pending}</div>}
      {/* P1778: a story card is tall; it scrolls in its own area so the actions below stay on screen (P1767).
          P1843: never less than the closed line; opened from its line it shows in full and the panel scrolls instead. */}
      {!showPostReveal && <div className={cn('flex min-h-0 flex-col [&:not(:empty)]:min-h-10 overflow-y-auto', TOPIC_OPEN_FULL)} data-testid="listening-round-topic-area">{topic}</div>}
      {/* A request to you keeps Accept at the bottom of its card, whose height is fixed while it has a point or story
          (RoomStepCard.tsx), so a card that loads late cannot push Accept from under a press. */}
      {asksYou && <div className="mt-auto flex shrink-0 flex-col" data-testid="listening-round-actions">{pending}</div>}
      {/* D53: the question right under the point or story. A card that grows while it loads can still move the slider and
          Submit; a slip there sends nothing, since Submit needs a number picked first. */}
      {round.status === 'active' && !revealed && (
        <div className="flex shrink-0 flex-col" data-testid="listening-round-actions">
          <ActivePreRevealSection round={round} check1={check1} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onSubmitRating={handlers.onSubmitRating} />
        </div>
      )}
      {showPostReveal && (
        <PostRevealLiveSliders round={round} check1={check1} checks={checks} viewerId={viewerId} nameOf={nameOf} onQueueSlider={onQueueSlider} onCommitSlider={handlers.onCommitSlider} onCelebrating={onCelebrating} topic={topic} />
      )}
      {round.status === 'ended' && <RoundTerminalBanner round={round} nameOf={nameOf} declineReason={declineReason} />}
    </div>
  );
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

/** P1857 D27 (review round 1, Opus): while the round loads, fails or is gone, × and Chat mean what they mean on the
 *  round itself: × closes the panel beside the call, Chat goes back to the chat. */
function ThreadShell({
  onBackToChat,
  onClose,
  closePanel,
  children,
}: {
  onBackToChat?: () => void;
  onClose?: () => void;
  closePanel?: () => void;
  children: React.ReactNode;
}) {
  const close = closePanel ?? onBackToChat ?? onClose;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      {close && (
        <ListeningPanelHeader
          onClose={close}
          onChat={closePanel ? onBackToChat : undefined}
          closeLabel={closePanel ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.backToChat}
        />
      )}
      {children}
    </div>
  );
}

export function ListeningRoundThreadView({ conversationId, rootId, viewerId, authors, onBackToChat, onClose, onFold, closePanel }: Props) {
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

  if (standalone.loading) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose} closePanel={closePanel}>
        <div className="space-y-2 p-4" data-testid="listening-round-loading"><Skeleton className="h-5 w-40" /><Skeleton className="h-24 w-full" /></div>
      </ThreadShell>
    );
  }
  if (standalone.failed) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose} closePanel={closePanel}>
        <div className="space-y-2 p-4 text-sm text-muted-foreground" data-testid="listening-round-error">
          <p>Could not load this listening round.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void standalone.retry()}>Try again</Button>
        </div>
      </ThreadShell>
    );
  }
  if (!round) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose} closePanel={closePanel}>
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
      close={closePanel ?? onBackToChat ?? onClose}
      onChat={closePanel ? onBackToChat : undefined}
      onFold={onFold}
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
          onAccept={callCtx?.acceptRequest}
          topicPreview={topicPreview}
        />
      )}
    />
  );
}
