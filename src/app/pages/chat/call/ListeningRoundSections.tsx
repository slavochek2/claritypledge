/**
 * @file ListeningRoundSections.tsx
 * @description P1725 (UAT round 2): the listening-round panel body, built like /live's free mode:
 * - one "journey to understanding" card at the top: the starting numbers in black dots, a live
 *   row in blue dots that moves as either slider moves (FreeModeView's own look);
 * - only your own slider at the bottom; at 10 & 10 it gives way to the success view with
 *   End round and an Adjust link;
 * - while waiting, the Speaker's Cancel sits right under the waiting line; the Listener's
 *   request reads "pull your card up" with a small Not now.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { SliderTrack } from '@/app/components/partners/slider-track';
import { FreeModeSuccess } from '@/app/components/partners/free-mode-success';
import { getFirstName } from '@/app/components/partners/shared';
import { isInRoundPair, type ListeningCheck, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';

function DotBar({ value, live }: { value: number; live: boolean }) {
  return (
    <span className="inline-flex shrink-0 gap-px text-[10px] tracking-tight sm:text-xs" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <span key={i} className={i < value ? (live ? 'text-blue-500' : 'text-foreground') : 'text-gray-300'}>●</span>
      ))}
    </span>
  );
}

function JourneyRow({ label, value, live, strong }: { label: string; value: number; live: boolean; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm" data-testid={live ? 'journey-live-row' : 'journey-start-row'}>
      <span className={strong ? 'min-w-0 flex-1 truncate font-semibold text-foreground' : 'min-w-0 flex-1 truncate text-muted-foreground'}>{label}</span>
      <DotBar value={value} live={live} />
      <span className="ml-1 w-6 text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}

type Viewer = 'speaker' | 'listener' | 'watcher';

function journeyLabels(viewer: Viewer, speakerName: string, listenerName: string) {
  const sp = getFirstName(speakerName);
  const li = getFirstName(listenerName);
  if (viewer === 'speaker') return { heading: <>{li}&apos;s journey to <span className="font-semibold text-foreground">understand you</span></>, confidence: `${li}'s confidence`, belief: 'Your belief' };
  if (viewer === 'listener') return { heading: <>Your journey to <span className="font-semibold text-foreground">understand {sp}</span></>, confidence: 'Your confidence', belief: `${sp}'s belief` };
  return { heading: <>{li}&apos;s journey to <span className="font-semibold text-foreground">understand {sp}</span></>, confidence: `${li}'s confidence`, belief: `${sp}'s belief` };
}

/** /live free mode's journey card: starting check in black, the live row in blue. */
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
    <div data-testid="listening-journey-section" className="rounded-lg border border-border bg-muted/50 p-4 text-left">
      <p className="mb-3 text-center text-sm text-muted-foreground">{labels.heading}</p>
      <div className="mb-2 space-y-1 border-b border-border/50 pb-2">
        <JourneyRow label={labels.confidence} value={check1.listenerRating ?? 0} live={false} />
        <JourneyRow label={labels.belief} value={check1.speakerRating ?? 0} live={false} strong />
      </div>
      <div className="space-y-1 pt-1">
        <JourneyRow label={labels.confidence} value={liveConfidence} live />
        <JourneyRow label={labels.belief} value={liveBelief} live strong />
      </div>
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

export function ActivePreRevealSection({ round, viewerId, busy, nameOf, onSubmitRating, onCancel }: {
  round: ListeningRound;
  viewerId: string;
  busy: string | null;
  nameOf: (id: string) => string;
  onSubmitRating: (rating: number) => void;
  onCancel: () => void;
}) {
  if (round.listenerId === viewerId) {
    return (
      <div data-testid="listening-listener-rating-card">
        <ComprehensionRatingCard
          key={`${round.id}:check1`}
          question={LISTENING_GAME_UI.listenerQuestion(nameOf(round.speakerId), Boolean(round.pointId))}
          onSelect={onSubmitRating}
          disabled={busy !== null}
          submitLabel={LISTENING_GAME_UI.submitRating}
          emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
          scale="slider"
          className="border p-4 shadow-sm"
          questionClassName="text-sm font-semibold leading-snug text-foreground text-left"
        />
      </div>
    );
  }
  const isSpeaker = round.speakerId === viewerId;
  return (
    <WaitingCard testId="listening-waiting-reveal" onCancel={isSpeaker ? onCancel : undefined} cancelBusy={busy !== null}>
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
          <JourneyRow label={nameOf(c.speakerId)} value={c.speakerRating ?? 0} live={false} />
          <JourneyRow label={nameOf(c.listenerId)} value={c.listenerRating ?? 0} live={false} />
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

/** Your own slider. `lead` is the End round control: on the value row, left of your number, so it costs no height on a
 *  phone drawer (visual QA at 320px: on its own row it pushed past the drawer). While it asks, the card holds only the
 *  question and its answers, in the same place, so focus and the control stay put. */
function OwnSlider({ question, value, onChange, onCommit, lead, asking = false }: {
  question: string;
  value: number;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
  lead?: ReactNode;
  asking?: boolean;
}) {
  return (
    <div data-testid="listening-live-sliders" className="shrink-0 space-y-2 rounded-xl border bg-white p-3 shadow-sm sm:p-4">
      {!asking && <p className="text-sm font-semibold text-foreground">{question}</p>}
      {/* Short screens (a phone with the pinned pair above) drop the end labels so the journey keeps a visible strip. */}
      {!asking && (
        <div className="flex justify-between text-xs text-muted-foreground [@media(max-height:700px)]:hidden">
          <span>Not at all</span>
          <span>Complete cognitive understanding</span>
        </div>
      )}
      <div className="flex min-h-10 items-center justify-between gap-2" data-testid="listening-own-slider-row">
        {lead}
        {!asking && <span className="ml-auto text-xl font-light tabular-nums text-gray-900">{value}/10</span>}
      </div>
      {!asking && <SliderTrack value={value} onChange={onChange} onDebouncedChange={onCommit} debounceMs={300} ariaLabel={question} showValue={false} />}
    </div>
  );
}

function Celebration({ partnerName, isSpeaker, check1, belief, confidence, onEnd, onAdjust }: {
  partnerName: string;
  isSpeaker: boolean;
  check1: ListeningCheck;
  belief: number;
  confidence: number;
  onEnd: () => void;
  onAdjust: () => void;
}) {
  // On a short drawer the success view scrolls; open it at its end, so End round and Adjust are on screen.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
  }, []);
  const reachedOnInitialCheck = check1.speakerRating === 10 && check1.listenerRating === 10;
  const rounds = reachedOnInitialCheck ? [] : [{ label: '1', listenerConfidence: check1.listenerRating ?? 0, speakerBelief: check1.speakerRating ?? 0 }];
  return (
    <div ref={scrollRef} className="min-h-0 shrink overflow-y-auto rounded-xl border border-green-200 bg-white shadow-sm" data-testid="listening-verified-10">
      <FreeModeSuccess
        partnerName={getFirstName(partnerName)}
        isChecker={isSpeaker}
        rounds={rounds}
        onContinue={onEnd}
        continueLabel={LISTENING_GAME_UI.endRound}
        finalListenerConfidence={confidence}
        finalSpeakerBelief={belief}
      />
      <div className="pb-3 text-center">
        <button type="button" data-testid="listening-adjust" onClick={onAdjust} className="min-h-10 px-3 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          {LISTENING_GAME_UI.adjust}
        </button>
      </div>
    </div>
  );
}

/** Your own slider (below 10/10, or while adjusting) with the End round control on its value row; at 10/10 only the
 *  control's question (the success view carries its own End round). */
function PairControls({ showSlider, question, value, onChange, onCommit, end, endAsking }: {
  showSlider: boolean;
  question: string;
  value: number;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
  end: ReactNode;
  endAsking: boolean;
}) {
  if (!showSlider) return <>{end}</>;
  return <OwnSlider question={question} value={value} onChange={onChange} onCommit={onCommit} lead={end} asking={endAsking} />;
}

export function PostRevealLiveSliders({ round, check1, checks = [], viewerId, nameOf, onQueueSlider, onCommitSlider, onEnd, topic, endControl, endAsking }: {
  round: ListeningRound;
  check1: ListeningCheck;
  checks?: readonly ListeningCheck[];
  viewerId: string;
  nameOf: (id: string) => string;
  onQueueSlider: (value: number) => void;
  onCommitSlider: (value: number) => void;
  onEnd: () => void;
  /** The round's point or story, shown under the journey as in /live. */
  topic?: ReactNode;
  /** UAT 3: the visible End round control (and its confirmation) under your slider; `hideIdle` while 10/10 shows. */
  endControl?: (hideIdle: boolean) => ReactNode;
  /** The end question is open: the slider card holds it in place of the slider. */
  endAsking?: boolean;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const isPair = isInRoundPair(round, viewerId);
  const viewer: Viewer = isSpeaker ? 'speaker' : isPair ? 'listener' : 'watcher';
  const speakerName = nameOf(round.speakerId);
  const listenerName = nameOf(round.listenerId);
  const partnerName = isSpeaker ? listenerName : speakerName;
  const { serverBelief, serverConfidence } = resolveServerScores(round, check1, checks);
  const [localSlider, setLocalSlider] = useLocalSlider(isSpeaker ? serverBelief : serverConfidence);
  const [adjusting, setAdjusting] = useState(false);

  const isLivePair = round.status === 'active' && isPair;
  const belief = isLivePair && isSpeaker ? localSlider : serverBelief;
  const confidence = isLivePair && !isSpeaker ? localSlider : serverConfidence;
  const bothTen = belief === 10 && confidence === 10;
  useEffect(() => { if (!bothTen) setAdjusting(false); }, [bothTen]);
  const celebrating = isLivePair && bothTen && !adjusting;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Information scrolls if the screen is short; your slider (or the 10/10 view) below never leaves the screen. */}
      <div className={celebrating ? 'flex shrink-0 flex-col gap-3' : 'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto'} data-testid="listening-round-info">
        {/* The success view carries its own journey; one journey on screen at a time. */}
        {!celebrating && (
          <RoundJourneyCard viewer={viewer} speakerName={speakerName} listenerName={listenerName} check1={check1} liveBelief={belief} liveConfidence={confidence} />
        )}
        <LegacyExtraChecksCard checks={checks} nameOf={nameOf} />
        {topic}
      </div>
      {celebrating && (
        <Celebration partnerName={partnerName} isSpeaker={isSpeaker} check1={check1} belief={belief} confidence={confidence} onEnd={onEnd} onAdjust={() => setAdjusting(true)} />
      )}
      {isLivePair && (
        <PairControls
          showSlider={!bothTen || adjusting}
          question={LISTENING_GAME_UI.yourSliderLabel(isSpeaker, getFirstName(partnerName))}
          value={localSlider}
          onChange={(v) => { setLocalSlider(v); onQueueSlider(v); }}
          onCommit={onCommitSlider}
          end={endControl?.(celebrating)}
          endAsking={Boolean(endAsking)}
        />
      )}
    </div>
  );
}
