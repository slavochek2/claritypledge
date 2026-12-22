/**
 * @file ListeningRoundSections.tsx
 * @description The listening round's body, the same on a phone and a desktop (P1725, P1767, P1857):
 * - asked: the asker waits and can cancel. The person asked has the notice at the top of the call (RequestNotice.tsx);
 *   this view is what they find in the chat outside it;
 * - accepted: each gives a number when ready, hidden until both have;
 * - shown: the shared understanding large, a line per person, and your own slider; at 10 and 10 the good news.
 * Each part says what is known (RoundInfo, at the top) and what to do (RoundActions, at the bottom edge) (P1857, D67);
 * End round is under them (ListeningRoundPanel.tsx).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ComprehensionRatingCard, type ComprehensionRatingCardProps } from '@/app/components/shared/comprehension-rating-card';
import { SliderTrack } from '@/app/components/partners/slider-track';
import { getFirstName } from '@/app/components/partners/shared';
import { cn } from '@/lib/utils';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { isInRoundPair, type ListeningCheck, type ListeningRound } from '@/app/data/call-listening-game';
import { JourneyRow, RoundJourneyCard } from './RoundJourney';
import { RoundGoodNews } from './RoundGoodNews';
import { RoundActions, RoundInfo, RoundTop } from './RoundParts';
import { LISTENING_GAME_UI, TEXT_BUTTON, questionClass, roundTopicKind, type RoundTopicKind } from './call-listening-copy';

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

/** A request that waits. For the asker it is one line with a small Cancel beside it (round 9, D112: a full-width Cancel looked
 *  like the main button); the person asked can say not now from the chat too, and accepts in the call. */
export function PendingView({ round, viewerId, busy, nameOf, onCancel, onNotNow, topic }: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onCancel: () => void;
  onNotNow: () => void;
  topic: ReactNode;
}) {
  const waitedLong = useWaitedLong(round);
  const line = 'text-base font-semibold text-foreground';
  if (round.partnerId === viewerId) {
    return (
      <>
        <RoundInfo>
          <p data-testid="listening-pending-partner" className={line}>{LISTENING_GAME_UI.waitingAsListenerOutsideCall(nameOf(round.speakerId))}</p>
          {topic}
        </RoundInfo>
        <RoundActions>
          <Button type="button" variant="outline" className="h-11 w-full" disabled={busy !== null} data-testid="listening-not-now" onClick={onNotNow}>{LISTENING_GAME_UI.notNow}</Button>
        </RoundActions>
      </>
    );
  }
  if (round.speakerId !== viewerId) {
    return (
      <RoundInfo>
        <p data-testid="listening-pending-waiting" className="text-sm text-muted-foreground">{`${nameOf(round.speakerId)} asked ${nameOf(round.partnerId)} to listen`}</p>
        {topic}
      </RoundInfo>
    );
  }
  return (
    <>
      <RoundTop testId="listening-pending-waiting">
        <div className="flex items-center gap-2">
          <p className={cn(line, 'min-w-0 flex-1 truncate')}>{LISTENING_GAME_UI.waitingForPullUp(getFirstName(nameOf(round.partnerId)))}</p>
          <Button type="button" variant="ghost" size="sm" className={cn('-mr-2 h-10 shrink-0 px-2 text-sm', TEXT_BUTTON)} disabled={busy !== null} data-testid="listening-waiting-cancel" onClick={onCancel}>{LISTENING_GAME_UI.cancel}</Button>
        </div>
        {waitedLong && <p className="text-sm text-muted-foreground" data-testid="listening-reload-hint">{LISTENING_GAME_UI.mayNeedReload(nameOf(round.partnerId))}</p>}
      </RoundTop>
      <RoundInfo>{topic}</RoundInfo>
    </>
  );
}

/** D24, D54: the panel is the card, so the shared rating card's own padding, shadow and corners go; its 20 px inset under
 *  the panel's own left a band above the question and a narrow column of text on a phone. */
const RATE_CARD_FLUSH = 'space-y-2 !rounded-none !bg-transparent !p-0 !shadow-none';
const RATE_CARD_SHORT_PHONE = '[@media(max-height:700px)]:space-y-2 [@media(max-height:500px)]:[&_.border-t]:space-y-4 [@media(max-height:500px)]:[&_.border-t]:pt-0 max-[340px]:[@media(max-height:700px)]:[&_.border-t]:pt-0';
const RATE_CARD_TOPIC = '[@media(max-height:700px)]:[&_.border-t]:pt-0';
/** Round 11, D126: the end labels stand under the slider, in the room its reach takes anyway. A screen 600 px high or less has no
 *  room for them: the row takes no height there and goes back over the slider, for "Pick a number first". */
const RATE_CARD_ENDS = '[@media(max-height:600px)]:[&_[data-testid=rating-label-row]]:order-first [@media(max-height:600px)]:[&_[data-testid=rating-label-row]]:!mt-0 [@media(max-height:600px)]:[&_[data-testid=rating-label-row]_div.text-muted-foreground]:hidden';
const SUBMIT_UNDER_ENDS = '!mt-2 h-11 w-full text-base [@media(max-height:600px)]:!mt-4';
/** Round 9, D115: on a phone the question and the point (D109) scroll; the slider and Submit stand under them, always whole.
 *  On a phone 600 px high or less the row for "Pick a number first" takes no height: the line stands over the text instead. */
const RATE_CARD_PINNED = {
  scroll: 'space-y-3 px-3 pb-1 pt-3 [@media(max-height:760px)]:space-y-1.5 [@media(max-height:760px)]:pt-1.5 [@media(max-height:600px)]:space-y-1 [@media(max-height:600px)]:pt-1 [@media(max-height:600px)]:[&_h2]:leading-tight',
  action: 'space-y-2 px-3 pb-2 pt-1 [@media(max-height:760px)]:pb-0.5 [@media(max-height:700px)]:space-y-1 [@media(max-height:700px)]:pt-0 [@media(max-height:600px)]:[&_[data-testid=rating-label-row]]:min-h-0 [&_[role=alert]]:z-10 [&_[role=alert]]:bg-white',
} as const;

/** Before the numbers are shown (P1857, D7): each of the two answers when they are ready, in either order. The question is
 *  with its slider and Submit, because it is read while it is answered (D67). */
export function ActivePreRevealSection({ round, check1, viewerId, busy, nameOf, onSubmitRating, topic, cardTopic }: {
  round: ListeningRound;
  /** Says who has answered, never what. */
  check1: ListeningCheck | null;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmitRating: (rating: number) => void;
  topic: ReactNode;
  /** The same point or story as it stands inside a phone's rating card (round 8, D109). */
  cardTopic?: ReactNode;
}) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  // An old page asks with its number already given: say nothing until it is known who has answered.
  if (!check1 && isSpeaker) return <><RoundInfo>{topic}</RoundInfo><RoundActions><Skeleton className="h-16 w-full" data-testid="round-numbers-loading" /></RoundActions></>;
  const answered = { speaker: Boolean(check1?.speakerAnswered), listener: Boolean(check1?.listenerAnswered) };
  const iAnswered = isSpeaker ? answered.speaker : answered.listener;
  if (isPair && !iAnswered) {
    const kind = roundTopicKind(round.pointId, round.storyId);
    const question = isSpeaker ? LISTENING_GAME_UI.speakerQuestion(nameOf(round.listenerId), kind) : LISTENING_GAME_UI.listenerQuestion(nameOf(round.speakerId), kind);
    const testId = isSpeaker ? 'listening-speaker-rating-card' : 'listening-listener-rating-card';
    const card = (look: Partial<ComprehensionRatingCardProps>) => (
      <ComprehensionRatingCard
        key={`${round.id}:check1`}
        question={question}
        onSelect={onSubmitRating}
        disabled={busy !== null}
        submitLabel={LISTENING_GAME_UI.submitRating}
        emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
        scale="slider"
        endsBelow
        questionClassName={questionClass(kind)}
        {...look}
      />
    );
    if (!isDesktop) {
      return (
        <div data-testid={testId} className="flex min-h-0 flex-1 flex-col bg-white/90">
          {card({
            underQuestion: cardTopic ?? topic,
            pinSubmit: RATE_CARD_PINNED,
            className: cn(RATE_CARD_SHORT_PHONE, RATE_CARD_ENDS, kind && RATE_CARD_TOPIC),
            // Under all of the slider's reach, which runs 16 px under its line, so a finger on the slider never sends a number.
            ctaClassName: cn(SUBMIT_UNDER_ENDS, '[@media(max-height:700px)]:h-10'),
          })}
        </div>
      );
    }
    return (
      <>
        <RoundInfo>{topic}</RoundInfo>
        <RoundActions>
          <div data-testid={testId}>
            {card({ className: cn(RATE_CARD_FLUSH, RATE_CARD_SHORT_PHONE, RATE_CARD_ENDS, kind && RATE_CARD_TOPIC), ctaClassName: cn(SUBMIT_UNDER_ENDS, '[@media(max-height:500px)]:h-10') })}
          </div>
        </RoundActions>
      </>
    );
  }
  const missing = [answered.speaker ? null : round.speakerId, answered.listener ? null : round.listenerId].filter((id): id is string => id !== null && id !== viewerId);
  return (
    <RoundInfo>
      <div className="space-y-1" data-testid="listening-waiting-reveal">
        {isPair && <p className="text-base font-semibold text-foreground" data-testid="listening-answered-hidden">{LISTENING_GAME_UI.answeredHidden}</p>}
        <p className="text-sm text-muted-foreground">{LISTENING_GAME_UI.waitingForListenerRating(missing.map((id) => getFirstName(nameOf(id))).join(' and '))}</p>
      </div>
      {topic}
    </RoundInfo>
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
    <div data-testid="listening-live-sliders" className="space-y-2 [@media(max-height:700px)]:space-y-0">
      <p className={questionClass(kind)}>{question}</p>
      <div className="flex items-center gap-3">
        <div className="order-2 flex min-h-8 shrink-0 items-center justify-end" data-testid="listening-own-slider-row">
          <span className="text-xl font-light tabular-nums text-gray-900 min-w-[3.25rem] text-right">{value}/10</span>
        </div>
        <div className="min-w-0 flex-1">
          <SliderTrack value={value} onChange={onChange} onDebouncedChange={onCommit} debounceMs={300} ariaLabel={question} showValue={false} />
        </div>
      </div>
      {/* D126: under the slider. Short screens (a phone with the pinned pair above) drop them, so the journey keeps a visible strip.
          They end where the slider does: the number beside it takes 3.25rem and the gap 0.75rem. */}
      <div className="mr-16 flex justify-between text-xs text-muted-foreground [@media(max-height:700px)]:hidden" data-testid="listening-slider-ends">
        <span>Not at all</span>
        <span>Complete cognitive understanding</span>
      </div>
    </div>
  );
}

function roundViewer(isSpeaker: boolean, isPair: boolean): 'speaker' | 'listener' | 'watcher' {
  if (isSpeaker) return 'speaker';
  return isPair ? 'listener' : 'watcher';
}

export function PostRevealLiveSliders({ round, check1, checks = [], viewerId, nameOf, onQueueSlider, onCommitSlider, onCelebrating, topic, notice, ran = false }: {
  round: ListeningRound;
  check1: ListeningCheck;
  checks?: readonly ListeningCheck[];
  viewerId: string;
  nameOf: (id: string) => string;
  onQueueSlider: (value: number) => void;
  onCommitSlider: (value: number) => void;
  /** P1767: the 10/10 view is (or is no longer) on screen: ending from it asks nothing. */
  onCelebrating?: (shown: boolean) => void;
  /** The round's point or story, under the result (D67). */
  topic?: ReactNode;
  /** Above the result once the round is over: who ended it (D74). */
  notice?: ReactNode;
  /** It was running while this view showed it. */
  ran?: boolean;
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
  // Round 11, D124: at 10/10 what the round was about has done its work and goes, and it does not come back as the round ends
  // in front of you. A round opened later from the chat still says what it was about.
  const aboutGoes = bothTen && (round.status === 'active' || ran);
  useLayoutEffect(() => {
    onCelebrating?.(celebrating);
    return () => onCelebrating?.(false);
  }, [celebrating, onCelebrating]);

  const journey = <RoundJourneyCard viewer={viewer} speakerName={speakerName} listenerName={listenerName} check1={check1} liveBelief={belief} liveConfidence={confidence} />;
  const kind = roundTopicKind(round.pointId, round.storyId);
  return (
    <>
      <RoundInfo>
        {notice}
        {celebrating ? <RoundGoodNews round={round} viewerId={viewerId} speakerName={speakerName} listenerName={listenerName}>{journey}</RoundGoodNews> : journey}
        <LegacyExtraChecksCard checks={checks} nameOf={nameOf} />
        {!aboutGoes && topic}
      </RoundInfo>
      {isLivePair && !celebrating && (
        <RoundActions>
          <OwnSlider
            question={ownQuestion(partnerName, kind)}
            kind={kind}
            value={localSlider}
            onChange={(v) => { setLocalSlider(v); onQueueSlider(v); }}
            onCommit={onCommitSlider}
          />
        </RoundActions>
      )}
    </>
  );
}
