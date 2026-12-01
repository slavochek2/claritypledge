/**
 * @file ListeningRoundThreadView.tsx
 * @description P1725: the listening round thread body inside ThreadPanel (works both in the
 * meeting's chat panel/mobile bottom drawer during the call and in the event chat afterward).
 * Watchers can open and watch everything, and see ZERO buttons (AC #12).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/app/pages/chat/chat-kit';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import {
  acceptListeningRound,
  askAgainListeningRound,
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  getListeningRoundByRoot,
  isHiddenTabDeferredError,
  isInRoundPair,
  mergeListeningRound,
  onListeningCheck,
  onListeningRound,
  submitListeningRating,
  upsertListeningCheck,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { useListeningGameContext } from './ListeningGameContext';

interface Props {
  conversationId: string;
  rootId: string;
  viewerId: string;
  authors: Record<string, ChatAuthor>;
}

function ScoreDots({ label, rating }: { label: string; rating: number }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="min-w-0 truncate font-medium text-foreground">{label}</span>
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex items-center gap-0.5" aria-hidden="true">
          {Array.from({ length: 10 }, (_, idx) => (
            <span key={idx} className={idx < rating ? 'h-2 w-2 rounded-full bg-blue-600' : 'h-2 w-2 rounded-full bg-muted'} />
          ))}
        </div>
        <span className="w-5 text-right font-semibold tabular-nums text-foreground">{rating}</span>
      </div>
    </div>
  );
}

function RevealedCheckCard({ check, nameOf }: { check: ListeningCheck; nameOf: (id: string) => string }) {
  if (
    check.revealedAt === null ||
    check.speakerRating === null ||
    check.listenerRating === null ||
    check.verifiedUnderstanding === null ||
    check.ratingGap === null
  ) {
    return null;
  }
  return (
    <div data-testid={`listening-check-revealed-${check.checkIndex}`} className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-3">
      <p className="text-xs font-semibold text-foreground">{LISTENING_GAME_UI.checkLabel(check.checkIndex)}</p>
      <div className="space-y-1.5">
        <ScoreDots label={`${nameOf(check.speakerId)} (speaker)`} rating={check.speakerRating} />
        <ScoreDots label={`${nameOf(check.listenerId)} (listener)`} rating={check.listenerRating} />
      </div>
      <p data-testid="listening-verified-line" className="rounded-md bg-blue-100/80 px-2.5 py-1.5 text-xs font-semibold text-blue-800">
        {LISTENING_GAME_UI.verifiedResult(check.verifiedUnderstanding, check.ratingGap, check.speakerRating, check.listenerRating)}
      </p>
    </div>
  );
}

function PendingRoundCard({
  round,
  viewerId,
  busy,
  nameOf,
  onAccept,
  onDecline,
  onCancel,
}: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onAccept: () => void;
  onDecline: (reason: string) => void;
  onCancel: () => void;
}) {
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const isStarter = round.starterId === viewerId;
  const isPartner = round.partnerId === viewerId;
  const partnerRole = round.speakerId === round.partnerId ? 'speaker' : 'listener';
  return (
    <div data-testid="listening-round-request" className="space-y-3 rounded-lg border p-3">
      <p className="text-sm text-foreground">
        {isPartner
          ? LISTENING_GAME_UI.requestPrompt(nameOf(round.starterId), partnerRole)
          : LISTENING_GAME_UI.waitingForPartner(nameOf(round.partnerId))}
      </p>
      {isPartner && !declineOpen && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" className="min-h-10 sm:flex-1" disabled={busy !== null} data-testid="listening-accept-button" onClick={onAccept}>
            {LISTENING_GAME_UI.accept}
          </Button>
          <Button type="button" variant="outline" className="min-h-10 sm:flex-1" disabled={busy !== null} data-testid="listening-decline-open-button" onClick={() => setDeclineOpen(true)}>
            {LISTENING_GAME_UI.decline}
          </Button>
        </div>
      )}
      {isPartner && declineOpen && (
        <div className="space-y-2" data-testid="listening-decline-form">
          <label htmlFor="lg-decline-reason" className="block text-xs font-medium text-foreground">
            {LISTENING_GAME_UI.declineReasonLabel}
          </label>
          <textarea
            id="lg-decline-reason"
            data-testid="listening-decline-reason-input"
            rows={2}
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            placeholder={LISTENING_GAME_UI.declineReasonPlaceholder}
            className="w-full rounded-md border bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
          />
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="min-h-10" onClick={() => { setDeclineOpen(false); setDeclineReason(''); }}>
              Back
            </Button>
            <Button
              type="button"
              className="min-h-10 flex-1"
              disabled={busy !== null || declineReason.trim().length === 0}
              data-testid="listening-decline-submit-button"
              onClick={() => onDecline(declineReason)}
            >
              {LISTENING_GAME_UI.decline}
            </Button>
          </div>
        </div>
      )}
      {isStarter && (
        <Button type="button" variant="ghost" className="min-h-10 w-full" disabled={busy !== null} data-testid="listening-cancel-request-button" onClick={onCancel}>
          {LISTENING_GAME_UI.cancelRequest}
        </Button>
      )}
    </div>
  );
}

function ActiveCheckCard({
  check,
  viewerId,
  isPair,
  busy,
  nameOf,
  onSubmit,
}: {
  check: ListeningCheck;
  viewerId: string;
  isPair: boolean;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmit: (checkIndex: number, rating: number) => void;
}) {
  if (!isPair) {
    return (
      <div data-testid={`listening-check-pending-${check.checkIndex}`} className="space-y-3 rounded-lg border p-3">
        <div className="space-y-1.5 text-xs" data-testid="listening-watcher-pending">
          <p className="font-semibold text-foreground">{LISTENING_GAME_UI.checkLabel(check.checkIndex)}</p>
          <p className="text-muted-foreground">
            {nameOf(check.speakerId)}:{' '}
            <span className="font-medium text-foreground">
              {check.speakerAnswered ? LISTENING_GAME_UI.answeredHidden : LISTENING_GAME_UI.answeringNow}
            </span>
          </p>
          <p className="text-muted-foreground">
            {nameOf(check.listenerId)}:{' '}
            <span className="font-medium text-foreground">
              {check.listenerAnswered ? LISTENING_GAME_UI.answeredHidden : LISTENING_GAME_UI.answeringNow}
            </span>
          </p>
        </div>
      </div>
    );
  }
  const viewerIsCheckSpeaker = check.speakerId === viewerId;
  const viewerAnswered = viewerIsCheckSpeaker ? check.speakerAnswered : check.listenerAnswered;
  const otherId = viewerIsCheckSpeaker ? check.listenerId : check.speakerId;
  const question = viewerIsCheckSpeaker
    ? LISTENING_GAME_UI.speakerQuestion(nameOf(check.listenerId))
    : LISTENING_GAME_UI.listenerQuestion(nameOf(check.speakerId));
  return (
    <div data-testid={`listening-check-pending-${check.checkIndex}`} className="space-y-3 rounded-lg border p-3">
      {viewerAnswered ? (
        <div className="space-y-2 text-center" data-testid="listening-answered-hidden">
          <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800">
            {LISTENING_GAME_UI.answeredHidden}
          </span>
          <p className="text-xs text-muted-foreground">{LISTENING_GAME_UI.waitingForOtherAnswer(nameOf(otherId))}</p>
        </div>
      ) : (
        <ComprehensionRatingCard
          question={question}
          onSelect={(val) => onSubmit(check.checkIndex, val)}
          submitLabel={LISTENING_GAME_UI.submitRating}
          disabled={busy !== null}
          wrapScale
          hideSubmitUntilSelected
          ctaClassName="min-h-11 w-full max-w-[200px] mt-2"
          className="p-0 shadow-none"
          questionClassName="text-sm font-semibold text-foreground"
        />
      )}
    </div>
  );
}

function RoundTerminalNotice({ round, nameOf }: { round: ListeningRound; nameOf: (id: string) => string }) {
  if (round.status === 'ended') {
    return (
      <p data-testid="listening-ended-notice" className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        {LISTENING_GAME_UI.endedNotice(round.endedBy ? nameOf(round.endedBy) : null)}
      </p>
    );
  }
  if (round.status === 'declined') {
    return (
      <p data-testid="listening-declined-notice" className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        {LISTENING_GAME_UI.declinedNotice(nameOf(round.partnerId), round.declineReason ?? '')}
      </p>
    );
  }
  if (round.status === 'cancelled') {
    return (
      <p data-testid="listening-cancelled-notice" className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        {LISTENING_GAME_UI.cancelledNotice}
      </p>
    );
  }
  return null;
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
    if (isTabHidden()) {
      staleWhileHiddenRef.current = true;
      return;
    }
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
      if (isHiddenTabDeferredError(err)) {
        staleWhileHiddenRef.current = true;
      } else {
        console.error('[listening-round-thread] load failed:', err);
        setFailed(true);
      }
    } finally {
      setLoading(false);
    }
  }, [conversationId, rootId]);

  useEffect(() => {
    if (hasLiveRound) {
      setLoading(false);
      setFailed(false);
      return;
    }
    void load();
    const onVisibility = () => {
      if (!isTabHidden() && staleWhileHiddenRef.current) void load();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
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
    return () => {
      unsubRound();
      unsubCheck();
    };
  }, [hasLiveRound, conversationId, rootId]);

  return { fetchedRound, setFetchedRound, fetchedChecks, setFetchedChecks, loading, failed, retry: load };
}

function useRoundThreadActions(
  round: ListeningRound | null,
  liveGame: ReturnType<typeof useListeningGameContext> extends infer T ? (T extends { game: infer G } ? G : null) : null,
  setFetchedRound: React.Dispatch<React.SetStateAction<ListeningRound | null>>,
  setFetchedChecks: React.Dispatch<React.SetStateAction<ListeningCheck[]>>,
) {
  const [localBusy, setLocalBusy] = useState<string | null>(null);
  const runDirect = async (key: string, fn: () => Promise<void>) => {
    setLocalBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error((err instanceof Error ? err.message : 'Action failed').replace(/^listening_game:\s*/i, ''));
    } finally {
      setLocalBusy(null);
    }
  };
  const roundId = round?.id ?? '';
  return {
    busy: liveGame?.busyAction ?? localBusy,
    onAccept: () => (liveGame ? void liveGame.accept(roundId) : void runDirect('accept', async () => {
      const res = await acceptListeningRound(roundId);
      setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, res.round));
      setFetchedChecks((prev) => upsertListeningCheck(prev, res.check));
    })),
    onDecline: (reason: string) => {
      const trimmed = reason.trim();
      if (!trimmed) return void toast.error('Please enter a brief reason to decline.');
      if (liveGame) return void liveGame.decline(roundId, trimmed);
      void runDirect('decline', async () => {
        const updated = await declineListeningRound(roundId, trimmed);
        setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
      });
    },
    onCancel: () => (liveGame ? void liveGame.cancelPending(roundId) : void runDirect('cancel', async () => {
      const updated = await cancelListeningRound(roundId);
      setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
    })),
    onSubmitRating: (checkIndex: number, rating: number) => (liveGame ? void liveGame.submitRating(roundId, checkIndex, rating) : void runDirect(`rate:${checkIndex}`, async () => {
      const updated = await submitListeningRating(roundId, checkIndex, rating);
      setFetchedChecks((prev) => upsertListeningCheck(prev, updated));
    })),
    onAskAgain: () => (liveGame ? void liveGame.askAgain(roundId) : void runDirect('ask-again', async () => {
      const res = await askAgainListeningRound(roundId);
      setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, res.round));
      setFetchedChecks((prev) => upsertListeningCheck(prev, res.check));
    })),
    onEnd: () => (liveGame ? void liveGame.endRound(roundId) : void runDirect('end', async () => {
      const updated = await endListeningRound(roundId);
      setFetchedRound((prev) => mergeListeningRound(prev ?? undefined, updated));
    })),
  };
}

function ListeningRoundThreadBody({
  round,
  checks,
  viewerId,
  authors,
  actions,
}: {
  round: ListeningRound;
  checks: ListeningCheck[];
  viewerId: string;
  authors: Record<string, ChatAuthor>;
  actions: ReturnType<typeof useRoundThreadActions>;
}) {
  const nameOf = (id: string) => authors[id]?.name || 'Participant';
  const isPair = isInRoundPair(round, viewerId);
  const latestCheck = checks.length > 0 ? checks[checks.length - 1] : null;
  const revealedChecks = checks.filter((c) => c.revealedAt !== null);
  const pendingCheck = latestCheck && latestCheck.revealedAt === null ? latestCheck : null;
  return (
    <div
      data-testid="listening-round-thread"
      data-round-status={round.status}
      data-viewer-role={isPair ? 'pair' : 'watcher'}
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2.5 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-3"
    >
      <div className="rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs">
        <p className="break-words font-semibold text-foreground">{LISTENING_GAME_UI.mainChatLine(nameOf(round.starterId), nameOf(round.partnerId))}</p>
        <p className="break-words text-muted-foreground">
          Speaker: <span className="font-medium text-foreground">{nameOf(round.speakerId)}</span> · Listener:{' '}
          <span className="font-medium text-foreground">{nameOf(round.listenerId)}</span>
          {round.paused && round.status === 'active' ? ` · ${LISTENING_GAME_UI.gamePaused}` : ''}
        </p>
      </div>
      {round.status === 'pending' && (
        <PendingRoundCard round={round} viewerId={viewerId} busy={actions.busy} nameOf={nameOf} onAccept={actions.onAccept} onDecline={actions.onDecline} onCancel={actions.onCancel} />
      )}
      {round.status === 'active' && pendingCheck && (
        <ActiveCheckCard check={pendingCheck} viewerId={viewerId} isPair={isPair} busy={actions.busy} nameOf={nameOf} onSubmit={actions.onSubmitRating} />
      )}
      {revealedChecks.length > 0 && (
        <div className="space-y-2" data-testid="listening-round-history">
          {revealedChecks.map((check) => <RevealedCheckCard key={check.id} check={check} nameOf={nameOf} />)}
        </div>
      )}
      {round.status === 'active' && isPair && (
        <div className="mt-auto flex flex-col gap-2 border-t pt-3" data-testid="listening-pair-actions">
          {!pendingCheck && (
            <Button type="button" className="min-h-10 w-full" disabled={actions.busy !== null} data-testid="listening-ask-again-button" onClick={actions.onAskAgain}>
              {LISTENING_GAME_UI.askAgain}
            </Button>
          )}
          <Button type="button" variant="outline" className="min-h-10 w-full" disabled={actions.busy !== null} data-testid="listening-end-round-button" onClick={actions.onEnd}>
            {LISTENING_GAME_UI.endRound}
          </Button>
        </div>
      )}
      <RoundTerminalNotice round={round} nameOf={nameOf} />
    </div>
  );
}

export function ListeningRoundThreadView({ conversationId, rootId, viewerId, authors }: Props) {
  const liveGame = useListeningGameContext()?.game ?? null;
  const liveRound = liveGame?.rounds.find((r) => r.threadRootId === rootId) ?? null;
  const { fetchedRound, setFetchedRound, fetchedChecks, setFetchedChecks, loading, failed, retry } =
    useStandaloneListeningRound(conversationId, rootId, Boolean(liveRound));
  const round = liveRound ?? fetchedRound;
  const checks = liveRound ? liveGame?.checksByRound.get(liveRound.id) ?? fetchedChecks : fetchedChecks;
  const actions = useRoundThreadActions(round, liveGame, setFetchedRound, setFetchedChecks);

  if (loading && !round) {
    return (
      <div className="space-y-3 p-3" data-testid="listening-thread-loading" aria-busy="true">
        <Skeleton className="h-14 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    );
  }
  if (failed && !round) {
    return (
      <div className="p-3" data-testid="listening-thread-error">
        <InlineError what="this listening round" onRetry={() => void retry()} />
      </div>
    );
  }
  if (!round) {
    return <div className="p-4 text-sm text-muted-foreground" data-testid="listening-thread-empty">Listening round details are not available.</div>;
  }
  return <ListeningRoundThreadBody round={round} checks={checks} viewerId={viewerId} authors={authors} actions={actions} />;
}
