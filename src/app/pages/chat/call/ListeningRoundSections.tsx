/**
 * @file ListeningRoundSections.tsx
 * @description The listening round's body, the same on a phone and a desktop (P1725, P1767, P1857):
 * - asked: the asker waits and can cancel; the person asked accepts or says not now;
 * - accepted: each gives a number when ready, hidden until both have;
 * - shown: the shared understanding large, a line per person, and your own slider; at 10 and 10 the good news.
 * End round is in the panel's header (ListeningRoundPanel.tsx), except at 10 and 10.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { SliderTrack } from '@/app/components/partners/slider-track';
import { getFirstName } from '@/app/components/partners/shared';
import { cn } from '@/lib/utils';
import { isInRoundPair, type ListeningCheck, type ListeningRound } from '@/app/data/call-listening-game';
import { JourneyRow, RoundJourneyCard } from './RoundJourney';
import { RoundGoodNews } from './RoundGoodNews';
import { TOPIC_OPEN_FULL } from './round-topics';
import { useListeningGameContext } from './ListeningGameContext';
import { LISTENING_GAME_UI, questionClass, roundTopicKind, type RoundTopicKind } from './call-listening-copy';
import { askedToOptIn } from '@/app/hooks/listening-partners';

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

/** After this long the asker is told why nothing may have appeared for the other person (a page opened before one-tap asks). */
const RELOAD_HINT_MS = 30_000;

function useWaitedLong(round: ListeningRound) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    // Counted from the request, so a reload does not start it again. The two clocks may differ: never longer than the full time.
    const gone = Math.min(RELOAD_HINT_MS, Math.max(0, Date.now() - Date.parse(round.createdAt)) || 0);
    const timer = setTimeout(() => setWaited(true), RELOAD_HINT_MS - gone);
    return () => clearTimeout(timer);
  }, [round.id, round.createdAt]);
  return waited;
}

/** The person asked: one tap to accept, one to say not now (P1857, D8). Outside the call there is nothing to accept yet.
 *  Round 2, D23: someone not opted in is told the order (principle, then the round) before they tap. */
function IncomingRequest({ askerName, busy, onAccept, onNotNow }: { askerName: string; busy: boolean; onAccept?: () => void; onNotNow: () => void }) {
  const game = useListeningGameContext()?.game;
  const needsOptIn = Boolean(onAccept && game && askedToOptIn(game));
  return (
    <div className="space-y-2" data-testid="listening-pending-partner">
      <p className="text-base font-semibold text-foreground">
        {onAccept ? LISTENING_GAME_UI.incomingAsk(askerName) : LISTENING_GAME_UI.waitingAsListenerOutsideCall(askerName)}
      </p>
      {needsOptIn && <p className="text-sm text-muted-foreground" data-testid="listening-accept-order">{LISTENING_GAME_UI.acceptOrder}</p>}
      {onAccept && (
        <Button type="button" className="h-11 w-full text-base" disabled={busy} data-testid="listening-accept" onClick={onAccept}>
          {LISTENING_GAME_UI.pullUpToListen}
        </Button>
      )}
      <Button type="button" variant="ghost" className="h-11 w-full text-muted-foreground" disabled={busy} data-testid="listening-not-now" onClick={onNotNow}>
        {LISTENING_GAME_UI.notNow}
      </Button>
    </div>
  );
}

export function PendingSection({ round, viewerId, busy, nameOf, onCancel, onNotNow, onAccept }: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onCancel: () => void;
  onNotNow: () => void;
  /** Absent outside the call: accepting happens in it. */
  onAccept?: () => void;
}) {
  const waitedLong = useWaitedLong(round);
  if (round.partnerId === viewerId) {
    return <IncomingRequest askerName={nameOf(round.speakerId)} busy={busy !== null} onAccept={onAccept} onNotNow={onNotNow} />;
  }
  if (round.speakerId !== viewerId) {
    return (
      <WaitingCard testId="listening-pending-waiting">
        <p className="text-sm text-muted-foreground">{`${nameOf(round.speakerId)} asked ${nameOf(round.partnerId)} to listen`}</p>
      </WaitingCard>
    );
  }
  return (
    <div className="space-y-2" data-testid="listening-pending-waiting">
      <p className="text-base font-semibold text-foreground">{LISTENING_GAME_UI.waitingForPullUp(getFirstName(nameOf(round.partnerId)))}</p>
      {waitedLong && <p className="text-sm text-muted-foreground" data-testid="listening-reload-hint">{LISTENING_GAME_UI.mayNeedReload(nameOf(round.partnerId))}</p>}
      <Button type="button" variant="ghost" className="h-11 w-full text-muted-foreground" disabled={busy !== null} data-testid="listening-waiting-cancel" onClick={onCancel}>
        {LISTENING_GAME_UI.cancel}
      </Button>
    </div>
  );
}

const RATE_CARD_SHORT_PHONE = '[@media(max-height:700px)]:space-y-2 [@media(max-height:500px)]:!p-2 [@media(max-height:500px)]:[&_.border-t]:space-y-4 [@media(max-height:500px)]:[&_.border-t]:pt-1 max-[340px]:[@media(max-height:700px)]:[&_div.text-muted-foreground]:hidden max-[340px]:[@media(max-height:700px)]:[&_.border-t]:pt-0';
const RATE_CARD_TOPIC = '[@media(max-height:700px)]:[&_div.text-muted-foreground]:hidden [@media(max-height:700px)]:[&_.border-t]:pt-0';

/** Before the numbers are shown (P1857, D7): each of the two answers when they are ready, in either order. */
export function ActivePreRevealSection({ round, check1, viewerId, busy, nameOf, onSubmitRating }: {
  round: ListeningRound;
  /** Says who has answered, never what. */
  check1: ListeningCheck | null;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmitRating: (rating: number) => void;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  // An old page asks with its number already given: say nothing until it is known who has answered.
  if (!check1 && isSpeaker) return <Skeleton className="h-16 w-full" data-testid="round-numbers-loading" />;
  const answered = { speaker: Boolean(check1?.speakerAnswered), listener: Boolean(check1?.listenerAnswered) };
  const iAnswered = isSpeaker ? answered.speaker : answered.listener;
  if (isPair && !iAnswered) {
    const kind = roundTopicKind(round.pointId, round.storyId);
    const question = isSpeaker ? LISTENING_GAME_UI.speakerQuestion(nameOf(round.listenerId), kind) : LISTENING_GAME_UI.listenerQuestion(nameOf(round.speakerId), kind);
    return (
      <div data-testid={isSpeaker ? 'listening-speaker-rating-card' : 'listening-listener-rating-card'}>
        <ComprehensionRatingCard
          key={`${round.id}:check1`}
          question={question}
          onSelect={onSubmitRating}
          disabled={busy !== null}
          submitLabel={LISTENING_GAME_UI.submitRating}
          emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
          scale="slider"
          className={cn('space-y-2 p-0', RATE_CARD_SHORT_PHONE, kind && RATE_CARD_TOPIC)}
          questionClassName={questionClass(kind)}
          ctaClassName="!mt-4 h-11 w-full text-base"
        />
      </div>
    );
  }
  const missing = [answered.speaker ? null : round.speakerId, answered.listener ? null : round.listenerId].filter((id): id is string => id !== null && id !== viewerId);
  return (
    <div className="space-y-1" data-testid="listening-waiting-reveal">
      {isPair && <p className="text-base font-semibold text-foreground" data-testid="listening-answered-hidden">{LISTENING_GAME_UI.answeredHidden}</p>}
      <p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.waitingForListenerRating(missing.map((id) => getFirstName(nameOf(id))).join(' and '))}</p>
    </div>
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
    <div data-testid="listening-live-sliders" className="shrink-0 space-y-2 rounded-xl border bg-white p-3 shadow-sm sm:p-4 [@media(max-height:700px)]:space-y-0 [@media(max-height:700px)]:px-3 [@media(max-height:700px)]:py-0.5">
      <p className={questionClass(kind)}>{question}</p>
      {/* Short screens (a phone with the pinned pair above) drop the end labels so the journey keeps a visible strip. */}
      <div className="flex justify-between text-xs text-muted-foreground [@media(max-height:700px)]:hidden">
        <span>Not at all</span>
        <span>Complete cognitive understanding</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="order-2 flex min-h-8 shrink-0 items-center justify-end" data-testid="listening-own-slider-row">
          <span className="text-xl font-light tabular-nums text-gray-900 min-w-[3.25rem] text-right">{value}/10</span>
        </div>
        <div className="min-w-0 flex-1">
          <SliderTrack value={value} onChange={onChange} onDebouncedChange={onCommit} debounceMs={300} ariaLabel={question} showValue={false} />
        </div>
      </div>
    </div>
  );
}

function roundViewer(isSpeaker: boolean, isPair: boolean): 'speaker' | 'listener' | 'watcher' {
  if (isSpeaker) return 'speaker';
  return isPair ? 'listener' : 'watcher';
}

/** The information above your slider: it scrolls on a short screen; at 10/10 it gives the room to the good news.
 *  P1857 D42: in a desktop call's panel it sits right above End round. */
function roundInfoClass(celebrating: boolean, fromBottom: boolean): string {
  if (celebrating) return 'flex shrink-0 flex-col gap-3';
  return cn('flex min-h-10 flex-1 flex-col gap-3 overflow-y-auto lg:flex-initial [@media(max-height:700px)]:gap-1.5', fromBottom && 'mt-auto', TOPIC_OPEN_FULL);
}

export function PostRevealLiveSliders({ round, check1, checks = [], viewerId, nameOf, onQueueSlider, onCommitSlider, onCelebrating, ending, onEnd, topic, fromBottom = false }: {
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
  /** P1857 D42: End round sits at the panel's bottom edge; the journey and your slider sit right above it. */
  fromBottom?: boolean;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  const viewer = roundViewer(isSpeaker, isPair);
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
      <div className={roundInfoClass(celebrating, fromBottom)} data-testid="listening-round-info">
        {!celebrating && (
          <RoundJourneyCard viewer={viewer} speakerName={speakerName} listenerName={listenerName} check1={check1} liveBelief={belief} liveConfidence={confidence} />
        )}
        <LegacyExtraChecksCard checks={checks} nameOf={nameOf} />
        {/* At 10/10 the point has done its job: the good news gets the room (founder, P1767). */}
        {!celebrating && topic}
      </div>
      {celebrating && (
        <RoundGoodNews round={round} viewerId={viewerId} speakerName={speakerName} listenerName={listenerName} ending={ending} onEnd={onEnd}>
          <RoundJourneyCard viewer={viewer} speakerName={speakerName} listenerName={listenerName} check1={check1} liveBelief={belief} liveConfidence={confidence} />
        </RoundGoodNews>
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
