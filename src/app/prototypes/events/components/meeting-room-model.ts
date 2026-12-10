/**
 * @file meeting-room-model.ts
 * @description P1746 — Schedule window, refusal copy, silent-mic fallback, call-state subscription,
 * and pre-join local camera/mic probe for EventMeetingRoom.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { EventWithHost } from '@/app/types';
import { CALL_CAMERA_CONSTRAINTS, type CallFailure } from '@/lib/calls/use-call';
import { exactConstraints, openWithWish, rememberDevice, trackDeviceId } from '@/lib/calls/call-devices';
import { useRoomCall } from '@/app/contexts/call-context';
import { getRunningCall, onChatCall, type ChatCall } from '@/app/data/chat-calls';
import { getMyChats } from '@/app/data/chat-service';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { formatDateShort, formatTime } from '../utils';

export const MOBILE_PAGE_SIZE = 4;
export const DESKTOP_PAGE_SIZE = 9;
export const MEETING_OPEN_BEFORE_MS = 45 * 60 * 1000;
export const MEETING_GRACE_AFTER_MS = 15 * 60 * 1000;
export const MEETING_MAX_DURATION_MS = 180 * 60 * 1000;
export const DEFAULT_MEETING_CAP = 30; // P1827: the database caps every call at 30

export type MeetingWindowState = 'cancelled' | 'too_early' | 'open' | 'ended';
export type MeetingFailure = CallFailure | 'meeting_cancelled' | 'meeting_not_open';

export interface MeetingWindow {
  startMs: number;
  openAtMs: number;
  endAtMs: number | null;
  closeAtMs: number;
  state: MeetingWindowState;
}

export function isOnlineEvent(event: Pick<EventWithHost, 'meetingMode'> | null | undefined): boolean {
  return event?.meetingMode === 'online_cp' || event?.meetingMode === 'online_external';
}
export { meetingGridRows, sliceMeetingRows } from '@/app/components/calls/call-grid-layout';

export function computeMeetingWindow(
  event: Pick<EventWithHost, 'status' | 'datetime' | 'durationMinutes'>,
  nowMs: number,
): MeetingWindow {
  const startMs = new Date(event.datetime).getTime();
  const openAtMs = startMs - MEETING_OPEN_BEFORE_MS;
  const endAtMs = event.durationMinutes > 0 ? startMs + event.durationMinutes * 60_000 : null;
  const maxCloseMs = startMs + MEETING_MAX_DURATION_MS;
  const closeAtMs = endAtMs !== null ? Math.min(endAtMs + MEETING_GRACE_AFTER_MS, maxCloseMs) : maxCloseMs;
  const state: MeetingWindowState =
    event.status === 'cancelled'
      ? 'cancelled'
      : nowMs >= closeAtMs
        ? 'ended'
        : nowMs < openAtMs
          ? 'too_early'
          : 'open';
  return { startMs, openAtMs, endAtMs, closeAtMs, state };
}

const STATIC_REFUSALS: Partial<Record<MeetingFailure, string>> = {
  month_used: 'The call service is at capacity',
  busy: 'The call service is at capacity',
  sweep_down: 'The call service is at capacity',
  meeting_cancelled: 'This event was cancelled.',
  meeting_not_open: 'Opens 45 minutes before start',
  call_over: 'This meeting has ended.',
  ended: 'This meeting has ended.',
  time_limit: 'This meeting has ended.',
  share_used: 'You have used your calls for this month.',
  too_many: 'Too many tries. Wait a few minutes and try again.',
  signed_out: 'You are signed out.',
  taken_over: 'You joined this meeting on another device.',
  connection_lost: 'The meeting connection was lost. Press Join meeting to reconnect.',
  removed: 'You were removed from the meeting.',
};

export function meetingRefusalMessage(failure: MeetingFailure, peopleCount: number | null, cap = DEFAULT_MEETING_CAP): string {
  if (failure === 'call_full') {
    const n = peopleCount !== null && peopleCount > 0 ? peopleCount : cap;
    return `This meeting is full (${n} in the meeting)`;
  }
  return STATIC_REFUSALS[failure] ?? 'Could not join the meeting right now. Please try again.';
}

export function createSilentAudioStream(): MediaStream {
  if (typeof AudioContext !== 'undefined') {
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const track = dest.stream.getAudioTracks()[0];
    if (track) {
      track.enabled = false;
      const origStop = track.stop.bind(track);
      track.stop = () => {
        origStop();
        void ctx.close().catch(() => {});
      };
    }
    return dest.stream;
  }
  const fakeTrack = {
    kind: 'audio',
    enabled: false,
    readyState: 'live',
    stop: () => {},
    clone: () => fakeTrack,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as MediaStreamTrack;
  return {
    getTracks: () => [fakeTrack],
    getAudioTracks: () => [fakeTrack],
    getVideoTracks: () => [],
  } as unknown as MediaStream;
}

export function formatScheduleLine(event: Pick<EventWithHost, 'datetime' | 'durationMinutes'>): string {
  const start = new Date(event.datetime);
  const datePart = formatDateShort(start);
  const startPart = formatTime(start);
  if (event.durationMinutes > 0) {
    const end = new Date(start.getTime() + event.durationMinutes * 60_000);
    return `${datePart} · ${startPart}–${formatTime(end)}`;
  }
  return `${datePart} · ${startPart}`;
}

export function useEventConversation(
  eventId: string,
  override?: string | null,
): { conversationId: string | null; error: boolean } {
  const chatCtx = useContext(ChatContext);
  const fromCtx = chatCtx?.chats.find((c) => c.kind === 'event' && c.event?.id === eventId)?.conversationId ?? null;
  const [fetched, setFetched] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (override !== undefined || fromCtx) {
      setError(false);
      return;
    }
    let cancelled = false;
    setError(false);
    getMyChats()
      .then((list) => {
        if (cancelled) return;
        const match = list.find((c) => c.kind === 'event' && c.event?.id === eventId);
        if (match) setFetched(match.conversationId);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => { cancelled = true; };
  }, [eventId, override, fromCtx]);
  const conversationId = override !== undefined ? override : fromCtx ?? fetched;
  return { conversationId, error: !conversationId && error };
}

export function useEventCallState(
  conversationId: string | null,
  initialOverride?: ChatCall | null,
): { callState: ChatCall | null; serverEnded: boolean } {
  const roomCallCtx = useRoomCall();
  const fromCtx = conversationId ? roomCallCtx?.running.get(conversationId) ?? null : null;
  const [liveRow, setLiveRow] = useState<ChatCall | null>(initialOverride ?? null);
  const [serverEnded, setServerEnded] = useState(false);

  useEffect(() => {
    if (initialOverride !== undefined) {
      setLiveRow(initialOverride);
      return;
    }
    if (!conversationId) return;
    let cancelled = false;
    getRunningCall(conversationId)
      .then((row) => { if (!cancelled) setLiveRow(row ?? null); })
      .catch(() => {});
    const off = onChatCall((c) => {
      if (c.conversationId !== conversationId) return;
      if (c.endedAt) {
        setLiveRow(null);
        if (c.endReason === 'hour' || c.endReason === 'cancelled') {
          setServerEnded(true);
        }
      } else {
        setLiveRow(c);
        setServerEnded(false);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [conversationId, initialOverride]);

  return { callState: liveRow ?? fromCtx, serverEnded };
}

export interface LocalMediaState {
  previewStream: MediaStream | null;
  cameraOn: boolean;
  cameraDenied: boolean;
  micMuted: boolean;
  micDenied: boolean;
  toggleCamera: () => Promise<void>;
  toggleMic: () => void;
  /** P1777 D1: a camera chosen by hand. On: the preview moves to exactly that one (kept if it fails). Off: remembered. */
  switchCamera: (deviceId: string) => Promise<boolean>;
  deviceInUse: (kind: 'mic' | 'cam') => string | null;
  retryMic: () => Promise<boolean>;
  stopPreview: () => void;
}

function getMediaDevices(): MediaDevices | null {
  return typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia ? navigator.mediaDevices : null;
}

export function useLocalMediaCheck(active: boolean): LocalMediaState {
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);

  const stopPreview = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setPreviewStream(null);
    setCameraOn(false);
  }, []);

  const probeMic = useCallback(async (isCancelled?: () => boolean): Promise<boolean> => {
    const md = getMediaDevices();
    if (!md) {
      if (!isCancelled?.()) {
        setMicDenied(true);
        setMicMuted(true);
      }
      return false;
    }
    try {
      const s = await openWithWish('mic');
      s.getTracks().forEach((t) => t.stop());
      if (!isCancelled?.()) {
        setMicDenied(false);
        setMicMuted(false);
      }
      return true;
    } catch {
      if (!isCancelled?.()) {
        setMicDenied(true);
        setMicMuted(true);
      }
      return false;
    }
  }, []);

  const startCamera = useCallback(async (isCancelled?: () => boolean) => {
    const md = getMediaDevices();
    if (!md) {
      if (!isCancelled?.()) setCameraDenied(true);
      return;
    }
    try {
      const s = await openWithWish('cam', CALL_CAMERA_CONSTRAINTS);
      if (isCancelled?.()) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = s;
      setPreviewStream(s);
      setCameraOn(true);
      setCameraDenied(false);
    } catch {
      if (!isCancelled?.()) {
        setCameraDenied(true);
        setCameraOn(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!active) {
      stopPreview();
      return;
    }
    let cancelled = false;
    const isCancelled = () => cancelled;
    void (async () => {
      await probeMic(isCancelled);
      if (!cancelled) await startCamera(isCancelled);
    })();
    return () => {
      cancelled = true;
      stopPreview();
    };
  }, [active, probeMic, startCamera, stopPreview]);

  const toggleCamera = useCallback(async () => {
    if (cameraOn) stopPreview();
    else await startCamera();
  }, [cameraOn, stopPreview, startCamera]);

  const toggleMic = useCallback(() => {
    if (!micDenied) setMicMuted((m) => !m);
  }, [micDenied]);

  const retryMic = useCallback(() => probeMic(), [probeMic]);

  const switchCamera = useCallback(async (deviceId: string) => {
    const old = streamRef.current;
    if (!old) {
      rememberDevice('cam', deviceId);
      return true;
    }
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: exactConstraints(deviceId, CALL_CAMERA_CONSTRAINTS) });
      if (streamRef.current !== old) {
        next.getTracks().forEach((t) => t.stop()); // turned off meanwhile: never shown
        return false;
      }
      streamRef.current = next;
      setPreviewStream(next);
      old.getTracks().forEach((t) => t.stop());
      rememberDevice('cam', deviceId);
      return true;
    } catch {
      return false;
    }
  }, []);

  const deviceInUse = useCallback((kind: 'mic' | 'cam') => (kind === 'cam' ? trackDeviceId(streamRef.current?.getVideoTracks()[0]) : null), []);

  return { previewStream, cameraOn, cameraDenied, micMuted, micDenied, toggleCamera, toggleMic, switchCamera, deviceInUse, retryMic, stopPreview };
}
