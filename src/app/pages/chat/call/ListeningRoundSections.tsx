/**
 * @file ListeningRoundSections.tsx
 * @description P1725 (UAT round 2): the listening-round panel body, built like /live's free mode:
 * - one "journey to understanding" card at the top: a line per person, black dots where they started and
 *   blue ones as either slider moves, then the shared understanding under it (founder, P1767);
 * - only your own slider at the bottom; at 10 & 10 it gives way to the success view with
 *   an Adjust link (P1767: End round is in the panel's header, in every state);
 * - while waiting, the Speaker's Cancel sits right under the waiting line; the Listener's
 *   request reads "pull your card up" with a small Not now.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { SliderTrack } from '@/app/components/partners/slider-track';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';
import { getFirstName } from '@/app/components/partners/shared';
import { cn } from '@/lib/utils';
import { profilePath } from '@/lib/profile-path';
import { isInRoundPair, type ListeningCheck, type ListeningRound } from '@/app/data/call-listening-game';
import { SharedUnderstandingInfo } from './SharedUnderstandingInfo';
import { RoundBadgeOutcome } from './RoundBadgeOutcome';
import { useRoundBadge } from './use-round-badge';
import { TOPIC_OPEN_FULL } from './round-topics';
import { LISTENING_GAME_UI, questionClass, roundTopicKind, type RoundTopicKind } from './call-listening-copy';

/** Ten dots: black to where the person started, blue what they gained since, hollow what they lost (founder, P1767). */
function DotBar({ start, now }: { start: number; now: number }) {
  return (
    <span className="inline-flex shrink-0 gap-px text-[10px] tracking-tight sm:text-xs" aria-hidden="true" data-testid="journey-dots">
      {Array.from({ length: 10 }, (_, i) => {
        if (i < Math.min(start, now)) return <span key={i} className="text-foreground">●</span>;
        if (i < now) return <span key={i} className="text-blue-500">●</span>;
        return <span key={i} className={i < start ? 'text-foreground' : 'text-gray-300'}>{i < start ? '○' : '●'}</span>;
      })}
    </span>
  );
}

/** One person on one line: their label and the dots. P1783: no numbers on screen; a screen reader hears them. */
function JourneyRow({ label, start, now, strong }: { label: string; start: number; now: number; strong?: boolean }) {
  return (
    <div role="img" aria-label={LISTENING_GAME_UI.journeyRowName(label, start, now)} className="flex items-center gap-2 text-sm" data-testid="journey-row">
      <span aria-hidden="true" className={cn('min-w-0 flex-1 truncate', strong ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{label}</span>
      <DotBar start={start} now={now} />
    </div>
  );
}

type Viewer = 'speaker' | 'listener' | 'watcher';

function journeyLabels(viewer: Viewer, speakerName: string, listenerName: string) {
  const sp = getFirstName(speakerName);
  const li = getFirstName(listenerName);
  if (viewer === 'speaker') return { heading: <>{li}&apos;s journey to <span className="font-semibold text-foreground">understand you</span></>, confidence: `${li}'s belief`, belief: 'Your belief' };
  if (viewer === 'listener') return { heading: <>Your journey to <span className="font-semibold text-foreground">understand {sp}</span></>, confidence: 'Your belief', belief: `${sp}'s belief` };
  return { heading: <>{li}&apos;s journey to <span className="font-semibold text-foreground">understand {sp}</span></>, confidence: `${li}'s belief`, belief: `${sp}'s belief` };
}

/** The lower of the two numbers: what the pair is trying to raise (founder, P1767). */
function SharedUnderstanding({ value }: { value: number }) {
  return (
    <div data-testid="listening-shared-understanding" className="max-[340px]:[@media(max-height:700px)]:order-first mt-1.5 flex items-center justify-between gap-2 border-t border-border pt-1 sm:mt-2 sm:pt-1.5 max-sm:[@media(max-height:700px)]:mt-0 max-sm:[@media(max-height:700px)]:border-t-0 max-sm:[@media(max-height:700px)]:pt-0">
      <span className="inline-flex items-center gap-0.5 text-sm font-semibold text-foreground">
        {LISTENING_GAME_UI.sharedUnderstanding}
        <SharedUnderstandingInfo />
      </span>
      <span className="text-2xl font-bold tabular-nums leading-7 text-blue-700 max-sm:[@media(max-height:700px)]:text-xl max-sm:[@media(max-height:700px)]:leading-6">
        {value}<span className="text-base font-medium text-muted-foreground">/10</span>
      </span>
    </div>
  );
}

/** The journey (a line each, from the starting number to the live one), and under it what the pair has reached. */
export function RoundJourneyCard({ viewer, speakerName, listenerName, check1, liveBelief, liveConfidence }: {
  viewer: Viewer;
  speakerName: string;
  listenerName: string;
  check1: ListeningCheck;
  liveBelief: number;
  liveConfidence: number;
}) {
  const labels = journeyLabels(viewer, speakerName, listenerName);
  return (
    <div data-testid="listening-journey-section" className="flex flex-col rounded-lg border border-border bg-muted/50 px-4 py-2.5 text-left max-sm:py-1.5 max-sm:[@media(max-height:700px)]:px-3 max-sm:[@media(max-height:700px)]:py-0.5">
      <p className="mb-1.5 text-center text-sm text-muted-foreground max-sm:hidden">{labels.heading}</p>
      <div className="space-y-1 max-sm:space-y-0.5 [@media(max-height:700px)]:space-y-0">
        <JourneyRow label={labels.confidence} start={check1.listenerRating ?? 0} now={liveConfidence} strong={viewer === 'listener'} />
        <JourneyRow label={labels.belief} start={check1.speakerRating ?? 0} now={liveBelief} strong={viewer !== 'listener'} />
      </div>
      <SharedUnderstanding value={Math.min(liveBelief, liveConfidence)} />
    </div>
  );
}

function WaitingCard({ testId, children, onCancel, cancelBusy }: { testId: string; children: ReactNode; onCancel?: () => void; cancelBusy?: boolean }) {
  return (
    <div className="space-y-3 rounded-xl border bg-white p-4 text-center shadow-sm" data-testid={testId}>
      {children}
      {onCancel && (
        // Design system rule 3: backing out is a ghost action, muted, right under the waiting line.
        <Button type="button" variant="ghost" className="min-h-10 text-muted-foreground" disabled={cancelBusy} data-testid="listening-waiting-cancel" onClick={onCancel}>
          {LISTENING_GAME_UI.cancel}
        </Button>
      )}
    </div>
  );
}

export function PendingSection({ round, viewerId, busy, nameOf, onCancel, onNotNow, inCall = true }: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onCancel: () => void;
  onNotNow: () => void;
  /** False outside the expanded call: no card on screen to pull, so the ask says where it is. */
  inCall?: boolean;
}) {
  if (round.partnerId === viewerId) {
    const ask = inCall ? LISTENING_GAME_UI.waitingAsListener : LISTENING_GAME_UI.waitingAsListenerOutsideCall;
    return (
      <WaitingCard testId="listening-pending-partner">
        <p className="text-sm font-medium text-foreground">{ask(nameOf(round.speakerId))}</p>
        <button
          type="button"
          data-testid="listening-not-now"
          disabled={busy !== null}
          onClick={onNotNow}
          className="min-h-10 rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
        >
          {LISTENING_GAME_UI.notNow}
        </button>
      </WaitingCard>
    );
  }
  const isSpeaker = round.speakerId === viewerId;
  return (
    <WaitingCard testId="listening-pending-waiting" onCancel={isSpeaker ? onCancel : undefined} cancelBusy={busy !== null}>
      <p className="text-sm text-muted-foreground">
        {isSpeaker ? LISTENING_GAME_UI.waitingForPullUp(nameOf(round.partnerId)) : `${nameOf(round.speakerId)} asked ${nameOf(round.partnerId)} to listen`}
      </p>
    </WaitingCard>
  );
}

export function ActivePreRevealSection({ round, viewerId, busy, nameOf, onSubmitRating }: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmitRating: (rating: number) => void;
}) {
  if (round.listenerId === viewerId) {
    return (
      <div data-testid="listening-listener-rating-card">
        <ComprehensionRatingCard
          key={`${round.id}:check1`}
          question={LISTENING_GAME_UI.listenerQuestion(nameOf(round.speakerId), roundTopicKind(round.pointId, round.storyId))}
          onSelect={onSubmitRating}
          disabled={busy !== null}
          submitLabel={LISTENING_GAME_UI.submitRating}
          emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
          scale="slider"
          className={cn('border p-4 shadow-sm [@media(max-height:700px)]:space-y-2 [@media(max-height:700px)]:p-2 max-[340px]:[@media(max-height:700px)]:[&_div.text-muted-foreground]:hidden max-[340px]:[@media(max-height:700px)]:[&_.border-t]:pt-0', roundTopicKind(round.pointId, round.storyId) && '[@media(max-height:700px)]:[&_div.text-muted-foreground]:hidden [@media(max-height:700px)]:[&_.border-t]:pt-0')}
          questionClassName={questionClass(roundTopicKind(round.pointId, round.storyId))}
        />
      </div>
    );
  }
  const isSpeaker = round.speakerId === viewerId;
  return (
    <WaitingCard testId="listening-waiting-reveal">
      {isSpeaker && <p className="text-xs font-medium text-blue-700" data-testid="listening-answered-hidden">{LISTENING_GAME_UI.answeredHidden}</p>}
      <p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.waitingForListenerRating(nameOf(round.listenerId))}</p>
    </WaitingCard>
  );
}

/** The live numbers: the sliders once moved; a legacy round (no sliders) falls back to its last revealed check. */
function resolveServerScores(round: ListeningRound, check1: ListeningCheck, checks: readonly ListeningCheck[]) {
  const revealed = checks.filter((c) => c.revealedAt !== null);
  const last = revealed[revealed.length - 1] ?? check1;
  const ratingOf = (who: string, fallback: number | null) =>
    last.speakerId === who ? last.speakerRating : last.listenerId === who ? last.listenerRating : fallback;
  return {
    serverBelief: round.speakerSlider ?? ratingOf(round.speakerId, last.speakerRating) ?? check1.speakerRating ?? 0,
    serverConfidence: round.listenerSlider ?? ratingOf(round.listenerId, last.listenerRating) ?? check1.listenerRating ?? 0,
  };
}

/** Rounds recorded before live sliders kept later checks; they stay readable, in the journey's black dots. */
function LegacyExtraChecksCard({ checks, nameOf }: { checks: readonly ListeningCheck[]; nameOf: (id: string) => string }) {
  const extra = checks.filter((c) => c.checkIndex > 1 && c.revealedAt !== null);
  if (extra.length === 0) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-white p-3.5" data-testid="listening-legacy-checks">
      {extra.map((c) => (
        <div key={c.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Check {c.checkIndex}</p>
          <JourneyRow label={nameOf(c.speakerId)} start={c.speakerRating ?? 0} now={c.speakerRating ?? 0} />
          <JourneyRow label={nameOf(c.listenerId)} start={c.listenerRating ?? 0} now={c.listenerRating ?? 0} />
        </div>
      ))}
    </div>
  );
}

/** How long after your last move the server's older values are treated as echoes of your own saves (300 ms debounce
 *  plus a round trip, with room). After it, the server's value wins, so a lost save or another device's change shows. */
const OWN_SLIDER_ECHO_MS = 4000;

/** Your own slider: shows your latest move at once; values the server confirms from moves you have already passed are
 *  ignored for a short window (review 26), which ends on its own (review 27: an acknowledgment that left the number
 *  unchanged, or a failed save, must not hold the slider forever). */
function useLocalSlider(serverMine: number) {
  const [local, setLocal] = useState(serverMine);
  const lastServer = useRef(serverMine);
  const ahead = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (serverMine === lastServer.current) return;
    lastServer.current = serverMine;
    if (ahead.current !== null && serverMine !== ahead.current) return;
    ahead.current = null;
    clearTimeout(timer.current);
    setLocal(serverMine);
  }, [serverMine]);
  const setMine = useCallback((v: number) => {
    ahead.current = v;
    setLocal(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      ahead.current = null;
      setLocal(lastServer.current);
    }, OWN_SLIDER_ECHO_MS);
  }, []);
  return [local, setMine] as const;
}

/** Your own slider. */
function OwnSlider({ question, kind, value, onChange, onCommit }: {
  question: string;
  kind: RoundTopicKind;
  value: number;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
}) {
  return (
    <div data-testid="listening-live-sliders" className="shrink-0 space-y-2 rounded-xl border bg-white p-3 shadow-sm sm:p-4 max-sm:[@media(max-height:700px)]:space-y-0 max-sm:[@media(max-height:700px)]:px-3 max-sm:[@media(max-height:700px)]:py-0.5">
      <p className={questionClass(kind)}>{question}</p>
      {/* Short screens (a phone with the pinned pair above) drop the end labels so the journey keeps a visible strip. */}
      <div className="flex justify-between text-xs text-muted-foreground [@media(max-height:700px)]:hidden">
        <span>Not at all</span>
        <span>Complete cognitive understanding</span>
      </div>
      <div className="max-sm:flex max-sm:items-center max-sm:gap-3">
        <div className="flex min-h-8 shrink-0 items-center justify-end max-sm:order-2" data-testid="listening-own-slider-row">
          <span className="text-xl font-light tabular-nums text-gray-900 max-sm:min-w-[3.25rem] max-sm:text-right">{value}/10</span>
        </div>
        <div className="min-w-0 max-sm:flex-1">
          <SliderTrack value={value} onChange={onChange} onDebouncedChange={onCommit} debounceMs={300} ariaLabel={question} showValue={false} />
        </div>
      </div>
    </div>
  );
}

/** The 10/10 view. Ending is the next step here, so its button is the main one (founder): it stays on screen while the
 *  card above it scrolls, and the header shows none meanwhile. It opens at the top, on the good news. With no `onEnd`
 *  (a phone held sideways has no room for it) the header keeps End round instead. */
function Celebration({ roundId, verified10At, badgeAgreedAt, listenerId, listenerName, viewerId, partnerName, isSpeaker, check1, belief, confidence, ending, onEnd }: {
  roundId: string;
  /** The server writes the badge in the same transaction that sets this; until it is set there is nothing to read. */
  verified10At: string | null;
  /** The server sets this when the Listener's agreement at 10/10 earned the badge: read the badge again. */
  badgeAgreedAt: string | null;
  listenerId: string;
  listenerName: string;
  viewerId: string;
  partnerName: string;
  isSpeaker: boolean;
  check1: ListeningCheck;
  belief: number;
  confidence: number;
  ending: boolean;
  onEnd?: () => void;
}) {
  const reachedOnInitialCheck = check1.speakerRating === 10 && check1.listenerRating === 10;
  const rounds = reachedOnInitialCheck ? [] : [{ label: '1', listenerConfidence: check1.listenerRating ?? 0, speakerBelief: check1.speakerRating ?? 0 }];
  const { badge, refresh } = useRoundBadge(roundId, verified10At, badgeAgreedAt);
  return (
    <div className="flex min-h-0 shrink flex-col rounded-xl border border-green-200 bg-white shadow-sm" data-testid="listening-verified-10">
      <div className="min-h-0 shrink overflow-y-auto [&>div]:pb-0 [@media(max-height:700px)]:[&_.text-4xl]:hidden [@media(max-height:700px)]:[&>div]:pt-2 max-sm:[@media(max-height:700px)]:[&_.bg-green-50]:hidden max-sm:[@media(max-height:700px)]:[&_.text-center]:mb-2 max-sm:[@media(max-height:700px)]:[&_.text-center]:space-y-0">
        <FreeModeSuccess
          partnerName={getFirstName(partnerName)}
          isChecker={isSpeaker}
          rounds={rounds}
          finalListenerConfidence={confidence}
          finalSpeakerBelief={belief}
          hideRoundCount
          badgePointEarned={badge?.earned === true}
          badgeCount={badge?.count}
          isFullBadge={(badge?.count ?? 0) >= 9}
          isCertifier={isSpeaker}
          badgeHref={`${profilePath(listenerId)}/badge`}
        />
        <RoundBadgeOutcome badge={badge} isListener={viewerId === listenerId} listenerName={getFirstName(listenerName)} viewerId={viewerId} onPositionSaved={refresh} />
      </div>
      {onEnd && (
        <div className="flex shrink-0 flex-col gap-1 px-4 pb-2 pt-2 [@media(max-height:700px)]:flex-row [@media(max-height:700px)]:border-t [@media(max-height:700px)]:border-green-200 [@media(max-height:700px)]:px-2 [@media(max-height:700px)]:py-1">
          <Button type="button" className="min-h-10 w-full [@media(max-height:700px)]:w-auto [@media(max-height:700px)]:flex-1" disabled={ending} onClick={onEnd} data-testid="listening-end-round-main">
            {LISTENING_GAME_UI.endRound}
          </Button>
        </div>
      )}
    </div>
  );
}

export function PostRevealLiveSliders({ round, check1, checks = [], viewerId, nameOf, onQueueSlider, onCommitSlider, onCelebrating, ending, onEnd, topic }: {
  round: ListeningRound;
  check1: ListeningCheck;
  checks?: readonly ListeningCheck[];
  viewerId: string;
  nameOf: (id: string) => string;
  onQueueSlider: (value: number) => void;
  onCommitSlider: (value: number) => void;
  /** P1767: the 10/10 view is (or is no longer) on screen: ending from it asks nothing. */
  onCelebrating?: (shown: boolean) => void;
  ending: boolean;
  onEnd?: () => void;
  /** The round's point or story, shown under the journey as in /live. */
  topic?: ReactNode;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  const viewer: Viewer = isSpeaker ? 'speaker' : isPair ? 'listener' : 'watcher';
  const speakerName = nameOf(round.speakerId);
  const listenerName = nameOf(round.listenerId);
  const partnerName = isSpeaker ? listenerName : speakerName;
  const ownQuestion = isSpeaker ? LISTENING_GAME_UI.speakerQuestion : LISTENING_GAME_UI.listenerQuestion;
  const { serverBelief, serverConfidence } = resolveServerScores(round, check1, checks);
  const [localSlider, setLocalSlider] = useLocalSlider(isSpeaker ? serverBelief : serverConfidence);

  const isLivePair = round.status === 'active' && isPair;
  const belief = isLivePair && isSpeaker ? localSlider : serverBelief;
  const confidence = isLivePair && !isSpeaker ? localSlider : serverConfidence;
  const bothTen = belief === 10 && confidence === 10;
  const celebrating = isLivePair && bothTen;
  useLayoutEffect(() => {
    onCelebrating?.(celebrating);
    return () => onCelebrating?.(false);
  }, [celebrating, onCelebrating]);

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col gap-3 max-sm:[@media(max-height:700px)]:gap-1.5', TOPIC_OPEN_FULL)}>
      {/* Information scrolls if the screen is short; your slider (or the 10/10 view) below never leaves the screen, except
          while the point is open: then it shows in full and the panel scrolls (P1843). */}
      <div className={celebrating ? 'flex shrink-0 flex-col gap-3' : cn('flex min-h-10 flex-1 flex-col gap-3 overflow-y-auto [@media(max-height:700px)]:gap-1.5', TOPIC_OPEN_FULL)} data-testid="listening-round-info">
        {/* The success view carries its own journey; one journey on screen at a time. */}
        {!celebrating && (
          <RoundJourneyCard viewer={viewer} speakerName={speakerName} listenerName={listenerName} check1={check1} liveBelief={belief} liveConfidence={confidence} />
        )}
        <LegacyExtraChecksCard checks={checks} nameOf={nameOf} />
        {/* At 10/10 the point has done its job: the good news gets the room (founder, P1767). */}
        {!celebrating && topic}
      </div>
      {celebrating && (
        <Celebration roundId={round.id} verified10At={round.verified10At} badgeAgreedAt={round.badgeAgreedAt} listenerId={round.listenerId} listenerName={listenerName} viewerId={viewerId} partnerName={partnerName} isSpeaker={isSpeaker} check1={check1} belief={belief} confidence={confidence} ending={ending} onEnd={onEnd} />
      )}
      {isLivePair && !celebrating && (
        <OwnSlider
          question={ownQuestion(partnerName, roundTopicKind(round.pointId, round.storyId))}
          kind={roundTopicKind(round.pointId, round.storyId)}
          value={localSlider}
          onChange={(v) => { setLocalSlider(v); onQueueSlider(v); }}
          onCommit={onCommitSlider}
        />
      )}
    </div>
  );
}
