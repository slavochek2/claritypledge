/**
 * P1711 D16-D24: shared fakes for tests that need a CallContextValue. `fakeDirect` is the ringing flow's surface
 * (every action a vi.fn), `fakeCtx` is the whole context with the D24 fields (`direct`, `ring`, `screenOpen`,
 * `setScreenOpen`). Both take overrides; nothing here mounts a provider.
 */
import { vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import type { DirectFlow } from '@/app/contexts/use-direct-call-flow';
import type { ChatCall } from '@/app/data/chat-calls';
import type { UseCall } from '@/lib/calls/use-call';

export function fakeDirect(over: Partial<DirectFlow> = {}): DirectFlow {
  return {
    calls: new Map(),
    outgoing: null,
    incoming: null,
    incomingClosed: null,
    handover: null,
    handoverPending: null,
    giveUpHandover: vi.fn(),
    directCallId: null,
    preview: null,
    cameraRefused: false,
    ring: vi.fn(),
    closeOutgoing: vi.fn(),
    accept: vi.fn(),
    decline: vi.fn(),
    dismissIncoming: vi.fn(),
    clearIncomingClosed: vi.fn(),
    hangUpDirect: vi.fn(),
    leaveDirect: vi.fn(() => 'none' as const),
    rejoinDirect: vi.fn(),
    preMuted: false,
    togglePreMute: vi.fn(),
    preCameraOn: false,
    togglePreCamera: vi.fn(),
    switchPreCamera: vi.fn().mockResolvedValue(true),
    ...over,
  };
}

export function fakeCall(over: Partial<UseCall> = {}): UseCall {
  return {
    status: 'idle', failure: null, muted: false, cameraOn: false, cameraPending: false, cameraError: false,
    cameraSendFailed: false, micLost: false, audioBlocked: false, tiles: [], remoteGone: null,
    place: { room: null, session: null, seat: 0 }, moving: null, moveTo: vi.fn().mockResolvedValue(null), takenOver: vi.fn(),
    toggleMute: vi.fn(), toggleCamera: vi.fn(), reacquireMic: vi.fn(), startAudio: vi.fn(),
    deviceError: null, switchMic: vi.fn().mockResolvedValue(true), switchCamera: vi.fn().mockResolvedValue(true), setSpeaker: vi.fn().mockResolvedValue(true), deviceInUse: vi.fn(() => null),
    ...over,
  } as unknown as UseCall;
}

/** P1908: a call without breakout rooms. */
export function fakeBreakouts(over: Partial<Breakouts> = {}): Breakouts {
  return {
    copy: null, open: false, seat: null, isHost: false, room: null, invitedTo: null, asked: false, joining: null, broughtBack: false, helpWanted: [], othersPresent: false, failedRoom: null,
    join: vi.fn(), returnToMain: vi.fn(), notNow: vi.fn(), gotIt: vi.fn(), closeFailed: vi.fn(), help: vi.fn(), later: vi.fn(), put: vi.fn(),
    ...over,
  };
}

export function fakeCtx(over: Partial<CallContextValue> = {}): CallContextValue {
  return {
    call: fakeCall(),
    account: 'u1',
    conversationId: null,
    lastConversationId: null,
    endReason: null,
    running: new Map(),
    readChat: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    leave: vi.fn().mockResolvedValue(undefined),
    panelShown: null,
    showPanel: vi.fn(),
    barSlots: { layout: 0, page: 0 },
    registerBarSlot: vi.fn(() => () => {}),
    dismissed: false,
    dismiss: vi.fn(),
    live: null,
    direct: fakeDirect(),
    ring: vi.fn(),
    screenOpen: false,
    setScreenOpen: vi.fn(),
    left: null, rejoin: vi.fn().mockResolvedValue(undefined), closeLeft: vi.fn(),
    ...over,
  };
}

/** A ChatCall row with the ringing fields at rest; override what the test cares about. */
export function chatCallRow(over: Partial<ChatCall> = {}): ChatCall {
  return {
    id: 'call1',
    conversationId: 'c1',
    startedAt: '2026-11-25T10:00:00.000Z',
    endsAt: '2026-11-25T11:05:00.000Z',
    endedAt: null,
    endReason: null,
    startedBy: 'u1',
    video: false,
    ringUntil: '2026-11-25T10:00:30.000Z',
    rangAt: null,
    answeredAt: null,
    people: null,
    ...over,
  };
}
