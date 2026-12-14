/**
 * @file CallControls.tsx
 * @description P1711 D24 + P1725 (2026-12-02 redesign): control table at the bottom centre
 * of the call screen.
 * - ringing (caller): Mute, Camera, Cancel
 * - connecting / connected: Mute, Camera, Transcribe (event calls: only while off, the top
 *   banner stops it; while on and Clarify is offered, Clarify in its place, P1799), Chat, ⋮ (Record), Leave/End call. Ring and Review principle live on the tiles (P1725 UAT 2).
 * - outcomes: Call again and Close; refusal: Close.
 */
import type { ReactNode } from 'react';
import { Captions, MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff } from 'lucide-react';
import { TRANSCRIBE_MENU_LABEL, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { Button } from '@/components/ui/button';
import { switchMic } from '@/lib/audio/mic-owner';
import { rememberDevice, type DeviceKind } from '@/lib/calls/call-devices';
import { DeviceMenu } from './DeviceMenu';
import type { DeviceActions } from './device-menu-model';
import type { CallContextValue } from '@/app/contexts/call-context';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CallChatNotice } from './CallChatNotice';
import { CallMoreMenu } from './CallMoreMenu';
import { ClarifyOrElse } from './CallClarifyControl';
import { MuteIcon } from './MuteIcon';
import { RoundButton } from './RoundButton';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { ConfirmStopDialog } from '@/app/components/session/confirm-stop-dialog';
import { useStopQuestion } from '@/app/components/session/confirm-stop';
import type { ScreenModel } from './call-screen-model';

const IN_CALL_ACTIONS = ['leave'] as const;

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
const ROW = 'flex items-end justify-center gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6';
/** Fits 7 compact 44px controls inside 320px (no gaps below 360px, P1809) without wrapping or clipping; sm+ widens to 56px with labels. */
const IN_CALL_ROW = 'flex items-end justify-center gap-1 px-1.5 max-[359px]:gap-0 max-[359px]:px-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:gap-5 sm:px-4 sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pt-3';

function Gap() {
  return <span aria-hidden="true" className="hidden w-1 sm:inline-block sm:w-4" />;
}

export interface TranscribeAction {
  on: boolean;
  starting: boolean;
  stopping?: boolean;
  start: () => void;
  stop: () => void;
}

export interface ListeningBarActions {
  /** Event calls stop transcription from the top banner, so the bar shows Transcribe only while it is off. */
  hideTranscribeWhileOn: boolean;
}

interface Props {
  model: ScreenModel;
  ctx: CallContextValue;
  chatOpen: boolean;
  chatDot: boolean;
  onChat: () => void;
  onEnd: () => void;
  transcribe: TranscribeAction | null;
  listeningBar?: ListeningBarActions | null;
  /** P1799 (2026-12-10): the ⋮ menu's Record opens the Record panel. */
  onRecord?: () => void;
}

/**
 * P1777 D1 (UAT: as Google Meet): from sm up, the arrow and its button are one grey pill, the arrow on the left. The pill
 * is drawn behind the arrow and the 56 px circle only; the caption stays under the button. On a phone the one sheet control carries
 * all lists.
 */
function WithArrow({ children, section, actions }: { children: ReactNode; section: 'mic' | 'cam'; actions: DeviceActions | null }) {
  if (!actions) return <>{children}</>;
  return (
    <div data-testid={`device-pill-${section}`} className="relative flex items-start sm:pl-1">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 hidden h-14 rounded-full bg-white/10 sm:block" />
      <div className="relative hidden h-14 items-center sm:flex">
        <DeviceMenu variant="arrow" tone="pill" sections={[section]} actions={actions} />
      </div>
      {/* The circle's own width: a long caption overflows under it, so the pill hugs the arrow and the circle. */}
      <div className="relative flex justify-center sm:w-14">{children}</div>
    </div>
  );
}

function PhoneDevices({ actions }: { actions: DeviceActions | null }) {
  if (!actions) return null;
  return (
    <div className="flex flex-col items-center sm:hidden">
      <DeviceMenu variant="sheet" sections={['mic', 'cam']} actions={actions} />
    </div>
  );
}

function OutcomeControls({ model, ctx }: Pick<Props, 'model' | 'ctx'>) {
  const { direct } = ctx;
  return (
    <div className={ROW}>
      {/* P1805 S4: a too_many refusal offers Call again once its wait is over (the model says when). */}
      {(model.mode === 'outcome' || model.canCallAgain) && (
        <Button type="button" data-testid="call-again" className="min-h-11 min-w-28" onClick={() => ctx.ring(model.conversationId, direct.outgoing?.video ?? false)}>
          {CALL_SCREEN_COPY.callAgain}
        </Button>
      )}
      <Button type="button" data-testid="call-close" variant="ghost" className="min-h-11 min-w-28 text-white/85 hover:bg-white/10 hover:text-white" onClick={direct.closeOutgoing}>
        {CALL_SCREEN_COPY.close}
      </Button>
    </div>
  );
}

function ringingActions(direct: CallContextValue['direct']): DeviceActions {
  return {
    // A speaker chosen while ringing is remembered; the call sends its sound there when it joins (call-join.ts).
    pick: (kind: DeviceKind, id: string) => {
      if (kind === 'mic') return switchMic(id);
      if (kind === 'cam') return direct.switchPreCamera(id);
      rememberDevice('speaker', id);
      return Promise.resolve(true);
    },
  };
}

function RingingControls({ direct }: { direct: CallContextValue['direct'] }) {
  const actions = ringingActions(direct);
  return (
    <div className={ROW}>
      <WithArrow section="mic" actions={actions}>
        <RoundButton testId="call-mute" showLabel="sm" label={direct.preMuted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={direct.preMuted ? 'active' : 'neutral'} icon={direct.preMuted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={direct.togglePreMute} />
      </WithArrow>
      <WithArrow section="cam" actions={actions}>
        <RoundButton testId="call-camera" showLabel="sm" label={direct.preCameraOn ? ROOM_CALL_COPY.turnCameraOff : ROOM_CALL_COPY.turnCameraOn} tone={direct.preCameraOn ? 'neutral' : 'active'} icon={direct.preCameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />} onClick={direct.togglePreCamera} />
      </WithArrow>
      <PhoneDevices actions={actions} />
      <Gap />
      <RoundButton testId="call-cancel" showLabel="sm" label={CALL_SCREEN_COPY.cancel} tone="end" icon={<PhoneOff className={ICON} />} onClick={direct.closeOutgoing} />
    </div>
  );
}

function TranscribeControl({ transcribe }: { transcribe: Props['transcribe'] }) {
  if (!transcribe) return null;
  return <TranscribeButton transcribe={transcribe} />;
}

/** P1783: Stop ends the transcript for everyone in the call, so it asks first. */
function TranscribeButton({ transcribe }: { transcribe: TranscribeAction }) {
  const question = useStopQuestion(transcribe.stop);
  const { on, starting, stopping = false, start, stop } = transcribe;
  const label = on ? CALL_SCREEN_COPY.stopTranscribing : starting ? TRANSCRIBE_STARTING : TRANSCRIBE_MENU_LABEL;
  return (
    <>
    <RoundButton
      testId="call-transcribe"
      narrow
      showLabel="sm"
      busy={starting || (on && (stopping || question.checking))}
      label={label}
      tone={on ? 'on' : 'start'}
      icon={<Captions className={ICON} />}
      onClick={on ? () => void question.ask() : starting ? () => {} : start}
    />
    <ConfirmStopDialog open={question.open} onOpenChange={question.setOpen} onStop={stop} />
    </>
  );
}

/** Opens and closes the chat; closed, it says how many messages are unread. */
function ChatControl({ model, chatOpen, chatDot, onChat }: Pick<Props, 'model' | 'chatOpen' | 'chatDot' | 'onChat'>) {
  const unread = model.chat?.unreadCount ?? 0;
  return (
    <RoundButton
      testId="call-chat"
      narrow
      showLabel="sm"
      label={chatOpen ? CALL_SCREEN_COPY.closeChat : CALL_SCREEN_COPY.chat}
      tone={chatOpen ? 'active' : 'neutral'}
      dot={chatDot && !chatOpen}
      count={chatOpen ? 0 : unread}
      dotLabel={unread > 1 ? CALL_SCREEN_COPY.newMessages(unread) : CALL_SCREEN_COPY.newMessage}
      icon={<MessageSquare className={ICON} />}
      onClick={onChat}
    />
  );
}

/** P1780: only on a browser that can share, in a call the pass lets share. While sharing it is Stop. */
function ShareControl({ call }: { call: CallContextValue['call'] }) {
  if (!call.canShare && !call.sharing) return null;
  const label = call.sharing ? ROOM_CALL_COPY.stopSharing : call.sharePending ? ROOM_CALL_COPY.shareStarting : ROOM_CALL_COPY.shareScreen;
  return (
    <RoundButton
      testId="chat-call-share"
      narrow
      showLabel="sm"
      label={label}
      tone={call.sharing ? 'on' : 'neutral'}
      busy={call.sharePending}
      icon={call.sharing ? <MonitorX className={ICON} /> : <MonitorUp className={ICON} />}
      onClick={() => void call.toggleShare()}
    />
  );
}

/** P1777 D1: offered once the call is up (connecting, the join opens the remembered devices itself). */
function callActions(call: CallContextValue['call']): DeviceActions | null {
  if (call.status !== 'in-call' && call.status !== 'reconnecting') return null;
  return {
    pick: (kind: DeviceKind, id: string) => (kind === 'mic' ? call.switchMic(id) : kind === 'cam' ? call.switchCamera(id) : call.setSpeaker(id)),
    inUse: call.deviceInUse,
  };
}

/** P1799 (founder 2026-12-10): while this call transcribes and Clarify is offered, Clarify takes Transcribe's place (it
 *  stays visible when the top labels shrink); Stop transcribing is on the label. Otherwise the slot is as before. */
function TranscribeSlot({ transcribe, listeningBar }: Pick<Props, 'transcribe' | 'listeningBar'>) {
  const usual = !(listeningBar?.hideTranscribeWhileOn && transcribe?.on) && <TranscribeControl transcribe={transcribe} />;
  return transcribe?.on ? <ClarifyOrElse fallback={usual} /> : usual;
}

function InCallControls({ model, ctx, chatOpen, chatDot, onChat, onEnd, transcribe, listeningBar, onRecord }: Props) {
  const { call } = ctx;
  const leaving = call.status === 'leaving';
  const actions = callActions(call);
  // P1830: the in-call screen is a portal over any route, so the route field is a fixed label, never a path.
  usePrimaryActionWatch('call-in-call', 'call-overlay', IN_CALL_ACTIONS);
  return (
    <div className={IN_CALL_ROW} data-testid="call-controls-bar">
      <CallChatNotice chat={model.chat} chatOpen={chatOpen} onOpen={onChat} />
      {/* P1777: with the microphone lost the mute button hides, and the list stays reachable from the arrow. */}
      <WithArrow section="mic" actions={actions}>
        {!call.micLost && (
          <RoundButton testId="chat-call-mute" narrow showLabel="sm" label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={<MuteIcon muted={call.muted} speaking={!call.muted && call.tiles.some((t) => t.isLocal && t.isSpeaking)} className={ICON} />} onClick={() => void call.toggleMute()} />
        )}
      </WithArrow>
      <WithArrow section="cam" actions={actions}>
      <RoundButton
        testId="chat-call-camera"
        narrow
        showLabel="sm"
        label={call.cameraOn ? ROOM_CALL_COPY.turnCameraOff : call.cameraPending ? ROOM_CALL_COPY.cameraStarting : ROOM_CALL_COPY.turnCameraOn}
        tone={call.cameraOn ? 'neutral' : 'active'}
        busy={call.cameraPending}
        icon={call.cameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />}
        onClick={() => void call.toggleCamera()}
      />
      </WithArrow>
      <PhoneDevices actions={actions} />
      <ShareControl call={call} />
      <TranscribeSlot transcribe={transcribe} listeningBar={listeningBar} />
      <ChatControl model={model} chatOpen={chatOpen} chatDot={chatDot} onChat={onChat} />
      {/* P1799 (founder 2026-12-10, as Meet): Record lives in the ⋮ menu, not on the bar. */}
      {onRecord && <CallMoreMenu recording={ctx.recording} transcribe={transcribe} onRecord={onRecord} />}
      <Gap />
      <RoundButton testId="chat-call-leave" primaryAction="leave" narrow showLabel="sm" label={CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
    </div>
  );
}

export function CallControls(props: Props) {
  const { model, ctx } = props;
  if (model.mode === 'outcome' || model.mode === 'refused') return <OutcomeControls model={model} ctx={ctx} />;
  if (model.mode === 'ended' || model.mode === 'left') return null;
  if (model.mode === 'ringing') return <RingingControls direct={ctx.direct} />;
  return <InCallControls {...props} />;
}
