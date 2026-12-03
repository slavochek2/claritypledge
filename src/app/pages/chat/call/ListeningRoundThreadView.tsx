/**
 * @file ListeningRoundThreadView.tsx
 * @description P1725: the listening-round panel inside the call side panel (and a round thread
 * opened from chat). UAT round 2: header is "Listening round" + X only (X goes back to chat);
 * cancelling and ending happen on your card's strap, plus Cancel under a waiting line, End round
 * on the 10/10 view, and a host-only End round for a host outside the pair.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import {
  acceptListeningRound,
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
import { useListeningGameContext } from './ListeningGameContext';
import { ActivePreRevealSection, PendingSection, PostRevealLiveSliders } from './ListeningRoundSections';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { EndRoundControl } from './ListeningEndRound';
import { useEndRoundAsk } from './use-end-round-ask';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';
import { roundPointOwnerId } from './listening-round-point-owner';

interface Props {
  conversationId: string;
  rootId: string;
  viewerId: string;
  authors: Record<string, ChatAuthor>;
  onBackToChat?: () => void;
  onClose?: () => void;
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
  const [preview, setPreview] = useState<{ kind: 'point' | 'story'; id: string; text: string } | null>(null);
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
  revealed: boolean,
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
        const updated = revealed ? await endListeningRound(id, 'ended') : await cancelListeningRound(id);
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
      });
    },
    onAccept: () => {
      if (liveGame) return void liveGame.accept(id);
      void runDirect('accept', async () => {
        const res = await acceptListeningRound(id);
        standalone.setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, res.round));
        standalone.setFetchedChecks((prev) => upsertListeningCheck(prev, res.check));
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

function canViewerEndRound(round: ListeningRound, viewerId: string, isHost: boolean, revealed: boolean): boolean {
  if (round.status !== 'pending' && round.status !== 'active') return false;
  if (round.speakerId === viewerId || isHost) return true;
  return round.status === 'active' && round.listenerId === viewerId && revealed;
}

function RoundTopic({ round, viewerId, topicPreview }: {
  round: ListeningRound;
  viewerId: string;
  topicPreview: { kind: 'point' | 'story'; id: string; text: string } | null;
}) {
  if (round.pointId) {
    return <ListeningRoundPointCard pointId={round.pointId} viewerId={viewerId} ownerId={roundPointOwnerId(round, viewerId)} fallbackText={topicPreview?.text ?? null} />;
  }
  if (!topicPreview) return null;
  return (
    <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
      <span className="mr-1.5 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700">{topicPreview.kind}</span>
      <span className="text-foreground">{topicPreview.text}</span>
    </div>
  );
}

function RoundBodyContent({
  round, check1, checks, revealed, viewerId, nameOf, handlers, declineReason, onQueueSlider, topicPreview, canEnd, endAsk, inCall,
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
  topicPreview: { kind: 'point' | 'story'; id: string; text: string } | null;
  /** The viewer may end this active round: the Speaker, the Listener once answered, a host (UAT 3). */
  canEnd: boolean;
  endAsk: ReturnType<typeof useEndRoundAsk>;
  /** Inside the expanded call (the tiles, and so the strap, are on screen). */
  inCall: boolean;
}) {
  const showPostReveal = (round.status === 'active' || round.status === 'ended') && revealed && check1;
  const topic = <RoundTopic round={round} viewerId={viewerId} topicPreview={topicPreview} />;
  const endControl = (hideIdle: boolean) => canEnd ? (
    <EndRoundControl
      asking={endAsk.asking}
      busy={handlers.busy !== null}
      hideIdle={hideIdle}
      onAsk={endAsk.ask}
      onDismiss={endAsk.dismiss}
      onConfirm={() => { endAsk.dismiss(); handlers.onEndOrCancel(); }}
    />
  ) : null;
  const pairShowsEnd = showPostReveal && isInRoundPair(round, viewerId) && round.status === 'active';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {!showPostReveal && topic}
      {/* UAT 3: the panel's actions (your number, Submit, Waiting / Cancel) sit at the bottom, never at the top. */}
      {(round.status === 'pending' || (round.status === 'active' && !revealed)) && (
        <div className="mt-auto flex flex-col gap-3" data-testid="listening-round-actions">
          {round.status === 'pending' ? (
            <PendingSection round={round} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onCancel={handlers.onCancel} onNotNow={handlers.onNotNow} inCall={inCall} />
          ) : (
            // Review (Codex): once accepted the round is running, so the Speaker's Cancel ends it: it asks first, like every other end.
            <ActivePreRevealSection round={round} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onSubmitRating={handlers.onSubmitRating} onCancel={endAsk.ask} />
          )}
          {round.status === 'active' && endControl(round.speakerId === viewerId)}
        </div>
      )}
      {showPostReveal && (
        <PostRevealLiveSliders round={round} check1={check1} checks={checks} viewerId={viewerId} nameOf={nameOf} onQueueSlider={onQueueSlider} onCommitSlider={handlers.onCommitSlider} onEnd={endAsk.ask} topic={topic} endControl={endControl} endAsking={endAsk.asking} />
      )}
      {/* A host watching after the reveal: the same control at the bottom (the pair's sits under their slider). */}
      {revealed && !pairShowsEnd && round.status === 'active' && <div className="mt-auto">{endControl(false)}</div>}
      <RoundTerminalBanner round={round} nameOf={nameOf} declineReason={declineReason} />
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

function ThreadShell({
  onBackToChat,
  onClose,
  children,
}: {
  onBackToChat?: () => void;
  onClose?: () => void;
  children: React.ReactNode;
}) {
  const close = onBackToChat ?? onClose;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      {close && <ListeningPanelHeader onClose={close} closeLabel={LISTENING_GAME_UI.backToChat} />}
      {children}
    </div>
  );
}

export function ListeningRoundThreadView({ conversationId, rootId, viewerId, authors, onBackToChat, onClose }: Props) {
  const liveGame = useListeningGameContext()?.game ?? null;
  const hasLive = Boolean(liveGame?.rounds.some((r) => r.threadRootId === rootId));
  const standalone = useStandaloneListeningRound(conversationId, rootId, hasLive);
  const { round, checks, check1 } = resolveRoundAndChecks(liveGame, rootId, standalone);
  const revealed = isRoundCheckRevealed(round, checks);
  const topicPreview = useTopicPreview(round?.id, round?.pointId, round?.storyId);
  const declineReason = useDeclineReason(round, viewerId);
  const handlers = useThreadHandlers(round, revealed, liveGame, standalone);
  const endAsk = useEndRoundAsk(Boolean(round && liveGame?.endAskedFor === round.id), liveGame?.dismissEndAsk);

  if (standalone.loading) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose}>
        <div className="space-y-2 p-4" data-testid="listening-round-loading"><Skeleton className="h-5 w-40" /><Skeleton className="h-24 w-full" /></div>
      </ThreadShell>
    );
  }
  if (standalone.failed) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose}>
        <div className="space-y-2 p-4 text-sm text-muted-foreground" data-testid="listening-round-error">
          <p>Could not load this listening round.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void standalone.retry()}>Try again</Button>
        </div>
      </ThreadShell>
    );
  }
  if (!round) {
    return (
      <ThreadShell onBackToChat={onBackToChat} onClose={onClose}>
        <div className="p-4 text-sm text-muted-foreground" data-testid="listening-round-empty">This listening round is no longer open.</div>
      </ThreadShell>
    );
  }

  const nameOf = (id: string) => authors[id]?.name || 'Participant';
  const canEnd = round.status === 'active' && canViewerEndRound(round, viewerId, Boolean(liveGame?.isHost), revealed);
  const close = onBackToChat ?? onClose;

  return (
    <div data-testid="listening-round-thread" data-round-status={round.status} data-viewer-role={isInRoundPair(round, viewerId) ? 'pair' : 'watcher'} className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      {close && <ListeningPanelHeader onClose={close} closeLabel={LISTENING_GAME_UI.backToChat} />}
      <RoundBodyContent
        round={round}
        check1={check1}
        checks={checks}
        revealed={revealed}
        viewerId={viewerId}
        nameOf={nameOf}
        handlers={handlers}
        declineReason={declineReason}
        canEnd={canEnd}
        endAsk={endAsk}
        onQueueSlider={(v) => liveGame?.queueSliderValue(round.id, v)}
        inCall={liveGame !== null}
        topicPreview={topicPreview}
      />
    </div>
  );
}
