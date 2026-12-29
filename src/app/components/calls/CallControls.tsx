/**
 * @file CallControls.tsx
 * @description P1711 D24 + P1725 (2026-12-02 redesign): control table at the bottom centre
 * of the call screen.
 * - ringing (caller): Mute, Camera, Cancel; on a phone More between them, for the device lists (P1918)
 * - connecting / connected (P1857, D14, D17): Mute, Camera, Share (desktop), Chat, More, Leave. Asking, Transcribe and
 *   Clarify stand above them (calls/room/); the rest is in More.
 * - P1918: a desktop draws them in one tray with a word under each, a phone in one rounded dock without words, the same
 *   size at every moment.
 * - outcomes: Call again and Close; refusal: Close.
 */
import { useLanguage } from '@/i18n/use-language';
import { useState, type ReactNode } from 'react';
import { MessageSquare, Mic, MicOff, MonitorUp, MonitorX, MoreHorizontal, PhoneOff, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { switchMic } from '@/lib/audio/mic-owner';
import { rememberDevice, type DeviceKind } from '@/lib/calls/call-devices';
import { Arrives } from './Arrives';
import { DeviceMenu } from './DeviceMenu';
import { DevicePill } from './DevicePill';
import type { DeviceActions } from './device-menu-model';
import type { CallContextValue } from '@/app/contexts/call-context';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { callDeviceActions } from './call-device-actions';
import { MuteIcon } from './MuteIcon';
import { RoundButton } from './RoundButton';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import type { ScreenModel } from './call-screen-model';

const IN_CALL_ACTIONS = ['leave'] as const;

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
/** The outcome screens' row (Call again, Close). */
const ROW = 'flex items-end justify-center gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6';
/**
 * P1918 D1, D2: under 1024 px the call's buttons stand in one rounded dock, without words, at every moment of a call. The
 * row is exactly as tall as the row with words it replaces (6 px, the dock, then 4 px and the phone's bottom inset or 8 px:
 * 82 px under 360 px wide, 86 px, 94 px from 640 px), because the sheets that stand above it are placed from that height
 * (`--tray`, room-style.ts) and have none to spare on the smallest phone. Held low (500 px) it is 10 px lower.
 */
const DOCK_ROW = 'flex justify-center px-2 pb-[calc(0.25rem+max(0.5rem,env(safe-area-inset-bottom)))] pt-1.5 [@media(max-height:500px)]:pb-1 [@media(max-height:500px)]:pt-1';
/** 10 px around the buttons and 14 px between them: five of 44 px are 296 px, inside 320 px. The focus ring's and the
 *  unread dot's edges take this ground's colour. */
const DOCK = 'flex w-fit items-center gap-3.5 rounded-full bg-neutral-800 p-2.5 ring-1 ring-inset ring-white/[0.09] [@media(max-height:500px)]:p-1.5 [&_button:focus-visible]:ring-offset-neutral-800';
/** D14: a desktop's controls in one rounded tray. */
const TRAY = 'mx-auto mb-2 flex w-fit items-start gap-6 rounded-3xl bg-neutral-800 px-5 pb-1.5 pt-2';

/** The call's buttons at every moment of a call: a desktop's tray, a phone's dock. */
function Bar({ isDesktop, testId, children }: { isDesktop: boolean; testId: string; children: ReactNode }) {
  if (isDesktop) return <div className={TRAY} data-testid={testId}>{children}</div>;
  return (
    <div className={DOCK_ROW} data-testid={testId}>
      <div className={DOCK} data-testid="call-dock">{children}</div>
    </div>
  );
}

export interface TranscribeAction {
  on: boolean;
  starting: boolean;
  /** P1857 D85: you are muted and someone else transcribes: there is nothing to start, and unmuting joins by itself. */
  held?: boolean;
  /** Someone else in the call transcribes it and you are not in it yet. */
  elsewhere?: boolean;
  /** Your microphone is off, so no words of yours come (P1857 D114). */
  muted?: boolean;
  /** Your last press did not start it. */
  failed?: boolean;
  stopping?: boolean;
  /** Starts or joins at once: Join and the Record panel, whose own question was the question (D128). */
  start: () => void;
  /** P1857 D128: asks first when nobody in the call transcribes, otherwise as `start`. `then` runs once it starts. */
  askStart: (then?: () => void) => void;
  /** After a press that failed: at once when it was a start you had confirmed; a failed join asks where it would now start it. */
  tryAgain: () => void;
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

function OutcomeControls({ model, ctx }: Pick<Props, 'model' | 'ctx'>) {
  useLanguage();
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

/**
 * P1918 D3: while it rings the buttons are the call's own size, in the call's dock or tray. A desktop: Mute and Camera with
 * their arrows, then Cancel, with the call's short words (P1857 D38). A phone: Mute, Camera, More, Cancel; More is the one
 * control for all the device lists at the others' size, in its own popover with the ringing screen's device actions. It
 * goes with this row when ringing ends, so nothing is left open in the call.
 */
function RingingControls({ direct, isDesktop }: { direct: CallContextValue['direct']; isDesktop: boolean }) {
  useLanguage();
  const actions = ringingActions(direct);
  const arrows = isDesktop ? actions : null;
  return (
    <Bar isDesktop={isDesktop} testId="call-ringing-bar">
      <DevicePill section="mic" actions={arrows}>
        <RoundButton testId="call-mute" narrow showLabel={isDesktop} label={direct.preMuted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={direct.preMuted ? 'active' : 'neutral'} icon={direct.preMuted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={direct.togglePreMute} />
      </DevicePill>
      <DevicePill section="cam" actions={arrows}>
        <RoundButton testId="call-camera" narrow showLabel={isDesktop} label={direct.preCameraOn ? ROOM_CALL_COPY.turnCameraOff : ROOM_CALL_COPY.turnCameraOn} caption={CALL_SCREEN_COPY.camera} tone={direct.preCameraOn ? 'neutral' : 'active'} icon={direct.preCameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />} onClick={direct.togglePreCamera} />
      </DevicePill>
      {!isDesktop && <DeviceMenu variant="more" sections={['mic', 'cam']} actions={actions} />}
      <RoundButton testId="call-cancel" narrow showLabel={isDesktop} label={CALL_SCREEN_COPY.cancel} tone="end" icon={<PhoneOff className={ICON} />} onClick={direct.closeOutgoing} />
    </Bar>
  );
}

/** Opens and closes the chat; closed, it says how many messages are unread. One word under it either way, so the tray
 *  keeps its width (P1857 D55). It arrives when the call is answered, so it fades in (P1918 D6). */
function ChatControl({ model, chatOpen, chatDot, onChat, isDesktop }: Pick<Props, 'model' | 'chatOpen' | 'chatDot' | 'onChat' | 'isDesktop'>) {
  useLanguage();
  const unread = model.chat?.unreadCount ?? 0;
  return (
    <RoundButton
      testId="call-chat"
      narrow
      showLabel={isDesktop}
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
function ShareControl({ call, arrives }: { call: CallContextValue['call']; arrives: boolean }) {
  useLanguage();
  if (!call.canShare && !call.sharing) return null;
  const label = call.sharing ? ROOM_CALL_COPY.stopSharing : call.sharePending ? ROOM_CALL_COPY.shareStarting : ROOM_CALL_COPY.shareScreen;
  // P1918 D6: it arrives when the call is answered, so it fades in.
  return (
    <Arrives on={arrives}>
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
    </Arrives>
  );
}

function InCallControls({ model, ctx, chatOpen, chatDot, onChat, onEnd, isDesktop, moreOpen, onMore, arrives }: Props & { arrives: boolean }) {
  useLanguage();
  const { call } = ctx;
  const leaving = call.status === 'leaving';
  const actions = callDeviceActions(call);
  // P1830: the in-call screen is a portal over any route, so the route field is a fixed label, never a path.
  usePrimaryActionWatch('call-in-call', 'call-overlay', IN_CALL_ACTIONS);
  // P1918: a phone's dock has no arrows (More holds the devices, P1857 D17), so no pill is drawn there and a lost
  // microphone leaves no empty place. A desktop keeps the arrows' place while the call joins and has no lists yet.
  const arrows = isDesktop ? actions : null;
  return (
    <Bar isDesktop={isDesktop} testId="call-controls-bar">
      {/* P1777: with the microphone lost the mute button hides, and the list stays reachable from the arrow. */}
      <DevicePill section="mic" actions={arrows} keepPlace={isDesktop}>
        {!call.micLost && (
          <RoundButton testId="chat-call-mute" narrow showLabel={isDesktop} label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={<MuteIcon muted={call.muted} speaking={!call.muted && call.tiles.some((t) => t.isLocal && t.isSpeaking)} className={ICON} />} onClick={() => void call.toggleMute()} />
        )}
      </DevicePill>
      <DevicePill section="cam" actions={arrows} keepPlace={isDesktop}>
        <RoundButton
          testId="chat-call-camera"
          narrow
          showLabel={isDesktop}
          label={call.cameraOn ? ROOM_CALL_COPY.turnCameraOff : call.cameraPending ? ROOM_CALL_COPY.cameraStarting : ROOM_CALL_COPY.turnCameraOn}
          caption={CALL_SCREEN_COPY.camera}
          tone={call.cameraOn ? 'neutral' : 'active'}
          busy={call.cameraPending}
          icon={call.cameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />}
          onClick={() => void call.toggleCamera()}
        />
      </DevicePill>
      {isDesktop && <ShareControl call={call} arrives={arrives} />}
      <Arrives on={arrives}><ChatControl model={model} chatOpen={chatOpen} chatDot={chatDot} onChat={onChat} isDesktop={isDesktop} /></Arrives>
      <RoundButton testId="call-more" narrow showLabel={isDesktop} label={CALL_SCREEN_COPY.more} tone={moreOpen ? 'active' : 'neutral'} menuOpen={moreOpen} icon={<MoreHorizontal className={ICON} />} onClick={onMore} />
      <RoundButton testId="chat-call-leave" primaryAction="leave" narrow showLabel={isDesktop} label={model.direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
    </Bar>
  );
}

export function CallControls(props: Props) {
  const { model, ctx } = props;
  // P1918 D6: what the call adds to the ringing row fades in only here, where the ringing row was on screen before it.
  const [rang, setRang] = useState(false);
  if (model.mode === 'ringing' && !rang) setRang(true);
  if (model.mode === 'outcome' || model.mode === 'refused') return <OutcomeControls model={model} ctx={ctx} />;
  if (model.mode === 'ended' || model.mode === 'left') return null;
  if (model.mode === 'ringing') return <RingingControls direct={ctx.direct} isDesktop={props.isDesktop} />;
  return <InCallControls {...props} arrives={rang} />;
}
