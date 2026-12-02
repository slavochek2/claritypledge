/**
 * @file ListeningRoundSections.tsx
 * @description P1725 (2026-12-02 redesign): modular mini-/live body sections extracted from
 * ListeningRoundThreadView.tsx (PendingSection, ActivePreRevealSection, PostRevealLiveSliders).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { JourneyToUnderstanding } from '@/app/components/partners/live-mode-view';
import { SliderTrack } from '@/app/components/partners/slider-track';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';
import { getFirstName } from '@/app/components/partners/shared';
import { isInRoundPair, type ListeningCheck, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function ScoreBarRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="min-w-0 truncate text-foreground">{label}</span>
      <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
        <span className="inline-flex gap-0.5" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => (
            <span
              key={i}
              className={`h-2 w-2 rounded-full ${i < value ? 'bg-blue-600' : 'bg-muted-foreground/25'}`}
            />
          ))}
        </span>
        <span className="w-5 text-right font-semibold text-foreground">{value}</span>
      </span>
    </div>
  );
}

export function PendingSection({
  round, viewerId, busy, declineOpen, onCloseDecline, nameOf, onAccept, onDecline,
}: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  declineOpen: boolean;
  onCloseDecline: () => void;
  nameOf: (id: string) => string;
  onAccept: () => void;
  onDecline: (reason: string) => void;
}) {
  const [showReason, setShowReason] = useState(declineOpen);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (declineOpen) setShowReason(true);
  }, [declineOpen]);

  if (round.partnerId !== viewerId) {
    return (
      <div className="rounded-xl border bg-white p-4 text-center shadow-sm" data-testid="listening-pending-waiting">
        <p className="text-sm text-muted-foreground">
          {round.speakerId === viewerId
            ? LISTENING_GAME_UI.waitingForAccept(nameOf(round.partnerId))
            : `${nameOf(round.speakerId)} asked ${nameOf(round.partnerId)} to listen`}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border bg-white p-4 shadow-sm" data-testid="listening-pending-partner">
      <p className="text-sm font-medium text-foreground">
        {LISTENING_GAME_UI.requestPrompt(nameOf(round.speakerId))}
      </p>
      {!showReason ? (
        <div className="flex gap-2">
          <Button type="button" className="min-h-11 flex-1" disabled={busy !== null} data-testid="listening-accept-button" onClick={onAccept}>
            {LISTENING_GAME_UI.accept}
          </Button>
          <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={busy !== null} data-testid="listening-decline-open" onClick={() => setShowReason(true)}>
            {LISTENING_GAME_UI.decline}
          </Button>
        </div>
      ) : (
        <div className="space-y-2" data-testid="listening-decline-form">
          <label htmlFor="lg-decline-reason" className="block text-xs font-medium text-foreground">
            {LISTENING_GAME_UI.declineReasonLabel}
          </label>
          <textarea
            id="lg-decline-reason"
            data-testid="listening-decline-reason-input"
            rows={2}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={LISTENING_GAME_UI.declineReasonPlaceholder}
            className="w-full rounded-md border bg-background px-2.5 py-2 text-base md:text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="min-h-10 flex-1 text-muted-foreground hover:bg-muted" disabled={busy !== null} onClick={() => { setShowReason(false); onCloseDecline(); }}>
              {LISTENING_GAME_UI.cancel}
            </Button>
            <Button type="button" className="min-h-10 flex-1" disabled={busy !== null || reason.trim().length === 0} data-testid="listening-decline-submit" onClick={() => onDecline(reason)}>
              {LISTENING_GAME_UI.decline}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ActivePreRevealSection({
  round, viewerId, busy, nameOf, onSubmitRating,
}: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmitRating: (rating: number) => void;
}) {
  if (round.listenerId === viewerId) {
    return (
      <div className="mt-auto" data-testid="listening-listener-rating-card">
        <ComprehensionRatingCard
          key={`${round.id}:check1`}
          question={LISTENING_GAME_UI.listenerQuestion(nameOf(round.speakerId), Boolean(round.pointId))}
          onSelect={onSubmitRating}
          disabled={busy !== null}
          submitLabel={LISTENING_GAME_UI.submitRating}
          wrapScale
          hideSubmitUntilSelected
          className="border p-4 shadow-sm"
          questionClassName="text-sm font-semibold leading-snug text-foreground text-left"
        />
      </div>
    );
  }
  return (
    <div className="space-y-1.5 rounded-xl border bg-white p-4 text-center shadow-sm" data-testid="listening-waiting-reveal">
      {round.speakerId === viewerId && (
        <p className="text-xs font-medium text-blue-700" data-testid="listening-answered-hidden">
          {LISTENING_GAME_UI.answeredHidden}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {LISTENING_GAME_UI.waitingForListenerRating(nameOf(round.listenerId))}
      </p>
    </div>
  );
}

function JourneyHeaderCard({
  isPair, isSpeaker, check1, speakerName, listenerName, partnerName,
}: {
  isPair: boolean;
  isSpeaker: boolean;
  check1: ListeningCheck;
  speakerName: string;
  listenerName: string;
  partnerName: string;
}) {
  return (
    <div data-testid="listening-journey-section">
      {isPair ? (
        <JourneyToUnderstanding
          checkerRating={check1.speakerRating ?? undefined}
          responderRating={check1.listenerRating ?? undefined}
          explainBackRatings={[]}
          isChecker={isSpeaker}
          displayPartnerName={getFirstName(partnerName)}
          checkerName={getFirstName(speakerName)}
          hideUntilBothSubmitted={false}
          compact
          className="w-full"
        />
      ) : (
        <div className="space-y-2 rounded-xl border bg-white p-3.5 shadow-sm" data-testid="listening-watcher-journey">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Initial check</p>
          <ScoreBarRow label={`${speakerName} (speaker)`} value={check1.speakerRating ?? 0} />
          <ScoreBarRow label={`${listenerName} (listener)`} value={check1.listenerRating ?? 0} />
        </div>
      )}
    </div>
  );
}

export function PostRevealLiveSliders({
  round, check1, checks = [], viewerId, nameOf, onQueueSlider, onCommitSlider, onEnd,
}: {
  round: ListeningRound;
  check1: ListeningCheck;
  checks?: readonly ListeningCheck[];
  viewerId: string;
  nameOf: (id: string) => string;
  onQueueSlider: (value: number) => void;
  onCommitSlider: (value: number) => void;
  onEnd: () => void;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  const speakerName = nameOf(round.speakerId);
  const listenerName = nameOf(round.listenerId);
  const partnerName = isSpeaker ? listenerName : speakerName;
  const { serverSp, serverLi, serverMine, serverOther } = resolveServerScores(round, check1, checks, isSpeaker);

  const [localSlider, setLocalSlider] = useState(serverMine);
  const lastServerRef = useRef(serverMine);
  useEffect(() => {
    if (serverMine !== lastServerRef.current) {
      lastServerRef.current = serverMine;
      setLocalSlider(serverMine);
    }
  }, [serverMine]);

  const isLivePair = round.status === 'active' && isPair;
  const effectiveSp = isLivePair && isSpeaker ? localSlider : serverSp;
  const effectiveLi = isLivePair && !isSpeaker ? localSlider : serverLi;
  const showCelebration = effectiveSp === 10 && effectiveLi === 10 && isLivePair;
  const reachedOnInitialCheck = check1.speakerRating === 10 && check1.listenerRating === 10;
  const check1Rounds = useMemo(
    () => (reachedOnInitialCheck ? [] : [{ label: '1', listenerConfidence: check1.listenerRating ?? 0, speakerBelief: check1.speakerRating ?? 0 }]),
    [reachedOnInitialCheck, check1.listenerRating, check1.speakerRating],
  );
  const extraChecks = useMemo(
    () => checks.filter((c) => c.checkIndex > 1 && c.revealedAt !== null),
    [checks],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {!showCelebration && (
        <JourneyHeaderCard
          isPair={isPair}
          isSpeaker={isSpeaker}
          check1={check1}
          speakerName={speakerName}
          listenerName={listenerName}
          partnerName={partnerName}
        />
      )}

      <LegacyExtraChecksCard checks={extraChecks} nameOf={nameOf} />

      {showCelebration && (
        <div className="rounded-xl border border-green-200 bg-white shadow-sm" data-testid="listening-verified-10">
          <FreeModeSuccess
            partnerName={getFirstName(partnerName)}
            isChecker={isSpeaker}
            rounds={check1Rounds}
            onContinue={onEnd}
            continueLabel={LISTENING_GAME_UI.endRound}
            finalListenerConfidence={effectiveLi}
            finalSpeakerBelief={effectiveSp}
          />
        </div>
      )}

      <SliderBottomPanel
        isLivePair={isLivePair}
        isEnded={round.status === 'ended'}
        isSpeaker={isSpeaker}
        partnerName={partnerName}
        speakerName={speakerName}
        listenerName={listenerName}
        serverOther={serverOther}
        localSlider={localSlider}
        effectiveSp={effectiveSp}
        effectiveLi={effectiveLi}
        onLocalChange={(val) => { setLocalSlider(val); onQueueSlider(val); }}
        onCommitSlider={onCommitSlider}
      />
    </div>
  );
}

function LegacyExtraChecksCard({
  checks,
  nameOf,
}: {
  checks: readonly ListeningCheck[];
  nameOf: (id: string) => string;
}) {
  if (checks.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border bg-white p-3.5 shadow-sm" data-testid="listening-legacy-checks">
      {checks.map((c) => (
        <div key={c.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Check {c.checkIndex}</p>
          <ScoreBarRow label={`${nameOf(c.speakerId)} (speaker)`} value={c.speakerRating ?? 0} />
          <ScoreBarRow label={`${nameOf(c.listenerId)} (listener)`} value={c.listenerRating ?? 0} />
        </div>
      ))}
    </div>
  );
}

function SliderBottomPanel(props: {
  isLivePair: boolean;
  isEnded: boolean;
  isSpeaker: boolean;
  partnerName: string;
  speakerName: string;
  listenerName: string;
  serverOther: number;
  localSlider: number;
  effectiveSp: number;
  effectiveLi: number;
  onLocalChange: (val: number) => void;
  onCommitSlider: (val: number) => void;
}) {
  if (!props.isLivePair) {
    return (
      <div data-testid="listening-readonly-sliders" className="space-y-2 rounded-xl border bg-white p-3.5 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {props.isEnded ? 'Final understanding' : LISTENING_GAME_UI.watcherSliderHeading}
        </p>
        <ScoreBarRow label={props.speakerName} value={props.effectiveSp} />
        <ScoreBarRow label={props.listenerName} value={props.effectiveLi} />
      </div>
    );
  }
  return (
    <div data-testid="listening-live-sliders" className="mt-auto space-y-3 rounded-xl border bg-white p-4 shadow-sm">
      <div className="space-y-1.5 border-b pb-2.5">
        <p className="text-xs font-medium text-muted-foreground">
          {LISTENING_GAME_UI.partnerSliderLabel(props.isSpeaker, getFirstName(props.partnerName))}
        </p>
        <ScoreBarRow label={getFirstName(props.partnerName)} value={props.serverOther} />
      </div>
      <div className="space-y-1">
        <p className="text-xs font-semibold text-foreground">
          {LISTENING_GAME_UI.yourSliderLabel(props.isSpeaker, getFirstName(props.partnerName))}
        </p>
        <SliderTrack
          value={props.localSlider}
          onChange={props.onLocalChange}
          onDebouncedChange={props.onCommitSlider}
          debounceMs={300}
          ariaLabel="Live understanding slider"
        />
      </div>
    </div>
  );
}

function resolveServerScores(
  round: ListeningRound,
  check1: ListeningCheck,
  checks: readonly ListeningCheck[],
  isSpeaker: boolean,
) {
  const revealedChecks = checks.filter((c) => c.revealedAt !== null);
  const lastRevealed = revealedChecks[revealedChecks.length - 1] ?? check1;
  const lastForSpeaker =
    lastRevealed.speakerId === round.speakerId ? lastRevealed.speakerRating
      : lastRevealed.listenerId === round.speakerId ? lastRevealed.listenerRating
        : lastRevealed.speakerRating;
  const lastForListener =
    lastRevealed.listenerId === round.listenerId ? lastRevealed.listenerRating
      : lastRevealed.speakerId === round.listenerId ? lastRevealed.speakerRating
        : lastRevealed.listenerRating;
  const serverSp = round.speakerSlider ?? lastForSpeaker ?? check1.speakerRating ?? 0;
  const serverLi = round.listenerSlider ?? lastForListener ?? check1.listenerRating ?? 0;
  return {
    serverSp,
    serverLi,
    serverMine: isSpeaker ? serverSp : serverLi,
    serverOther: isSpeaker ? serverLi : serverSp,
  };
}
