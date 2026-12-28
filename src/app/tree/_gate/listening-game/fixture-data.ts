/**
 * @file fixture-data.ts
 * @description The gate fixture's fake people, round, checks and game state (GateFixture.tsx). Obviously fake values only.
 */
import { createSliderSaver } from '@/app/hooks/slider-saver';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

export const FAKE_AUTHORS: Record<string, ChatAuthor> = {
  'user-id-1': { id: 'user-id-1', name: 'Test Speaker', slug: 'test-speaker', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-2': { id: 'user-id-2', name: 'Test Listener', slug: 'test-listener', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-3': { id: 'user-id-3', name: 'Test Member', slug: 'test-member', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-4': { id: 'user-id-4', name: 'Test Guest', slug: 'test-guest', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-5': { id: 'user-id-5', name: 'Test Observer A', slug: 'test-obs-a', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-6': { id: 'user-id-6', name: 'Test Observer B', slug: 'test-obs-b', avatarUrl: null, avatarColor: null, hasPledged: true },
  // AC 242: the zero-scroll check runs up to 9 tiles.
  'user-id-7': { id: 'user-id-7', name: 'Test Observer C', slug: 'test-obs-c', avatarUrl: null, avatarColor: null, hasPledged: false },
  'user-id-8': { id: 'user-id-8', name: 'Test Observer D', slug: 'test-obs-d', avatarUrl: null, avatarColor: null, hasPledged: true },
  'user-id-9': { id: 'user-id-9', name: 'Test Observer E', slug: 'test-obs-e', avatarUrl: null, avatarColor: null, hasPledged: false },
};

export const AUTHOR_NAMES = Object.fromEntries(Object.entries(FAKE_AUTHORS).map(([k, v]) => [k, v.name]));

export const MAX_TILES = 90;

/** The nine named people, then `user-id-10`… up to a full 90-person meeting. */
function tileIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `user-id-${i + 1}`);
}

/** P1909 (`video=faces`): a drawn camera picture in a phone camera's shape, so a screenshot shows what a picture covers. */
function drawnCamera(id: string): NonNullable<CallTile['video']> {
  let stream: MediaStream | null = null;
  const draw = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 360, height: 640 });
    const g = canvas.getContext('2d');
    if (!g) return new MediaStream();
    const hue = (Number(id.replace(/\D/g, '')) * 67) % 360;
    const disc = (x: number, y: number, r: number, colour: string) => { g.fillStyle = colour; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
    const paint = () => {
      g.fillStyle = `hsl(${hue} 45% 62%)`;
      g.fillRect(0, 0, 360, 640);
      disc(180, 620, 170, `hsl(${hue} 40% 35%)`);
      disc(180, 300, 95, '#e8c39e');
      disc(148, 285, 9, '#333');
      disc(212, 285, 9, '#333');
      g.fillRect(150, 345, 60, 6);
    };
    paint();
    setInterval(paint, 500);
    return canvas.captureStream(2);
  };
  return {
    attach: (el: HTMLVideoElement) => { stream ??= draw(); el.srcObject = stream; return el; },
    detach: (el: HTMLVideoElement) => { el.srcObject = null; return []; },
  } as unknown as NonNullable<CallTile['video']>;
}
const cameras = new Map<string, NonNullable<CallTile['video']>>();
const cameraOf = (id: string) => { const c = cameras.get(id) ?? drawnCamera(id); cameras.set(id, c); return c; };

/** P1776: a stand-in camera track (a blank video element), so the one-on-one stage shows its small self view. */
const FAKE_VIDEO_TRACK = { attach: (el: HTMLElement) => el, detach: () => [] } as unknown as NonNullable<CallTile['video']>;

export function makeTiles(count: number, localId: string, speakingId?: string, withVideo: boolean | 'faces' = false): CallTile[] {
  return tileIds(count)
    .map((id, idx) => ({
      identity: id,
      name: FAKE_AUTHORS[id]?.name ?? `Test Person ${idx + 1}`,
      isLocal: id === localId,
      isSpeaking: id === speakingId,
      micMuted: idx === 3,
      video: withVideo === 'faces' ? cameraOf(id) : withVideo ? FAKE_VIDEO_TRACK : null,
    }));
}

/** The parts of a call the screen reads. */
export function makeFakeCall(tiles: CallTile[], sharer?: 'me' | 'them' | 'screen'): UseCall {
  const noop = async () => {};
  const from = sharer && tiles.find((t) => t.isLocal === (sharer === 'me'));
  return {
    status: 'in-call',
    canShare: true,
    sharing: sharer === 'me',
    sharePending: false,
    shareRefused: false,
    share: from ? { identity: from.identity, name: from.name, isLocal: from.isLocal, video: sharer === 'screen' ? FAKE_VIDEO_TRACK : null } : null,
    toggleShare: noop,
    failure: null,
    muted: false,
    cameraOn: false,
    cameraPending: false,
    cameraError: false,
    cameraSendFailed: false,
    micLost: false,
    audioBlocked: false,
    tiles,
    join: noop,
    leave: noop,
    endedByServer: noop,
    toggleMute: noop,
    toggleCamera: noop,
    reacquireMic: noop,
    startAudio: noop,
    deviceError: null,
    switchMic: async () => true,
    switchCamera: async () => true,
    setSpeaker: async () => true,
    deviceInUse: () => null,
  } as unknown as UseCall;
}

/** No revealed number yet: the request is open, or accepted and waiting for the Listener's answer. */
function isUnanswered(phase: string): boolean {
  return ['incoming-request', 'asked', 'number-needed', 'speaker-waiting', 'listener-answer'].includes(phase);
}

export function viewerFor(phase: string): string {
  if (phase === 'watcher-thread' || phase === 'others') return 'user-id-3';
  if (phase === 'host-watcher') return 'user-id-5';
  return phase === 'incoming-request' || phase === 'listener-answer' ? 'user-id-2' : 'user-id-1';
}

export const FIXTURE_POINT_ID = '00000000-0000-4000-8000-000000000001';

/** Phases in which nobody runs a round. */
const NO_ROUND = ['cards-down', 'alone', 'drafting', 'two-idle', 'before-yes'];

export const FIXTURE_STORY_ID = '00000000-0000-4000-8000-000000000002';

export function buildFixtureRound(phase: string, withPoint = false, withStory = false): ListeningRound | null {
  if (NO_ROUND.includes(phase)) return null;
  const isPending = phase === 'incoming-request' || phase === 'asked';
  const is10 = phase === 'verified-10';
  return {
    id: 'round-id-1',
    callId: 'call-id-1',
    conversationId: 'conv-id-1',
    eventId: 'event-id-1',
    threadRootId: 'root-msg-1',
    pointId: withPoint ? FIXTURE_POINT_ID : null,
    storyId: withStory ? FIXTURE_STORY_ID : null,
    starterId: 'user-id-1',
    partnerId: 'user-id-2',
    speakerId: 'user-id-1',
    listenerId: 'user-id-2',
    speakerCard: 'speaker',
    listenerCard: 'listener',
    status: isPending ? 'pending' : 'active',
    currentCheckIndex: 1,
    speakerSlider: isUnanswered(phase) ? null : is10 ? 10 : 8,
    listenerSlider: isUnanswered(phase) ? null : is10 ? 10 : 5,
    verified10At: is10 ? '2026-01-01T12:04:00Z' : null,
    lastRingBy: phase === 'ring-active' ? 'user-id-4' : null,
    lastRingAt: phase === 'ring-active' ? '2026-01-01T12:01:00Z' : null,
    stateVersion: 2,
    ringSeq: phase === 'ring-active' ? 1 : 0,
    endedBy: null,
    endReason: null,
    createdAt: '2026-01-01T12:00:00Z',
    acceptedAt: isPending ? null : '2026-01-01T12:00:10Z',
    endedAt: null,
    badgeAgreedAt: null,
  };
}

export function buildFixtureChecks(phase: string, openRound: ListeningRound | null): ListeningCheck[] {
  if (!openRound) return [];
  const isPending = isUnanswered(phase);
  return [
    {
      id: 'check-1',
      roundId: 'round-id-1',
      conversationId: 'conv-id-1',
      checkIndex: 1,
      askedBy: 'user-id-1',
      speakerId: 'user-id-1',
      listenerId: 'user-id-2',
      speakerAnswered: !isPending || phase === 'speaker-waiting' || phase === 'listener-answer',
      listenerAnswered: !isPending,
      speakerRating: isPending ? null : 8,
      listenerRating: isPending ? null : 4,
      verifiedUnderstanding: isPending ? null : 4,
      ratingGap: isPending ? null : 4,
      revealedAt: isPending ? null : '2026-01-01T12:02:00Z',
      createdAt: '2026-01-01T12:00:00Z',
    },
  ];
}

/** P1950: no save lands here, so a moved slider stays and shows "Not saved yet". */
const offlineSlider = createSliderSaver({ send: () => Promise.reject(new Error('offline')), onSaved: () => {}, onRefused: () => {}, inCall: true });

export function buildFixtureGame(phase: string, openRound: ListeningRound | null, checks: ListeningCheck[]): ListeningGameState {
  const noop = async () => {};
  const yes = async () => true;
  const activeRound = openRound?.status === 'active' ? openRound : null;
  return {
    enabled: true,
    eventId: 'event-id-1',
    hostId: 'user-id-5',
    isHost: phase === 'host-watcher',
    // P1776 `before-yes` (one-on-one, only the other person has said yes): you have not.
    optedInIds: phase === 'before-yes' ? new Set(['user-id-2']) : new Set(['user-id-1', 'user-id-2', 'user-id-3', 'user-id-6']),
    // D40: one person said no, the rest of the six read "Undecided".
    optedOutIds: new Set(['user-id-4']),
    selfOptedIn: phase !== 'before-yes',
    rosterLoaded: true,
    selfRoomMemberId: 'member-1',
    openRound,
    activeRound,
    rounds: openRound ? [openRound] : [],
    checksByRound: openRound ? new Map([[openRound.id, checks]]) : new Map(),
    drafting: phase === 'drafting',
    draftPartnerId: phase === 'drafting' ? 'user-id-2' : null,
    draftPointId: null,
    draftStoryId: null,
    draftCanvasId: null,
    declineFormOpen: false,
    ringingUserId: phase === 'ring-active' ? 'user-id-4' : null,
    busyAction: null,
    openDraft: () => {},
    cancelDraft: () => {},
    selectDraftPartner: () => {},
    selectDraftTopic: () => {},
    openDeclineForm: () => {},
    closeDeclineForm: () => {},
    accept: yes,
    decline: yes,
    askToListen: yes,
    cancelRound: noop,
    ring: noop,
    submitRating: noop,
    slider: offlineSlider,
    endRound: noop,
    endOnLeave: noop,
    endAskedFor: null,
    roundsLoaded: true,
    askEndRound: () => {},
    dismissEndAsk: () => {},
    successShownFor: null,
    noteSuccessShown: () => {},
    optInFromCall: async () => true,
    setOptInChoice: async () => true,
    refresh: noop,
  };
}

/** P1767: the chat as the call reads it, with `unread` messages not opened yet. */
export function makeFakeChat(unread: number): ChatSummary {
  return {
    conversationId: 'conv-id-1',
    kind: 'event',
    unreadCount: unread,
    lastMessage: {
      id: `message-id-${unread}`,
      authorId: 'user-id-2',
      authorName: 'Test Listener',
      body: 'Here is the page I meant, and why I think it matters for what we said a minute ago about the plan',
      kind: 'message',
      isDeleted: false,
      createdAt: '2026-01-01T12:00:00Z',
    },
  } as unknown as ChatSummary;
}
