/**
 * @file ListeningRoundThreadView.tsx
 * @description P1725 (2026-12-02 redesign): true mini-/live panel inside the call side panel.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, LogOut, X } from 'lucide-react';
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

  const load = useCallback(async () => {
    if (isTabHidden()) { staleWhileHiddenRef.current = true; return; }
    staleWhileHiddenRef.current = false;
    setLoading(true);
    setFailed(false);
    try {
      const res = await getListeningRoundByRoot(conversationId, rootId);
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
      else setFailed(true);
    } finally {
      setLoading(false);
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
    onDecline: (reason: string) => {
      const trimmed = reason.trim();
      if (!trimmed) return void toast.error('Please enter a brief reason to decline.');
      if (liveGame) return void liveGame.decline(id, trimmed);
      void runDirect('decline', async () => {
        const updated = await declineListeningRound(id, trimmed);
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

function RoundHeader({
  canEndOrCancel, topRightLabel, busy, onBackToChat, onEndOrCancel, onClose,
}: {
  canEndOrCancel: boolean;
  topRightLabel: string;
  busy: string | null;
  onBackToChat?: () => void;
  onEndOrCancel: () => void;
  onClose?: () => void;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-white/95 px-2.5">
      {onBackToChat ? (
        <button type="button" data-testid="listening-back-to-chat" onClick={onBackToChat} className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{LISTENING_GAME_UI.backToChat}</span>
        </button>
      ) : (
        <span aria-hidden="true" className="w-8" />
      )}
      <span className="truncate text-sm font-semibold text-foreground">{LISTENING_GAME_UI.roundThreadTitle}</span>
      <div className="flex items-center gap-1">
        {canEndOrCancel && (
          <button type="button" data-testid="listening-end-round-button" disabled={busy !== null} onClick={onEndOrCancel} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{topRightLabel}</span>
          </button>
        )}
        {onClose && (
          <button type="button" aria-label="Close panel" onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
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

function RoundBodyContent({
  round, check1, checks, revealed, viewerId, nameOf, handlers, declineOpen, declineReason, onCloseDecline, onQueueSlider, topicPreview,
}: {
  round: ListeningRound;
  check1: ListeningCheck | null;
  checks: readonly ListeningCheck[];
  revealed: boolean;
  viewerId: string;
  nameOf: (id: string) => string;
  handlers: ReturnType<typeof useThreadHandlers>;
  declineOpen: boolean;
  declineReason: string | null;
  onCloseDecline: () => void;
  onQueueSlider: (v: number) => void;
  topicPreview: { kind: 'point' | 'story'; id: string; text: string } | null;
}) {
  const showPostReveal = (round.status === 'active' || round.status === 'ended') && revealed && check1;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {topicPreview && (
        <div data-testid="listening-topic-preview" className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
          <span className="mr-1.5 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700">{topicPreview.kind}</span>
          <span className="text-foreground">{topicPreview.text}</span>
        </div>
      )}
      {round.status === 'pending' && (
        <PendingSection round={round} viewerId={viewerId} busy={handlers.busy} declineOpen={declineOpen} onCloseDecline={onCloseDecline} nameOf={nameOf} onAccept={handlers.onAccept} onDecline={handlers.onDecline} />
      )}
      {round.status === 'active' && !revealed && (
        <ActivePreRevealSection round={round} viewerId={viewerId} busy={handlers.busy} nameOf={nameOf} onSubmitRating={handlers.onSubmitRating} />
      )}
      {showPostReveal && (
        <PostRevealLiveSliders round={round} check1={check1} checks={checks} viewerId={viewerId} nameOf={nameOf} onQueueSlider={onQueueSlider} onCommitSlider={handlers.onCommitSlider} onEnd={handlers.onEndOrCancel} />
      )}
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
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <RoundHeader canEndOrCancel={false} topRightLabel="" busy={null} onBackToChat={onBackToChat} onEndOrCancel={() => {}} onClose={onClose} />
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
          <Button type="button" variant="ghost" size="sm" className="border border-blue-600 text-blue-600 hover:bg-blue-50" onClick={() => void standalone.retry()}>Try again</Button>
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
  const canEndOrCancel = canViewerEndRound(round, viewerId, Boolean(liveGame?.isHost), revealed);

  return (
    <div data-testid="listening-round-thread" data-round-status={round.status} data-viewer-role={isInRoundPair(round, viewerId) ? 'pair' : 'watcher'} className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <RoundHeader
        canEndOrCancel={canEndOrCancel}
        topRightLabel={revealed ? LISTENING_GAME_UI.endShort : LISTENING_GAME_UI.cancel}
        busy={handlers.busy}
        onBackToChat={onBackToChat}
        onEndOrCancel={handlers.onEndOrCancel}
        onClose={onClose}
      />
      <RoundBodyContent
        round={round}
        check1={check1}
        checks={checks}
        revealed={revealed}
        viewerId={viewerId}
        nameOf={nameOf}
        handlers={handlers}
        declineOpen={Boolean(liveGame?.declineFormOpen)}
        declineReason={declineReason}
        onCloseDecline={() => liveGame?.closeDeclineForm()}
        onQueueSlider={(v) => liveGame?.queueSliderValue(round.id, v)}
        topicPreview={topicPreview}
      />
    </div>
  );
}
