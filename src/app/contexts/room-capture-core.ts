/**
 * @file room-capture-core.ts
 * @description P1307 Architecture Decision 7 — the pure half of room capture: the state
 * machine, the pause/resume predicates, the one-capture-per-browser lock, and the constants
 * those encode. Everything here is testable without a microphone, an AudioContext or a
 * Supabase client, and this module deliberately imports none of them.
 *
 * Kept apart from room-capture-context.tsx for a concrete reason, not tidiness: the Supabase
 * client takes a Web Lock of its own when it loads (its auth token lock), so any module that
 * imports it makes "exactly one lock request, for this room" unobservable.
 */
import { getActiveSessionFromStorage } from '@/app/contexts/live-session-context';

// ─── Constants ───────────────────────────────────────────────────────────────

/** Decision 2 correction: the paused heartbeat. Must stay well inside the sweep's 10 minutes. */
export const PAUSED_HEARTBEAT_INTERVAL_MS = 2 * 60_000;

/**
 * P1604 rule 8: the ROOM's cap, from the room's creation (it replaced D11's per-person clock).
 * MUST equal ROOM_MAX_DURATION_MINUTES (transcribe-slice) and MEMBER_CAPTURE_MAX_MINUTES
 * (gcs-signed-url); the sweep rolls a room into Part 2 at 176 minutes, just inside it. A dev build
 * may shorten it via VITE_P1307_CAPTURE_CAP_MINUTES so the cap AC can be exercised in minutes; a
 * production build ignores the override.
 */
export const CAPTURE_CAP_MINUTES = (() => {
  const override = Number(import.meta.env.VITE_P1307_CAPTURE_CAP_MINUTES);
  return import.meta.env.DEV && Number.isFinite(override) && override > 0 ? override : 180;
})();

/** One full slice queue's worth of failed or dropped slices — the room page's own threshold. */
export const STALL_AFTER_CONSECUTIVE_FAILURES = 3;

// ─── State machine ───────────────────────────────────────────────────────────

export type CapturePhase = 'idle' | 'starting' | 'capturing' | 'paused' | 'stalled' | 'ending' | 'observing';

export interface CaptureState {
  phase: CapturePhase;
  roomId: string | null;
  consecutiveFailures: number;
  roomCode?: string | null;
  memberId?: string | null;
  eventId?: string | null;
  /** P1604: the chat this room belongs to, if any. Identity for "is this the same place" (rule 9). */
  conversationId?: string | null;
  /** P1604 rule 8: the room's clock. */
  roomCreatedAt?: string | null;
  joinedAt?: string | null;
  /** Why a running capture paused (the PAUSE_REQUESTED reason); cleared on resume. P1802 reads it to know a mute's own pause. */
  pauseReason?: string | null;
}

export interface CaptureRoomInfo {
  id: string;
  code: string;
  eventId: string | null;
  conversationId?: string | null;
  roomCreatedAt?: string | null;
}

export interface CaptureMemberInfo {
  id: string;
  /** The consent gate: capture starts only when the server has recorded consent. */
  consentGivenAt?: string | null;
  joinedAt?: string | null;
}

export type CaptureAction =
  | { type: 'JOIN_REQUESTED'; roomId?: string | null; eventId?: string | null; conversationId?: string | null }
  /** P1604 rule 8: the 3-hour roll moved this person into the next room; the capture carries on. */
  | { type: 'MOVED'; room: CaptureRoomInfo; member: CaptureMemberInfo }
  | { type: 'JOIN_SUCCEEDED'; member: CaptureMemberInfo; room?: CaptureRoomInfo; observeOnly?: boolean }
  | { type: 'JOIN_FAILED'; message: string }
  | { type: 'ATTACH'; room: CaptureRoomInfo; member: CaptureMemberInfo; observeOnly: boolean; paused?: boolean }
  | { type: 'LOCK_ACQUIRED' }
  | { type: 'PAUSE_REQUESTED'; reason: string }
  | { type: 'RESUME_REQUESTED' }
  | { type: 'SLICE_SUCCEEDED' }
  | { type: 'SLICE_FAILED' }
  | { type: 'SLICE_REFUSED_410' }
  | { type: 'END_REQUESTED' }
  | { type: 'TEARDOWN_COMPLETE' }
  | { type: 'AUTH_CHANGED' };

export const INITIAL_CAPTURE_STATE: CaptureState = {
  phase: 'idle',
  roomId: null,
  consecutiveFailures: 0,
  roomCode: null,
  memberId: null,
  eventId: null,
  conversationId: null,
  roomCreatedAt: null,
  joinedAt: null,
};

/** Phases in which a capture exists for this person, whether or not this tab holds the mic. */
export const LIVE_PHASES: ReadonlySet<CapturePhase> = new Set(['capturing', 'stalled', 'paused', 'observing']);

function running(
  state: CaptureState,
  room: CaptureRoomInfo | undefined,
  member: CaptureMemberInfo,
  phase: CapturePhase,
): CaptureState {
  return {
    ...state,
    phase,
    roomId: room?.id ?? state.roomId,
    roomCode: room?.code ?? state.roomCode ?? null,
    eventId: room ? room.eventId : state.eventId ?? null,
    conversationId: room ? room.conversationId ?? null : state.conversationId ?? null,
    roomCreatedAt: room ? room.roomCreatedAt ?? null : state.roomCreatedAt ?? null,
    memberId: member.id,
    joinedAt: member.joinedAt ?? state.joinedAt ?? null,
    consecutiveFailures: 0,
  };
}

/** The state a join request starts from. */
function startingState(action: Extract<CaptureAction, { type: 'JOIN_REQUESTED' }>): CaptureState {
  return {
    ...INITIAL_CAPTURE_STATE, phase: 'starting', roomId: action.roomId ?? null, eventId: action.eventId ?? null,
    conversationId: action.conversationId ?? null,
  };
}

/** P1604 rule 8: only a capture that exists moves, and it keeps its phase: a paused person stays paused in the next room. */
function movedState(state: CaptureState, action: Extract<CaptureAction, { type: 'MOVED' }>): CaptureState {
  return LIVE_PHASES.has(state.phase) ? running(state, action.room, action.member, state.phase) : state;
}

/** A reload re-attaches only to a consented seat. A seat the server holds as paused comes back paused (a reload does not un-pause it). */
function attachedState(state: CaptureState, action: Extract<CaptureAction, { type: 'ATTACH' }>): CaptureState {
  if (state.phase !== 'idle' || !action.member.consentGivenAt) return state;
  return running(state, action.room, action.member, action.observeOnly ? 'observing' : action.paused ? 'paused' : 'capturing');
}

export function captureReducer(state: CaptureState, action: CaptureAction): CaptureState {
  switch (action.type) {
    case 'JOIN_REQUESTED':
      return state.phase === 'idle' ? startingState(action) : state;

    case 'JOIN_SUCCEEDED':
      if (state.phase !== 'starting') return state;
      // A member row without consent_given_at never starts capture.
      if (!action.member.consentGivenAt) return { ...INITIAL_CAPTURE_STATE };
      return running(state, action.room, action.member, action.observeOnly ? 'observing' : 'capturing');

    case 'JOIN_FAILED':
      return state.phase === 'starting' ? { ...INITIAL_CAPTURE_STATE } : state;

    case 'ATTACH':
      return attachedState(state, action);

    case 'MOVED':
      return movedState(state, action);

    case 'LOCK_ACQUIRED':
      return state.phase === 'observing' ? { ...state, phase: 'capturing', consecutiveFailures: 0 } : state;

    case 'PAUSE_REQUESTED':
      return state.phase === 'capturing' || state.phase === 'stalled'
        ? { ...state, phase: 'paused', consecutiveFailures: 0, pauseReason: action.reason }
        : state;

    case 'RESUME_REQUESTED':
      // Pausing never STARTS a capture that was not running.
      return state.phase === 'paused' ? { ...state, phase: 'capturing', pauseReason: null } : state;

    case 'SLICE_SUCCEEDED':
      return state.phase === 'capturing' || state.phase === 'stalled'
        ? { ...state, phase: 'capturing', consecutiveFailures: 0 }
        : state;

    case 'SLICE_FAILED': {
      if (state.phase !== 'capturing' && state.phase !== 'stalled') return state;
      const consecutiveFailures = state.consecutiveFailures + 1;
      return {
        ...state,
        consecutiveFailures,
        phase: consecutiveFailures >= STALL_AFTER_CONSECUTIVE_FAILURES ? 'stalled' : state.phase,
      };
    }

    case 'SLICE_REFUSED_410':
    case 'END_REQUESTED':
      return state.phase === 'idle' ? state : { ...state, phase: 'ending' };

    case 'TEARDOWN_COMPLETE':
    case 'AUTH_CHANGED':
      return { ...INITIAL_CAPTURE_STATE };
  }
}

// ─── Pause / resume predicates ───────────────────────────────────────────────

/** D3: room capture pauses on /live and /live/:code — and nowhere that merely starts with "live". */
export function shouldPauseForLocation(pathname: string): boolean {
  return /^\/live(\/|$)/.test(pathname);
}

/** The resume gate's second half: a /live session is still active in this browser
 *  (`cp_active_session`, localStorage), e.g. after browser Back out of a session. */
export function hasActiveLiveSession(): boolean {
  return getActiveSessionFromStorage() !== null;
}

// ─── One capture per browser ─────────────────────────────────────────────────

export interface CaptureLock {
  acquired: boolean;
  release: () => void;
}

/**
 * Web Locks: an exclusive, non-blocking lock per room. Released automatically when the tab
 * closes or crashes, so there is no lease to expire. A second tab's request resolves "not
 * acquired" at once and that tab observes. A browser without the API cannot coordinate tabs;
 * it captures, which is the pre-P1307 behaviour.
 */
export async function acquireCaptureLock(roomId: string): Promise<CaptureLock> {
  if (typeof navigator === 'undefined' || !navigator.locks) return { acquired: true, release: () => {} };
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const acquired = await new Promise<boolean>((resolve) => {
    void navigator.locks
      .request(`cp-room-capture-${roomId}`, { mode: 'exclusive', ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return held;
      })
      .catch(() => resolve(false));
  });
  return { acquired, release: acquired ? release : () => {} };
}

// ─── P1388: the manual pause ─────────────────────────────────────────────────

export interface PauseInputs {
  phase: CapturePhase;
  /** On /live or an immersive letter screen. */
  pauseLocation: boolean;
  explainBackHolds: number;
  liveSessionActive: boolean;
  /** The recorder tapped Pause and has not tapped Resume. */
  manualPaused: boolean;
  /** The person tapped Resume: a leftover /live record no longer holds the pause. */
  userResumed?: boolean;
  /** P1802: this person is muted in a call. Held until unmute; a tapped Resume does not override it. */
  callMuted?: boolean;
}

/**
 * The one pause/resume rule. P1388 adds `manualPaused`: before it, any `paused` phase with no
 * automatic reason was resumed on the next render, so a hand-pressed Pause would have been
 * undone at once (spec open question 2). A manual pause is a reason like the others — and a
 * manual Resume removes only that reason, so it never overrides /live or an explain-back.
 */
export function decidePauseTransition(i: PauseInputs): 'pause' | 'resume' | null {
  const wantPaused =
    !!i.callMuted ||
    i.manualPaused ||
    i.pauseLocation ||
    i.explainBackHolds > 0 ||
    (i.phase === 'paused' && i.liveSessionActive && !i.userResumed);
  if ((i.phase === 'capturing' || i.phase === 'stalled') && wantPaused) return 'pause';
  if (i.phase === 'paused' && !wantPaused) return 'resume';
  return null;
}

/**
 * P1388: input below this RMS for SILENCE_WARN_AFTER_MS reads as "no sound reaching the
 * recording". Set at near-digital-zero on purpose: a quiet room with a lavalier still has a
 * noise floor well above it, while a track iOS has muted (screen lock, backgrounded tab) or
 * a disconnected source delivers exact zeros. So this flags a dead input, not a pause in talk.
 */
export const SILENCE_RMS_FLOOR = 0.0001;
export const SILENCE_WARN_AFTER_MS = 8_000;


// ─── P1604: identity and the room's clock ────────────────────────────────────

/** What a start asks for. A room (a code) outranks a chat, a chat outranks an event; neither is a plain start. */
export interface CaptureTarget {
  room?: { id: string } | null;
  conversationId?: string | null;
  eventId?: string | null;
}

/**
 * Rule 9: is a start the capture that already exists? Compares room or conversation identity, never `eventId` alone:
 * eventId is null for every plain chat, so comparing it made two different chats "the same". A plain start (no room, chat
 * or event) is a new room every time, so it is never the same.
 */
export function isSameCaptureTarget(
  current: Pick<CaptureState, 'roomId' | 'conversationId' | 'eventId'>,
  target: CaptureTarget,
): boolean {
  if (target.room) return current.roomId === target.room.id;
  if (target.conversationId) {
    return current.conversationId === target.conversationId
      || (!!target.eventId && current.eventId === target.eventId);
  }
  if (target.eventId) return current.eventId === target.eventId;
  return false;
}

/** Rule 8: milliseconds left on the room's clock. Falls back to the member's joined_at for a capture stored before the
 *  room's time was kept. Never negative. */
export function captureCapRemainingMs(
  clock: { roomCreatedAt?: string | null; joinedAt?: string | null },
  now: number,
): number {
  const start = clock.roomCreatedAt ?? clock.joinedAt;
  if (!start) return CAPTURE_CAP_MINUTES * 60_000;
  return Math.max(0, new Date(start).getTime() + CAPTURE_CAP_MINUTES * 60_000 - now);
}

/** The room a live capture state describes, in the shape callers of startCapture get. */
export function viewOfCapture(state: CaptureState): CaptureRoomInfo {
  return {
    id: state.roomId ?? '', code: state.roomCode ?? '', eventId: state.eventId ?? null,
    conversationId: state.conversationId ?? null, roomCreatedAt: state.roomCreatedAt ?? null,
  };
}
