/**
 * @file room-capture-bar.tsx
 * @description P1307 D7/D9: "● Transcribing for AI insights" — wherever this person's room
 * transcription is running, on every page. A thin wrapper over the shared SessionBar; all
 * state and actions come from useRoomCapture().
 *
 * Renders only while something is running for this person: capturing, stalled (still
 * archiving — the indicator must not disappear), or observing (another tab of the same
 * browser holds the microphone; this tab still shows Open / End). Starting, ending and idle
 * render nothing. P1388: a MANUAL pause renders the bar in its paused state (the Resume control
 * lives here, and the recorder must see it is paused); an automatic pause (/live, letters) still
 * renders nothing, as D3/D13 asked.
 */
import { PlanUsageWarning } from '@/app/components/plans/PlanUsageWarning';
import { TranscriptionLimitNotice } from '@/app/components/plans/TranscriptionLimitNotice';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Mic, Pause, Play, Square } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useAutoJoinedBy } from '@/app/contexts/call-auto-transcribe';
import { useRoomCall } from '@/app/contexts/call-context';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import type { SliceDestination } from '@/app/data/transcribe-slice-destination';
import { EVENT_IDLE_INFO, EVENT_TEXT_ARRIVES_SHORT, EVENT_TRANSCRIBE_FIRST_SENTENCE, liveSessionLine, NOT_TRANSCRIBING, ROUND_UPDATE_CONSENT, START_TRANSCRIBING } from './capture-copy';
import { LiveSessionText } from './LiveSessionText';
import { CaptureChatLink } from './capture-chat-link';
import { TranscriptReadyWatcher } from './transcript-ready-watcher';
import { SessionBar } from './session-bar';
import { CaptureInfoButton, OpenRoomButton, PauseResumeButton, StopCaptureButton } from './capture-controls';
import { ConfirmStopDialog } from './confirm-stop-dialog';
import { useStopQuestion } from './confirm-stop';
import { SHORT, useCaptureStatus } from './capture-status';
import { CaptureLevelMeter } from './capture-level-meter';
import { useConnectivity, useOfflineStripShown } from '@/app/contexts/offline-status-context';
import { useRoomBarClaimed } from './room-bar-owner';
import { useCaptureInCallBar } from '@/app/components/calls/use-capture-in-call-bar';
import { barStickyTop, type BarTopNav } from './bar-sticky-top';
import { useStartRoomCapture } from './use-start-room-capture';
import { isRoundEvent } from '@/lib/round-event-registry';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { MirrorMark } from '@/app/pages/chat/chat-kit';

/** A round event's capture (the sales mastermind): the info says only where the table's words go. The bar itself is identical on every page (P1529 G7, reversed). */
const isRoundBar = (eventId: string | null, roomEventId: string | undefined, roundEvent: boolean): boolean =>
  (roundEvent && !!roomEventId && eventId === roomEventId) || isRoundEvent(eventId);

const VISIBLE_PHASES = new Set(['capturing', 'stalled', 'observing', 'paused']);

/**
 * P1369 — the offline state. Capture behaviour when the network drops was VERIFIED by reading
 * room-capture-context.tsx before writing this copy (the spec's blocking prerequisite): the
 * microphone keeps running (nothing stops capture on a network error), live-text slices fail and
 * the phase goes to `stalled`, and each 30 s archive chunk is retried 3 times (at 0 s, +2 s, +4 s)
 * and then DROPPED; there is no local persistence of those chunks. So words said while offline
 * may not be saved — the prototype's "will sync" line would be false. The bar must still say
 * transcription is running (P1307 D9).
 *
 * It keeps ONE control, a local "Stop microphone" (spec 2026-09-30, review A1): endMyCapture
 * releases the microphone before any server call (stopMedia runs first, synchronously; the tail
 * upload and the End RPC come after), so it works offline — pinned by
 * p1369-offline-stop-mic.test.tsx. Open needs the server and is not offered.
 * [FOUNDER DECISION: copy — PROPOSED, spec UI Contract]
 */
const OFFLINE_TEXT = '● Transcribing, but offline';
const OFFLINE_DETAIL = 'Words said while offline may not be saved.';
const OFFLINE_STOP = 'Stop microphone';
const OFFLINE_STOPPING = 'Stopping…';

const ICON_BUTTON =
  'inline-flex items-center justify-center h-10 w-10 rounded-md border border-blue-300 bg-white text-blue-900 hover:bg-blue-100 disabled:opacity-50';

/**
 * P1631: Clarify on the live recording. Shown only when the server said drafting is on (exactly true), the capture belongs to a chat (a roomId and a conversationId) and it is
 * capturing or paused; never offline (the offline bar has its own single control). The router-bound part is split out so the bar renders in places that have no router
 * while none of the conditions hold.
 */
const CLARIFY_PHASES = new Set(['capturing', 'paused']);
/** Every Stop on the bar is a press of Stop: in a call it stops the others too (P1711 review round 122). */
const BY_HAND = { stop: true } as const;

function RecordingClarifyPress({ roomId, conversationId, compact }: { roomId: string; conversationId: string; compact: boolean }) {
  const { press, pending } = useClarifyRecording(roomId, conversationId);
  return (
    <button type="button" onClick={press} disabled={pending} aria-label="Clarify" title="Clarify" data-testid="room-capture-bar-clarify"
      className={compact
        ? 'inline-flex items-center justify-center gap-1.5 h-10 min-w-10 px-2 sm:px-3 whitespace-nowrap text-sm font-medium rounded-md border border-blue-300 bg-white text-blue-900 hover:bg-blue-100 disabled:opacity-50'
        : 'flex items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md h-10 px-3 border border-blue-300 bg-white text-blue-900 hover:bg-blue-100 transition-colors disabled:opacity-50'}>
      <MirrorMark size="xs" />
      {/* the word shows from 640 px up; on a narrow phone the five controls only fit as icons (the aria-label and title carry the name) */}
      {compact ? <span data-testid="room-capture-bar-clarify-label" className="hidden sm:inline">Clarify</span> : 'Clarify'}
    </button>
  );
}

function RecordingClarifyButton({ compact }: { compact: boolean }) {
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  if (!eligible || available !== true) return null;
  return <RecordingClarifyPress roomId={roomId} conversationId={conversationId} compact={compact} />;
}

/** Below 640 px: name over status, small type, the status's leading space dropped at the line start and never wrapped
 *  (round 120 e2e: at 375 px "is transcribing" broke over two lines). */
const STACKED = 'max-sm:flex-col max-sm:text-xs max-sm:leading-tight max-sm:[&>span:last-child]:whitespace-nowrap';

/** Who started the transcript, while running, when this tab joined that person's transcript automatically in a call. */
function useStarter(roomId: string, kind: string): string | null {
  const startedBy = useAutoJoinedBy(roomId);
  return startedBy && kind === 'running' ? startedBy : null;
}

/** This chat's call is in view: its screen is open (covering whatever page is under it, so the bar there is hidden anyway),
 *  or the chat itself is the page. Elsewhere (the call minimised, another page) the "into {chat}" link still says where
 *  the text goes (review round 115, Gemini 7; round 116, GLM 5). */
function useCallInChat(conversationId: string): boolean {
  const call = useRoomCall();
  const { pathname } = useLocation();
  if (call?.conversationId !== conversationId) return false;
  const chatPage = chatPath(conversationId);
  return call.screenOpen || pathname === chatPage || pathname.startsWith(`${chatPage}/`);   // a thread in it counts too
}

/** The "into {chat}" link, or during this chat's call in view a spacer that keeps the controls where every other bar has
 *  them (review round 115, Gemini 6). Every bar renders inside the app's router, which the link itself needs. */
function ChatLinkOrSpacer({ roomId, conversationId, muted }: { roomId: string; conversationId: string; muted: boolean }) {
  const inCall = useCallInChat(conversationId);
  // P1802: muted, "Transcribing into {chat}" would contradict the words beside it (review round 7, visual QA at 1280 px).
  return inCall || muted ? <span aria-hidden="true" className="flex-1" /> : <CaptureChatLink roomId={roomId} conversationId={conversationId} className="min-w-0 flex-1 basis-0" />;
}

/** The short bar's words and how they sit in its row: the status, or who started the transcript (P1711), or the muted words
 *  (P1802). `muted` is the status itself, so whatever outranks it there (Stopping, a lost microphone) outranks it here too. */
function useCompactStatus(roomId: string) {
  const status = useCaptureStatus();
  const muted = status.kind === 'muted';
  // P1711 (founder, 2026-11-27): one line says who is transcribing. Joined automatically in a call, the starter's name
  // replaces the word; during this chat's call the "into {chat}" link is dropped, since the call already names the chat.
  const starter = useStarter(roomId, status.kind);
  const named = starter ? liveSessionLine(starter) : null;
  // A long name is cut short and "is transcribing" always shows, as on the call screen (review round 117, Gemini 5, Codex 7).
  // On a phone the controls leave room for the status alone, so the name went to nothing: there it sits above "is
  // transcribing" in small type, inside the row's height (round 119 visual QA at 375 px).
  const short = starter ? <LiveSessionText name={starter} className={STACKED} /> : SHORT[status.kind];
  // P1802: muted in the call, the words are the whole message. The meter has nothing to show and the destination reads
  // "Transcribing into …", so both step aside (in the bar); the words stay drawn below 360 px (no dot) and give way before
  // the controls do, as a starter's name does (visual QA at 375 and 320 px: the → was clipped, then only "Transcribing"
  // showed). Their own width first (no flex-1: a chat link beside them would take half), shrinking only when too narrow.
  const statusFit = muted ? 'min-w-0 truncate' : `max-[359px]:sr-only ${named ? 'min-w-0' : 'shrink-0'}`;
  return { status, named, short, muted, statusFit, title: named ?? (muted ? SHORT.muted : undefined) };
}

/**
 * The short bar — the ONLY form on ordinary pages (founder, 2026-10-02): the status in a few
 * words, the meter, ⓘ, and the three controls as icons. One look everywhere, no expand control
 * and no remembered state: the full detail is one tap away in the room (→). It is sticky, so a
 * recorder scrolling the feed always sees that capture is running (P1307 D9).
 */
function CompactCaptureBar({ roomId, roundEvent = false }: { roomId: string; roundEvent?: boolean }) {
  const { phase, open, endMyCapture, pauseMine, resumeMine, micLost, tapDown, stopping, reconnectMic, eventId, destination, conversationId, pausedForMute } = useRoomCapture();
  const needsReconnect = micLost || tapDown;   // nothing is being recorded: the one way back is this tap
  const paused = phase === 'paused';
  const { status, named, short, muted, statusFit, title } = useCompactStatus(roomId);
  return (
    // The starter's name reaches assistive tech too, and a name cut short shows in full on hover (review round 114, Gemini 7, GLM 13).
    <div role="status" aria-label={`Room transcription: ${named ?? status.text}`} data-testid="room-capture-bar" data-form="short"
      className="relative z-40 bg-blue-50 border-b border-blue-200 px-4 max-[359px]:px-2 py-1 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
      <div className="max-w-4xl mx-auto flex items-center gap-2 max-[359px]:gap-1" data-testid="room-capture-bar-row">
        {/* below 360 px the five controls and the word do not fit (320 px overflowed by 51 px): the word becomes a dot and keeps its text for assistive tech; the level meter steps aside */}
        {!muted && <span aria-hidden="true" data-testid="room-capture-bar-dot" data-warn={status.warn}
          className="hidden max-[359px]:inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-blue-700 data-[warn=true]:bg-red-700" />}
        <span data-warn={status.warn} className={`text-sm font-medium text-blue-900 data-[warn=true]:text-red-800 ${statusFit}`} data-testid="room-capture-bar-status" title={title}>{short}</span>
        <CaptureDestination destination={eventId || conversationId || muted ? null : destination} className="min-w-0 flex-1 basis-0" />
        {conversationId && !eventId && <ChatLinkOrSpacer roomId={roomId} conversationId={conversationId} muted={muted} />}
        {eventId && !roundEvent && <EventArrivalHint />}
        {/* With the starter's name on a phone, " is transcribing" needs about 80 px and the row left it 57 at 375 px: the meter
            steps aside there and the controls sit closer (round 120 e2e), as they already do below 360 px. */}
        {!muted && <LevelMeterFor phase={phase} compact hideBelowSm={!!named} />}
        <CaptureInfoButton forEvent={!!eventId} onOpenRoom={roundEvent ? open : undefined} message={roundEvent ? EVENT_IDLE_INFO : undefined} />
        {/* The controls never shrink: a squeezed row cut them under 40 px at 360 and 375 px with a name (round 124 visual QA);
            the name gives way instead. */}
        <div className={`ml-auto flex shrink-0 items-center gap-2 max-[359px]:gap-1 ${named ? 'max-sm:gap-1' : ''}`}>
          <ReconnectOrPause needsReconnect={needsReconnect} noToggle={phase === 'observing' || pausedForMute} paused={paused} stopping={stopping} onReconnect={() => void reconnectMic()} onToggle={paused ? resumeMine : pauseMine} />
          <RecordingClarifyButton compact />
          <ShortStopButton stopping={stopping} onStop={() => endMyCapture(roomId, BY_HAND)} />
          <button type="button" className={ICON_BUTTON} disabled={stopping} onClick={open} aria-label="Open the room" data-testid="room-capture-bar-open">
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** P1783: the short bar's icon Stop asks first when it would end the transcript for someone else. */
function ShortStopButton({ stopping, onStop }: { stopping: boolean; onStop: () => unknown }) {
  const question = useStopQuestion(onStop);
  return (
    <>
      <button type="button" className={`${ICON_BUTTON} hover:text-destructive active:text-destructive active:bg-destructive/10`} disabled={stopping || question.checking}
        onClick={() => void question.ask()} aria-label="Stop transcribing" data-testid="room-capture-bar-end">
        <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      </button>
      <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={onStop} />
    </>
  );
}

/** The arrival hint of an event's running bar (every event but a round event's). */
function EventArrivalHint() {
  return <span className="hidden min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground lg:block" title={EVENT_TEXT_ARRIVES_SHORT} data-testid="capture-event-hint">{EVENT_TEXT_ARRIVES_SHORT}</span>;
}

/** The level waveform, except in a tab that only observes (the capturing tab owns the microphone). In the short bar it steps aside below 360 px (P1631: five controls). */
function LevelMeterFor({ phase, compact = false, hideBelowSm = false }: { phase: string; compact?: boolean; hideBelowSm?: boolean }) {
  if (phase === 'observing') return null;
  const meter = <CaptureLevelMeter quiet active={phase === 'capturing' || phase === 'stalled'} />;
  return compact ? <span data-testid="room-capture-bar-meter" className={`inline-flex max-[359px]:hidden ${hideBelowSm ? 'max-sm:hidden' : ''}`}>{meter}</span> : meter;
}

/** The one recorder control: Reconnect when nothing is being recorded, else Pause or Resume; none in an observing tab, and
 *  none while muted in the call (P1802: unmuting is the way back, so a Resume there would do nothing). */
function ReconnectOrPause({ needsReconnect, noToggle, paused, stopping, onReconnect, onToggle }: { needsReconnect: boolean; noToggle: boolean; paused: boolean; stopping: boolean; onReconnect: () => void; onToggle: () => void }) {
  if (needsReconnect) {
    return (
      <button type="button" className={ICON_BUTTON} disabled={stopping} onClick={onReconnect} aria-label="Reconnect mic" data-testid="capture-reconnect">
        <Mic className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  }
  if (noToggle) return null;
  return (
    <button type="button" className={ICON_BUTTON} disabled={stopping} onClick={onToggle} aria-label={paused ? 'Resume' : 'Pause'} aria-pressed={paused}>
      {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}

/**
 * P1592: the place the last stored line belongs to, as a place name ("Round 2 · Anna & Ben", or the
 * event's title). Comes from the server's answer to the last stored line, never from the client's
 * own reading of the seating. Renders nothing until a line has told us (and after a restore).
 */
function CaptureDestination({ destination, className = '' }: { destination: SliceDestination | null; className?: string }) {
  const label = destination?.label;
  if (!label) return null;
  return (
    <span data-testid="capture-destination" title={label}
      className={`truncate text-sm text-blue-800 ${className}`}>
      {label}
    </span>
  );
}

/** The offline form of the running bar: one local "Stop microphone". */
function OfflineCaptureBar({ roomId }: { roomId: string }) {
  const { endMyCapture } = useRoomCapture();
  // Offline, the End RPC fails or hangs after the microphone is already off; until it settles the
  // phase does not change, so the button says the stop is under way instead of inviting a retap.
  const [stopping, setStopping] = useState(false);
  return (
    <SessionBar
      tone="offline"
      testId="room-capture-bar"
      ariaLabel="Room transcription active"
      text={OFFLINE_TEXT}
      detail={OFFLINE_DETAIL}
      secondary={{
        label: stopping ? OFFLINE_STOPPING : OFFLINE_STOP,
        disabled: stopping,
        testId: 'room-capture-bar-stop',
        onClick: () => {
          setStopping(true);
          void Promise.resolve(endMyCapture(roomId, BY_HAND)).finally(() => setStopping(false));
        },
      }}
    />
  );
}

export function RoomCaptureBar({ short = false, roomEventId, roundEvent = false }: { short?: boolean; /** The event whose room draws this bar: with `roundEvent`, a round event's one-line info. */ roomEventId?: string; /** A round event (the sales mastermind): the info says only where the table's words go. */ roundEvent?: boolean }) {
  const { phase, roomId, open, endMyCapture, manualPaused, pausedByLiveRecord, pausedForMute, eventId, destination } = useRoomCapture();
  const { offline } = useConnectivity();
  const status = useCaptureStatus();
  // A round event's bars (compact or full) say the same one-line info.
  const isRound = isRoundBar(eventId, roomEventId, roundEvent);
  // The full bar (the call minimised onto a page with no bar slot) names the starter as the short one does (round 120, Codex 4).
  const starter = useStarter(roomId ?? '', status.kind);

  if (!VISIBLE_PHASES.has(phase) || !roomId) return null;
  // Of the pauses, only those the person can see and undo render (D3/D13 for the rest): their own, a /live record, and
  // P1802's mute in a call (undone by unmuting).
  if (phase === 'paused' && !manualPaused && !pausedByLiveRecord && !pausedForMute) return null;

  if (short && !offline) return <CompactCaptureBar roomId={roomId} roundEvent={isRound} />;

  if (offline) return <OfflineCaptureBar roomId={roomId} />;

  return (
    <SessionBar
      testId="room-capture-bar"
      ariaLabel={starter ? `Room transcription: ${liveSessionLine(starter)}` : 'Room transcription active'}
      showDot={false}
      text={
        <span className="flex min-w-0 items-center gap-2">
          {starter
            ? <span className="min-w-0" title={liveSessionLine(starter)} data-testid="room-capture-bar-status"><LiveSessionText name={starter} /></span>
            : <span data-warn={status.warn} className="data-[warn=true]:text-red-800 shrink-0">{status.text}</span>}
          <CaptureDestination destination={eventId || status.kind === 'muted' ? null : destination} />
        </span>
      }
      adornment={
        <>
          <LevelMeterFor phase={phase} />
          <CaptureInfoButton forEvent={!!eventId} onOpenRoom={isRound ? open : undefined} message={isRound ? EVENT_IDLE_INFO : undefined} />
        </>
      }
      extra={
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <PauseResumeButton />
          <RecordingClarifyButton compact={false} />
          <StopCaptureButton onClick={() => endMyCapture(roomId, BY_HAND)} testId="room-capture-bar-end" />
          <OpenRoomButton onClick={open} testId="room-capture-bar-open" />
        </div>
      }
    />
  );
}

/**
 * An in-flow place for the bar, where the page's own chrome leaves room for one — the landing
 * layout under its nav, the room page under its header. While at least one slot is mounted the
 * App-level fallback stays out of the way, so the bar is never drawn twice.
 */
export function RoomCaptureBarSlot({ topNav = 'all' }: {
  /**
   * P1512: which widths have a fixed top nav for the bar to stick under. `all` is every page with
   * the top nav; the signed-in shell has none on desktop (`phone`: only below lg, on focus pages)
   * or none anywhere (`none`: the bottom bar carries the phone).
   */
  topNav?: BarTopNav;
} = {}) {
  const { registerBarSlot, barVisible } = useRoomCapture();
  // The nav moves down exactly when the offline STRIP shows — read the same signal it reads.
  const offline = useOfflineStripShown();
  // The event room draws the bar itself, under its tabs row; the slot stays registered (no fallback) but draws nothing.
  const claimed = useRoomBarClaimed();
  const inCallBar = useCaptureInCallBar();
  useLayoutEffect(() => registerBarSlot(), [registerBarSlot]);
  // P1388 (founder, 2026-10-02): the short bar, stuck under the fixed nav — so a recorder
  // browsing the feed always sees that capture is running (D9) and can pause it.
  // Offline, the nav sits 1.75rem lower under the offline strip (simple-navigation.tsx).
  return barVisible && !claimed && !inCallBar ? (
    // data-testid: the event room measures this slot (any form of the bar) to pin its own head below it (P1429 A4).
    <div data-testid="room-capture-slot" className={`sticky z-30 ${barStickyTop(topNav, offline)}`}>
      <RoomCaptureBar short />
    </div>
  ) : null;
}

/**
 * P1323 R6: CLAIM the slot and draw NOTHING.
 *
 * `/transcribe/:code`'s running-room view already carries its own "End Session" in the page
 * header, its own listening indicator and the live transcript. The bar underneath it was a
 * second end-control plus an "Open" button pointing at the page it was drawn on.
 *
 * DELETING the page's slot does the OPPOSITE of what it looks like, and this is the whole
 * reason this component exists. `RoomCaptureBarFallback` is mounted app-wide (App.tsx) and
 * fires whenever `barSlotCount === 0`. The layout's own slot is already gated off for this
 * route (`clarity-landing-layout.tsx`, `!isLivePage`, and `isLivePage` covers
 * `/transcribe/`), so the page's slot is the ONLY one here. Remove it and the count drops to
 * zero, the fallback fires, and the same bar comes back as a `sticky top-0 z-[45]` overlay —
 * the duplicate relocated, not removed.
 *
 * So: keep the registration, drop the render. D9 ("capture never runs with no indicator") is
 * SATISFIED, not weakened — the room page's own indicator is a stronger signal than the bar.
 * And D9 stays a RULE rather than a route list: nothing here knows which route it is on. A
 * route check inside the fallback was the rejected alternative, because the next page with
 * its own header would reproduce this bug.
 */
export function RoomCaptureBarClaimSilent() {
  const { registerBarSlot } = useRoomCapture();
  useLayoutEffect(() => registerBarSlot(), [registerBarSlot]);
  return null;
}

/**
 * D9 as a rule, not a route list: on any route that mounts no slot — chrome-free letter pages,
 * ?embed=true, routes outside the layout — the bar still renders, in flow at the top of the
 * document, above the page's own content.
 */
export function RoomCaptureBarFallback() {
  const { barSlotCount, barVisible } = useRoomCapture();
  const inCallBar = useCaptureInCallBar();
  const bar = barSlotCount > 0 || !barVisible || inCallBar ? null : (
    <div className="sticky top-0 z-[45]">
      <RoomCaptureBar />
    </div>
  );
  // Mounted once at the app level next to the bar: the "Transcript ready" toast (it needs the router, the provider and
  // no slot), and P1822's transcription-limit notice, which outlives the bar when the capture stops for the plan, and P1845's early warning.
  return <><TranscriptReadyWatcher /><TranscriptionLimitNotice /><PlanUsageWarning />{bar}</>;
}

/**
 * P1337 (founder, 2026-10-05): in the event room only, the transcription banner has an idle state —
 * nothing is running, so it offers one quiet "Transcribe". The tap is the consent (nothing is
 * pre-selected, P1307 D12) and the only place transcription starts in the event room (walkthrough
 * 7). Once capture runs, this disappears and today's running banner takes its place; outside the
 * event room nothing changes.
 */
const IDLE_TEXT = NOT_TRANSCRIBING;
/** Never breaks: a 320 px phone put "Not" and "transcribing" on two lines beside the button. */
const idleLabel = <span className="whitespace-nowrap">{IDLE_TEXT}</span>;
/**
 * What the tap does — the switch's description from the old start screen — and the terms reminder
 * that switch carried (founder, 2026-09-14), now that this tap is the only way in (walkthrough 7).
 */
const IDLE_DETAIL = `${EVENT_TRANSCRIBE_FIRST_SENTENCE} Transcription follows our Terms and Privacy Policy.`;

export function RoomTranscribeIdleBar({
  eventId,
  displayName,
  onFailed,
  roundUpdates = false,
  emphasize = false,
}: {
  eventId: string;
  displayName: string;
  onFailed: () => void;
  /** P1529 D13: this event's round words feed the owner's next version, so the tap says so. */
  roundUpdates?: boolean;
  /** Round events: a round is running and I am seated, so "Start transcribing" is the filled primary. */
  emphasize?: boolean;
}) {
  const capture = useRoomCapture();
  const { offline } = useConnectivity();
  // Stopping leaves the person asking "did it work?": say when the text comes (founder, solo test 2026-11-02). Not on a round event's bar (button and info only).
  const capturing = capture.isCapturingForEvent(eventId);
  const [stopped, setStopped] = useState(false);
  const wasCapturing = useRef(capturing);
  useEffect(() => {
    if (wasCapturing.current && !capturing) setStopped(true);
    if (capturing) setStopped(false);
    wasCapturing.current = capturing;
  }, [capturing]);
  // The mic never opened: there is no text to promise.
  const failed = useCallback(() => { setStopped(false); onFailed(); }, [onFailed]);
  const { start, starting } = useStartRoomCapture(eventId, displayName, failed);
  const busyPhase = capture.phase === 'starting' || capture.phase === 'ending';
  // Founder, solo test 2026-11-02: one bar on screen. Whatever capture is running (this event's or any other),
  // the running bar is the bar; the idle one never shows beside it.
  const running = VISIBLE_PHASES.has(capture.phase);
  if (offline || busyPhase || capturing || running) return null;
  const primary = {
    label: starting ? 'Starting…' : START_TRANSCRIBING,
    emphasis: roundUpdates && emphasize,
    description: roundUpdates ? `${EVENT_TRANSCRIBE_FIRST_SENTENCE} ${ROUND_UPDATE_CONSENT} Transcription follows our Terms and Privacy Policy.` : IDLE_DETAIL,
    disabled: starting,
    testId: 'room-transcribe-start',
    onClick: start,
  };
  return (
    <SessionBar
      tone="idle"
      testId="room-transcribe-idle"
      ariaLabel="Room transcription"
      // A round event's idle bar says only what someone can act on: the button and the ⓘ (no status words, no arrival line). Every other event keeps its words.
      text={roundUpdates ? null : stopped ? <>{idleLabel}. {EVENT_TEXT_ARRIVES_SHORT}</> : idleLabel}
      // Walkthrough 9: the same ⓘ as the running bar — what is recorded and where it goes, one tap
      // away before anyone starts, without a line of small print on every page.
      adornment={<CaptureInfoButton forEvent message={roundUpdates ? EVENT_IDLE_INFO : undefined} />}
      primary={primary}
    />
  );
}
