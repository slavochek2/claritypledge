/**
 * @file EventMeetingRoom.tsx
 * @description P1746 — Meeting room screen for `online_cp` events at `/events/:slug/room`.
 * Pre-join lobby reads P1711's `chat_calls` state without connecting to LiveKit, checks
 * local camera/mic (denied mic joins muted with instructions; denied camera joins off),
 * offers inline "Prepare first", and writes `useEventRoomSelf` only after Join succeeds.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth';
import type { EventWithHost } from '@/app/types';
import { isIOSDevice } from '@/lib/device/is-ios';
import { acquireMic, announceCallStarting, setCallHoldsMic } from '@/lib/audio/mic-owner';
import { useCall, type UseCall, type UseCallDeps } from '@/lib/calls/use-call';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import type { ChatCall } from '@/app/data/chat-calls';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { formatTime } from '../utils';
import { useEventRoomSelf } from './EventRoomAccess';
import {
  DEFAULT_MEETING_CAP,
  computeMeetingWindow,
  createSilentAudioStream,
  meetingRefusalMessage,
  useEventCallState,
  useEventConversation,
  useLocalMediaCheck,
  type MeetingFailure,
  type MeetingWindow,
} from './meeting-room-model';
import { InlineMeetingPrep, MeetingActiveView, MeetingLobbyView, MeetingStatusCard } from './MeetingRoomViews';

export {
  DEFAULT_MEETING_CAP,
  DESKTOP_PAGE_SIZE,
  MEETING_GRACE_AFTER_MS,
  MEETING_MAX_DURATION_MS,
  MEETING_OPEN_BEFORE_MS,
  MOBILE_PAGE_SIZE,
  computeMeetingWindow,
  isOnlineEvent,
  meetingRefusalMessage,
  type MeetingFailure,
  type MeetingWindow,
  type MeetingWindowState,
} from './meeting-room-model';

const MEETING_BROWSER_LIMIT_MS = 180 * 60 * 1000;
const CLOCK_TICK_MS = 15_000;

function useLiveNow(override?: number): number {
  const [liveNow, setLiveNow] = useState(() => override ?? Date.now());
  useEffect(() => {
    if (override !== undefined) return;
    const id = setInterval(() => setLiveNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, [override]);
  return override ?? liveNow;
}

function renderMeetingGate(args: {
  event: EventWithHost;
  win: MeetingWindow;
  failure: MeetingFailure | null;
  serverEnded: boolean;
  isIos: boolean;
  prepOpen: boolean;
  chatHref: string;
  onSetPrep: (open: boolean) => void;
}) {
  const { event, win, failure, serverEnded, isIos, prepOpen, chatHref, onSetPrep } = args;
  if (win.state === 'cancelled' || failure === 'meeting_cancelled') {
    return <MeetingStatusCard testId="meeting-cancelled" event={event} message="This event was cancelled." chatHref={chatHref} />;
  }
  if (win.state === 'ended' || serverEnded || failure === 'call_over' || failure === 'ended' || failure === 'time_limit') {
    return <MeetingStatusCard testId="meeting-ended" event={event} message="This meeting has ended." detail="Messages, rounds and results stay in the event chat." chatHref={chatHref} />;
  }
  if (isIos) {
    return <MeetingStatusCard testId="meeting-ios-unsupported" event={event} message="Calls work on a computer or an Android phone." detail="You can still open the event chat and follow along here." chatHref={chatHref} />;
  }
  if (prepOpen) return <InlineMeetingPrep event={event} onBack={() => onSetPrep(false)} />;
  if (win.state === 'too_early' || failure === 'meeting_not_open') {
    return (
      <MeetingStatusCard
        testId="meeting-too-early"
        event={event}
        message="Opens 30 minutes before start"
        detail={`Opens at ${formatTime(new Date(win.openAtMs))}`}
        chatHref={chatHref}
        action={<Button type="button" variant="secondary" className="min-h-11" onClick={() => onSetPrep(true)} data-testid="meeting-prepare-first">Prepare first</Button>}
      />
    );
  }
  return null;
}

function useMeetingCallEffects(
  event: EventWithHost,
  call: UseCall,
  ended: boolean,
  joinMicDenied: boolean,
  wantCameraOnJoin: React.MutableRefObject<boolean>,
) {
  const [joinedOnce, setJoinedOnce] = useState(false);
  useEffect(() => {
    if (call.status === 'in-call') setJoinedOnce(true);
  }, [call.status]);
  useEventRoomSelf(event, joinedOnce);

  const busy = callBusy(call.status);
  useEffect(() => {
    if (!busy) return;
    setCallHoldsMic(true);
    return () => setCallHoldsMic(false);
  }, [busy]);

  useEffect(() => {
    if (ended && (call.status === 'in-call' || call.status === 'reconnecting')) {
      void call.endedByServer();
    }
  }, [ended, call]);

  useEffect(() => {
    if (call.status !== 'in-call') return;
    if (joinMicDenied && !call.muted) void call.toggleMute();
    if (wantCameraOnJoin.current && !call.cameraOn && !call.cameraPending) {
      wantCameraOnJoin.current = false;
      void call.toggleCamera();
    }
  }, [call, joinMicDenied, wantCameraOnJoin]);
}

export interface EventMeetingRoomProps {
  event: EventWithHost;
  /** P1725: identities rendered large in the pinned-pair slot above the paged grid. */
  pinnedParticipantIds?: string[];
  now?: number;
  conversationIdOverride?: string | null;
  isIosOverride?: boolean;
  isDesktopOverride?: boolean;
  initialCallState?: ChatCall | null;
  meetingCap?: number;
  callDeps?: Partial<UseCallDeps>;
  callOverride?: UseCall;
}

function useMeetingCall(
  event: EventWithHost,
  signedIn: boolean,
  ended: boolean,
  callDeps?: Partial<UseCallDeps>,
  callOverride?: UseCall,
) {
  const [joinMicDenied, setJoinMicDenied] = useState(false);
  const wantCameraOnJoin = useRef(false);
  const acquireMeetingMic = useCallback(async () => {
    try {
      const stream = await (callDeps?.acquireMic ?? acquireMic)();
      setJoinMicDenied(false);
      return stream;
    } catch {
      setJoinMicDenied(true);
      return createSilentAudioStream();
    }
  }, [callDeps?.acquireMic]);
  const ownCall = useCall({
    signedIn: signedIn || !!callDeps?.requestPass,
    maxCallMs: MEETING_BROWSER_LIMIT_MS,
    hiddenMaxMs: null,
    ...callDeps,
    acquireMic: acquireMeetingMic,
  });
  const call = callOverride ?? ownCall;
  useMeetingCallEffects(event, call, ended, joinMicDenied, wantCameraOnJoin);
  return { call, joinMicDenied, setJoinMicDenied, wantCameraOnJoin };
}

export function EventMeetingRoom({
  event,
  pinnedParticipantIds,
  now: nowOverride,
  conversationIdOverride,
  isIosOverride,
  isDesktopOverride,
  initialCallState,
  meetingCap = DEFAULT_MEETING_CAP,
  callDeps,
  callOverride,
}: EventMeetingRoomProps) {
  const { session } = useAuth();
  const roomCallCtx = useRoomCall();
  const [searchParams, setSearchParams] = useSearchParams();
  const [prepOpen, setPrepOpen] = useState(() => searchParams.get('prep') === '1');
  const nowMs = useLiveNow(nowOverride);
  const isIos = isIosOverride ?? isIOSDevice();
  const mediaDesktop = useMediaQuery(DESKTOP_QUERY);
  const isDesktop = isDesktopOverride ?? mediaDesktop;
  const { conversationId, error: conversationError } = useEventConversation(event.id, conversationIdOverride);
  const { callState, serverEnded } = useEventCallState(conversationId, initialCallState);
  const win = computeMeetingWindow(event, nowMs);
  const { call, joinMicDenied, setJoinMicDenied, wantCameraOnJoin } = useMeetingCall(
    event,
    !!session,
    serverEnded || win.state === 'ended',
    callDeps,
    callOverride,
  );
  const media = useLocalMediaCheck(win.state === 'open' && !isIos && !prepOpen && !callBusy(call.status) && !serverEnded);
  const chatHref = conversationId ? `/chats/c/${conversationId}` : '/chats';

  const setPrepParam = useCallback(
    (open: boolean) => {
      if (open) media.stopPreview();
      setPrepOpen(open);
      const next = new URLSearchParams(searchParams);
      if (open) next.set('prep', '1');
      else next.delete('prep');
      setSearchParams(next, { replace: true });
    },
    [media, searchParams, setSearchParams],
  );

  const handleJoin = useCallback(async () => {
    if (!conversationId) return;
    wantCameraOnJoin.current = media.cameraOn;
    media.stopPreview();
    announceCallStarting();
    if (roomCallCtx && callBusy(roomCallCtx.call.status)) await roomCallCtx.leave();
    await call.join(conversationId, { muted: media.micMuted || media.micDenied });
  }, [conversationId, media, roomCallCtx, call, wantCameraOnJoin]);

  const handleRetryMic = useCallback(async () => {
    if (await media.retryMic()) {
      setJoinMicDenied(false);
      await call.reacquireMic();
    }
  }, [media, call, setJoinMicDenied]);

  const failure = call.status === 'failed' ? (call.failure as MeetingFailure | null) : null;
  const gated = renderMeetingGate({ event, win, failure, serverEnded, isIos, prepOpen, chatHref, onSetPrep: setPrepParam });
  if (gated) return gated;
  if (call.status === 'in-call' || call.status === 'reconnecting' || call.status === 'leaving') {
    return (
      <MeetingActiveView
        event={event}
        call={call}
        conversationId={conversationId}
        isDesktop={isDesktop}
        pinnedParticipantIds={pinnedParticipantIds}
        micDenied={joinMicDenied || media.micDenied}
        onRetryMic={() => void handleRetryMic()}
        onLeave={() => void call.leave()}
      />
    );
  }
  const refusalText = failure
    ? meetingRefusalMessage(failure, callState?.people ?? null, meetingCap)
    : conversationError
      ? 'Could not load the meeting room. Please refresh and try again.'
      : null;
  return (
    <MeetingLobbyView
      event={event}
      callState={callState}
      media={media}
      joining={call.status === 'joining'}
      refusalText={refusalText}
      onJoin={() => void handleJoin()}
      onPrepare={() => setPrepParam(true)}
      chatHref={chatHref}
    />
  );
}
