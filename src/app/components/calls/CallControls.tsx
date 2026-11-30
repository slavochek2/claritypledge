/**
 * @file CallControls.tsx
 * @description P1711 D24's control table, bottom centre of the call screen:
 * - ringing (caller): Mute, Camera, then the red Cancel;
 * - connecting and connected: Mute, Camera, Chat, then the red End call (direct) or Leave (group, event);
 * - outcomes: Call again and Close; a refusal: Close.
 * Mute and Camera while ringing act on the held microphone and camera and carry over to the call (use-direct-call-flow).
 */
import { Captions, MessageSquare, Mic, MicOff, PhoneOff, Video, VideoOff } from 'lucide-react';
import { TRANSCRIBE_MENU_LABEL, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { Button } from '@/components/ui/button';
import type { CallContextValue } from '@/app/contexts/call-context';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { RoundButton } from './RoundButton';
import type { ScreenModel } from './call-screen-model';

const ICON = 'h-6 w-6';
const ROW = 'flex items-end justify-center gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6';
/** Five 48 px controls with 8 px between them fit a 320 px screen; from sm up they are 56 px with the wider gaps. */
const IN_CALL_ROW = 'flex items-end justify-center gap-2 px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6 sm:px-4';

function Gap() {
  return <span aria-hidden="true" className="w-1 sm:w-6" />;
}

/** The call's chat's transcript: whether this person is recording it, and how to start (or join) and stop it. */
export interface TranscribeAction {
  on: boolean;
  /** The microphone and room are opening for this chat: "Starting…", and a press does nothing (review, Codex 6). */
  starting: boolean;
  /** Stop was pressed and the last audio is being saved: a press does nothing, as on the recording line (review round 8,
   *  Codex 5). */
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
  transcribe?: TranscribeAction;
}

/** The outcomes (declined, busy, no answer): Call again and Close; a refusal: Close. */
function OutcomeControls({ model, ctx }: Pick<Props, 'model' | 'ctx'>) {
  const { direct } = ctx;
  return (
    <div className={ROW}>
      {model.mode === 'outcome' && (
        <Button data-testid="call-again" className="min-h-11 min-w-28" onClick={() => ctx.ring(model.conversationId, direct.outgoing?.video ?? false)}>
          {CALL_SCREEN_COPY.callAgain}
        </Button>
      )}
      {/* Review round 2 (Codex 14): backing out is a ghost button (design-system button rule 3), light on the dark screen. */}
      <Button data-testid="call-close" variant="ghost" className="min-h-11 min-w-28 text-white/85 hover:bg-white/10 hover:text-white" onClick={direct.closeOutgoing}>
        {CALL_SCREEN_COPY.close}
      </Button>
    </div>
  );
}

/** The caller waits: Mute and Camera act on the held microphone and camera, then the red Cancel. */
function RingingControls({ direct }: { direct: CallContextValue['direct'] }) {
  return (
    <div className={ROW}>
      <RoundButton testId="call-mute" showLabel="sm" label={direct.preMuted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={direct.preMuted ? 'active' : 'neutral'} icon={direct.preMuted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={direct.togglePreMute} />
      <RoundButton testId="call-camera" showLabel="sm" label={direct.preCameraOn ? ROOM_CALL_COPY.turnCameraOff : ROOM_CALL_COPY.turnCameraOn} tone={direct.preCameraOn ? 'neutral' : 'active'} icon={direct.preCameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />} onClick={direct.togglePreCamera} />
      <Gap />
      <RoundButton testId="call-cancel" showLabel="sm" label={CALL_SCREEN_COPY.cancel} tone="end" icon={<PhoneOff className={ICON} />} onClick={direct.closeOutgoing} />
    </div>
  );
}

/** P1711 (founder, 2026-11-26): Transcribe is a main control. On, it is filled blue and stops the transcript when pressed
 *  (the recording line's Stop does the same). Absent until the chat's transcribe code has loaded, and for a chat with none. */
function TranscribeControl({ transcribe }: { transcribe: Props['transcribe'] }) {
  if (!transcribe) return null;
  const { on, starting, stopping = false, start, stop } = transcribe;
  const label = on ? CALL_SCREEN_COPY.stopTranscribing : starting ? TRANSCRIBE_STARTING : TRANSCRIBE_MENU_LABEL;
  return (
    <RoundButton
      testId="call-transcribe"
      narrow
      showLabel="sm"
      // An action named for what it does, as Mute and Camera are: no pressed state, so a screen reader never meets a
      // pressed "Stop transcribing" (review round 40, Codex 4). Its blue fill still shows it is on.
      busy={starting || (on && stopping)}
      label={label}
      tone={on ? 'on' : 'neutral'}
      icon={<Captions className={ICON} />}
      onClick={on ? stop : starting ? () => {} : start}
    />
  );
}

/** Connecting and in the call: Mute, Camera, Transcribe, Chat, then the red End call (direct) or Leave (group, event). */
function InCallControls({ model, ctx, chatOpen, chatDot, onChat, onEnd, transcribe }: Props) {
  const { call } = ctx;
  const leaving = call.status === 'leaving';
  return (
    <div className={IN_CALL_ROW}>
      {!call.micLost && (
        <RoundButton testId="chat-call-mute" narrow showLabel="sm" label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={call.muted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={() => void call.toggleMute()} />
      )}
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
      <TranscribeControl transcribe={transcribe} />
      <RoundButton testId="call-chat" narrow showLabel="sm" label={chatOpen ? CALL_SCREEN_COPY.closeChat : CALL_SCREEN_COPY.chat} tone={chatOpen ? 'active' : 'neutral'} dot={chatDot && !chatOpen} dotLabel={CALL_SCREEN_COPY.newMessage} icon={<MessageSquare className={ICON} />} onClick={onChat} />
      <Gap />
      <RoundButton testId="chat-call-leave" narrow showLabel="sm" label={model.direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
    </div>
  );
}

// Review round 4 (quality ratchet): one component per mode, so no single one carries every branch.
export function CallControls(props: Props) {
  const { model, ctx } = props;
  if (model.mode === 'outcome' || model.mode === 'refused') return <OutcomeControls model={model} ctx={ctx} />;
  if (model.mode === 'ended') return null;
  if (model.mode === 'ringing') return <RingingControls direct={ctx.direct} />;
  return <InCallControls {...props} />;
}
