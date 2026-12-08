/**
 * What useRoomCapture returns outside a RoomCaptureProvider: idle, with every action a no-op. Moved out of
 * room-capture-context.tsx, which is over its size limit.
 */
import type { RoomCaptureContextValue } from './room-capture-context';

const noop = () => {};

export const ROOM_CAPTURE_IDLE: RoomCaptureContextValue = {
  phase: 'idle',
  roomId: null,
  roomCode: null,
  eventId: null,
  conversationId: null,
  memberId: null,
  destination: null,
  barVisible: false,
  startCapture: () => Promise.resolve({ started: false, reason: 'join' }),
  endMyCapture: () => Promise.resolve(),
  open: noop,
  holdPause: () => noop,
  manualPaused: false,
  pauseMine: noop,
  resumeMine: noop,
  subscribeLevel: () => noop,
  inputSilent: false,
  micLost: false,
  micSwitched: false,
  stopping: false,
  reconnectMic: () => Promise.resolve(),
  tapDown: false,
  audioLost: false,
  audioStuck: false,
  pausedByLiveRecord: false,
  pausedForMute: false,
  isCapturingForEvent: () => false,
  speakingMemberIds: new Set(),
  registerBarSlot: () => noop,
  barSlotCount: 0,
};
