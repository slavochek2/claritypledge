/**
 * @file CallControls.tsx
 * @description P1711 D24 + P1725 (2026-12-02 redesign): control table at the bottom centre
 * of the call screen.
 * - ringing (caller): Mute, Camera, Cancel
 * - connecting / connected (P1857, D14, D17): Mute, Camera, Share (desktop), Chat, More, Leave, each with its word. Asking,
 *   Transcribe and Clarify stand above them (calls/room/); the rest is in More.
 * - outcomes: Call again and Close; refusal: Close.
 */
import type { ReactNode } from 'react';
import { MessageSquare, Mic, MicOff, MonitorUp, MonitorX, MoreHorizontal, PhoneOff, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { switchMic } from '@/lib/audio/mic-owner';
import { rememberDevice, type DeviceKind } from '@/lib/calls/call-devices';
import { DeviceMenu } from './DeviceMenu';
import type { DeviceActions } from './device-menu-model';
import type { CallContextValue } from '@/app/contexts/call-context';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CallChatNotice } from './CallChatNotice';
import { callDeviceActions } from './call-device-actions';
import { MuteIcon } from './MuteIcon';
import { RoundButton } from './RoundButton';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import type { ScreenModel } from './call-screen-model';

const IN_CALL_ACTIONS = ['leave'] as const;

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
const ROW = 'flex items-end justify-center gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6';
/** D17: five buttons with their words, inside 320 px. */
const PHONE_ROW = 'flex items-start justify-around px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 [@media(max-height:500px)]:pb-1 [@media(max-height:500px)]:pt-1';
/** D14: a desktop's controls in one rounded tray. */
const TRAY = 'mx-auto mb-2 flex w-fit items-start gap-6 rounded-3xl bg-neutral-800 px-5 pb-1.5 pt-2';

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

interface Props {
  model: ScreenModel;
  ctx: CallContextValue;
  chatOpen: boolean;
  chatDot: boolean;
  onChat: () => void;
  onEnd: () => void;
  isDesktop: boolean;
  moreOpen: boolean;
  onMore: () => void;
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

/** Opens and closes the chat; closed, it says how many messages are unread. One word under it either way, so the tray
 *  keeps its width (P1857 D55). */
function ChatControl({ model, chatOpen, chatDot, onChat }: Pick<Props, 'model' | 'chatOpen' | 'chatDot' | 'onChat'>) {
  const unread = model.chat?.unreadCount ?? 0;
  return (
    <RoundButton
      testId="call-chat"
      narrow
      label={chatOpen ? CALL_SCREEN_COPY.closeChat : CALL_SCREEN_COPY.chat}
      caption={CALL_SCREEN_COPY.chat}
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
      label={label}
      caption={call.sharing ? label : ROOM_CALL_COPY.shareScreen}
      tone={call.sharing ? 'on' : 'neutral'}
      busy={call.sharePending}
      icon={call.sharing ? <MonitorX className={ICON} /> : <MonitorUp className={ICON} />}
      onClick={() => void call.toggleShare()}
    />
  );
}

function InCallControls({ model, ctx, chatOpen, chatDot, onChat, onEnd, isDesktop, moreOpen, onMore }: Props) {
  const { call } = ctx;
  const leaving = call.status === 'leaving';
  const actions = callDeviceActions(call);
  // P1830: the in-call screen is a portal over any route, so the route field is a fixed label, never a path.
  usePrimaryActionWatch('call-in-call', 'call-overlay', IN_CALL_ACTIONS);
  return (
    <div className={isDesktop ? TRAY : PHONE_ROW} data-testid="call-controls-bar">
      <CallChatNotice chat={model.chat} chatOpen={chatOpen} onOpen={onChat} />
      {/* P1777: with the microphone lost the mute button hides, and the list stays reachable from the arrow. */}
      <WithArrow section="mic" actions={actions}>
        {!call.micLost && (
          <RoundButton testId="chat-call-mute" narrow label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={<MuteIcon muted={call.muted} speaking={!call.muted && call.tiles.some((t) => t.isLocal && t.isSpeaking)} className={ICON} />} onClick={() => void call.toggleMute()} />
        )}
      </WithArrow>
      <WithArrow section="cam" actions={actions}>
        <RoundButton
          testId="chat-call-camera"
          narrow
          label={call.cameraOn ? ROOM_CALL_COPY.turnCameraOff : call.cameraPending ? ROOM_CALL_COPY.cameraStarting : ROOM_CALL_COPY.turnCameraOn}
          caption={CALL_SCREEN_COPY.camera}
          tone={call.cameraOn ? 'neutral' : 'active'}
          busy={call.cameraPending}
          icon={call.cameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />}
          onClick={() => void call.toggleCamera()}
        />
      </WithArrow>
      {isDesktop && <ShareControl call={call} />}
      <ChatControl model={model} chatOpen={chatOpen} chatDot={chatDot} onChat={onChat} />
      <RoundButton testId="call-more" narrow label={CALL_SCREEN_COPY.more} tone={moreOpen ? 'active' : 'neutral'} menuOpen={moreOpen} icon={<MoreHorizontal className={ICON} />} onClick={onMore} />
      <RoundButton testId="chat-call-leave" primaryAction="leave" narrow label={CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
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
