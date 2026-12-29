/**
 * @file EventMeetingRoom.tsx
 * @description P1746 — Meeting room screen for `online_cp` events at `/events/:slug/room`.
 * Pre-join lobby reads P1711's `chat_calls` state without connecting to LiveKit, checks
 * local camera/mic (denied mic joins muted with instructions; denied camera joins off),
 * offers inline "Prepare first", and writes `useEventRoomSelf` only after Join succeeds.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth';
import type { EventWithHost } from '@/app/types';
import { isIOSDevice } from '@/lib/device/is-ios';
import { acquireMic, announceCallStarting, setCallHoldsMic } from '@/lib/audio/mic-owner';
import { useCall, type JoinOptions, type UseCall, type UseCallDeps } from '@/lib/calls/use-call';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { MeetingHoursUsed } from '@/app/components/plans/MeetingHoursUsed';
import { ChatContext } from '@/app/pages/chat/chat-state';
import type { ChatCall } from '@/app/data/chat-calls';
import { CallStage } from '@/app/components/calls/CallStage';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { formatTime } from '../utils';
import { useEventRoomSelf } from './EventRoomAccess';
import {
  computeMeetingWindow,
  createSilentAudioStream,
  meetingRefusalMessage,
  useEventCallState,
  useEventConversation,
  useLocalMediaCheck,
  type MeetingFailure,
  type MeetingWindow,
} from './meeting-room-model';
import { InlineMeetingPrep, MeetingLobbyView, MeetingStatusCard } from './MeetingRoomViews';

export {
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
    return <MeetingStatusCard testId="meeting-cancelled" event={event} message={t`This event was cancelled.`} chatHref={chatHref} />;
  }
  if (win.state === 'ended' || serverEnded || failure === 'call_over' || failure === 'ended' || failure === 'time_limit') {
    return <MeetingStatusCard testId="meeting-ended" event={event} message={t`This meeting has ended.`} detail={t`Messages, rounds and results stay in the event chat.`} chatHref={chatHref} />;
  }
  if (isIos) {
    return <MeetingStatusCard testId="meeting-ios-unsupported" event={event} message={t`Calls work on a computer or an Android phone.`} detail={t`You can still open the event chat and follow along here.`} chatHref={chatHref} />;
  }
  if (prepOpen) return <InlineMeetingPrep event={event} onBack={() => onSetPrep(false)} />;
  if (win.state === 'too_early' || failure === 'meeting_not_open') {
    return (
      <MeetingStatusCard
        testId="meeting-too-early"
        event={event}
        message={t`Opens 45 minutes before start`}
        detail={t`Opens at ${formatTime(new Date(win.openAtMs))}`}
        chatHref={chatHref}
        action={<Button type="button" variant="secondary" className="min-h-11" onClick={() => onSetPrep(true)} data-testid="meeting-prepare-first"><Trans>Prepare first</Trans></Button>}
      />
    );
  }
  return null;
}

function useMeetingCallEffects(
  event: EventWithHost,
  call: UseCall,
  inThisConversation: boolean,
  ended: boolean,
  joinMicDenied: boolean,
  wantCameraOnJoin: React.MutableRefObject<boolean>,
  ownsMicFlag: boolean,
) {
  const [joinedOnce, setJoinedOnce] = useState(false);
  useEffect(() => {
    if (inThisConversation && call.status === 'in-call') setJoinedOnce(true);
  }, [inThisConversation, call.status]);
  useEventRoomSelf(event, joinedOnce);

  const busy = ownsMicFlag && callBusy(call.status);
  useEffect(() => {
    if (!busy) return;
    setCallHoldsMic(true);
    return () => setCallHoldsMic(false);
  }, [busy]);

  useEffect(() => {
    if (ended && inThisConversation && (call.status === 'in-call' || call.status === 'reconnecting')) {
      void call.endedByServer();
    }
  }, [ended, inThisConversation, call]);

  useEffect(() => {
    if (!inThisConversation || call.status !== 'in-call') return;
    if (joinMicDenied && !call.muted) void call.toggleMute();
    if (wantCameraOnJoin.current && !call.cameraOn && !call.cameraPending) {
      wantCameraOnJoin.current = false;
      void call.toggleCamera();
    }
  }, [call, inThisConversation, joinMicDenied, wantCameraOnJoin]);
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
  callDeps?: Partial<UseCallDeps>;
  callOverride?: UseCall;
}

function useMeetingCall(
  event: EventWithHost,
  conversationId: string | null,
  signedIn: boolean,
  ended: boolean,
  callDeps?: Partial<UseCallDeps>,
  callOverride?: UseCall,
) {
  const roomCallCtx = useRoomCall();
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
  const useCtxCall = !callOverride && roomCallCtx !== null;
  const ownCall = useCall({
    signedIn: !useCtxCall && (signedIn || !!callDeps?.requestPass),
    maxCallMs: MEETING_BROWSER_LIMIT_MS,
    hiddenMaxMs: null,
    ...callDeps,
    acquireMic: acquireMeetingMic,
  });
  const call = callOverride ?? (useCtxCall ? roomCallCtx.call : ownCall);
  const inThisConversation = useCtxCall ? roomCallCtx.conversationId === conversationId : true;
  useMeetingCallEffects(event, call, inThisConversation, ended, joinMicDenied, wantCameraOnJoin, !useCtxCall);
  return { call, roomCallCtx, useCtxCall, inThisConversation, wantCameraOnJoin };
}

export function EventMeetingRoom({
  event,
  pinnedParticipantIds,
  now: nowOverride,
  conversationIdOverride,
  isIosOverride,
  isDesktopOverride,
  initialCallState,
  callDeps,
  callOverride,
}: EventMeetingRoomProps) {
  useLanguage();
  const { session } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [prepOpen, setPrepOpen] = useState(() => searchParams.get('prep') === '1');
  const nowMs = useLiveNow(nowOverride);
  const isIos = isIosOverride ?? isIOSDevice();
  const { conversationId, error: conversationError } = useEventConversation(event.id, conversationIdOverride);
  const { callState, serverEnded } = useEventCallState(conversationId, initialCallState);
  const win = computeMeetingWindow(event, nowMs);
  const { call, roomCallCtx, useCtxCall, inThisConversation, wantCameraOnJoin } = useMeetingCall(
    event,
    conversationId,
    !!session,
    serverEnded || win.state === 'ended',
    callDeps,
    callOverride,
  );
  const inThisMeeting =
    inThisConversation && (call.status === 'in-call' || call.status === 'reconnecting' || call.status === 'leaving');
  const joiningThisMeeting = inThisConversation && call.status === 'joining';
  const media = useLocalMediaCheck(win.state === 'open' && !isIos && !prepOpen && !inThisMeeting && !joiningThisMeeting && !serverEnded);
  const canWrite = useContext(ChatContext)?.chats.some((c) => c.conversationId === conversationId) ?? false;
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

  // P1892: Join pressed before the event's chat is known waits for it; it used to do nothing, without a word.
  const [joinWaits, setJoinWaits] = useState(false);
  const handleJoin = useCallback(async () => {
    if (!conversationId) {
      setJoinWaits(!conversationError);
      return;
    }
    wantCameraOnJoin.current = media.cameraOn;
    media.stopPreview();
    const opts: JoinOptions = { muted: media.micMuted || media.micDenied };
    if (useCtxCall && roomCallCtx) {
      await roomCallCtx.start(conversationId, opts);
      return;
    }
    announceCallStarting();
    await call.join(conversationId, opts);
  }, [conversationId, conversationError, media, useCtxCall, roomCallCtx, call, wantCameraOnJoin]);
  useEffect(() => {
    if (!joinWaits || (!conversationId && !conversationError)) return;
    setJoinWaits(false);
    if (conversationId) void handleJoin();
  }, [joinWaits, conversationId, conversationError, handleJoin]);

  // P1865: the provider lets go of a call's chat once it has ended, so a removal from this meeting is matched on the chat the
  // last call was for. Only a removal the server confirmed was the host's: any other end keeps today's page (review rounds
  // 8 and 9, Codex).
  const removedHere = useCtxCall && call.status === 'failed' && (call.failure === 'removed' || call.failure === 'own_time_over')
    && roomCallCtx?.removedByHost === true && roomCallCtx.lastConversationId === conversationId;
  // Review round 10: no end is this page's until its chat is known; a call that ended elsewhere also has no chat (null).
  const failure = conversationId !== null && (inThisConversation || removedHere) && call.status === 'failed' ? (call.failure as MeetingFailure | null) : null;
  const gated = renderMeetingGate({ event, win, failure, serverEnded, isIos, prepOpen, chatHref, onSetPrep: setPrepParam });
  if (gated) return gated;
  if (inThisMeeting) {
    if (useCtxCall && roomCallCtx) {
      return (
        <div data-testid="meeting-active" className="mx-auto flex min-h-[calc(100dvh-5rem)] max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
          <h1 className="text-xl font-semibold text-foreground sm:text-2xl">{event.title}</h1>
          <p className="text-sm text-muted-foreground"><Trans>You are in the meeting.</Trans></p>
          <Button type="button" className="min-h-11" onClick={() => roomCallCtx.setScreenOpen(true)}>
            <Trans>Return to meeting</Trans>
          </Button>
        </div>
      );
    }
    return (
      <div data-testid="meeting-active" className="flex h-[calc(100dvh-4rem)] flex-col bg-neutral-900 text-white lg:h-[calc(100dvh-5rem)]">
        <CallStage
          model={{
            mode: 'group',
            conversationId: conversationId ?? '',
            chat: undefined,
            name: event.title,
            direct: false,
            status: '',
            message: null,
          }}
          call={call}
          preview={null}
          onOk={() => {}}
          pinnedParticipantIds={pinnedParticipantIds}
          isDesktopOverride={isDesktopOverride}
        />
        <AloneCheckDialog call={call} conversationId={conversationId} onLeave={call.leave} />
      </div>
    );
  }
  const refusal = failure === 'share_used'
    ? <MeetingHoursUsed who="own" />
    : failure
    ? meetingRefusalMessage(failure, canWrite, roomCallCtx?.removedByHost === true)
    : conversationError
      ? t`Could not load the meeting room. Please refresh and try again.`
      : null;
  return (
    <MeetingLobbyView
      event={event}
      callState={callState}
      media={media}
      joining={(joinWaits && !conversationError) || (inThisConversation && call.status === 'joining')}
      refusal={refusal}
      onJoin={() => void handleJoin()}
    />
  );
}
