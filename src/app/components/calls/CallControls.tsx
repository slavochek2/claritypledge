/**
 * @file CallControls.tsx
 * @description P1711 D24 + P1725 (2026-12-02 redesign): control table at the bottom centre
 * of the call screen.
 * - ringing (caller): Mute, Camera, Cancel
 * - connecting / connected: Mute, Camera, Transcribe, [Ring (active round only)],
 *   [Review principle (inline sm+, inside ⋯ menu on <= 480px)], Chat, Leave/End call
 * - outcomes: Call again and Close; refusal: Close.
 */
import { Bell, Captions, FileText, MessageSquare, Mic, MicOff, MoreHorizontal, PhoneOff, Video, VideoOff } from 'lucide-react';
import { TRANSCRIBE_MENU_LABEL, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { CallContextValue } from '@/app/contexts/call-context';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { RoundButton } from './RoundButton';
import type { ScreenModel } from './call-screen-model';

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
const ROW = 'flex items-end justify-center gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 sm:gap-6';
/** Fits up to 6 compact 44px controls cleanly inside 320px without wrapping or clipping; sm+ widens to 56px with labels. */
const IN_CALL_ROW = 'flex items-end justify-center gap-1 px-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:gap-5 sm:px-4 sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pt-3';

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
  showRing: boolean;
  ringBusy: boolean;
  onRing: () => void;
  onReviewPrinciple: () => void;
  selfOptedIn: boolean;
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
}

function OutcomeControls({ model, ctx }: Pick<Props, 'model' | 'ctx'>) {
  const { direct } = ctx;
  return (
    <div className={ROW}>
      {model.mode === 'outcome' && (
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

function TranscribeControl({ transcribe }: { transcribe: Props['transcribe'] }) {
  if (!transcribe) return null;
  const { on, starting, stopping = false, start, stop } = transcribe;
  const label = on ? CALL_SCREEN_COPY.stopTranscribing : starting ? TRANSCRIBE_STARTING : TRANSCRIBE_MENU_LABEL;
  return (
    <RoundButton
      testId="call-transcribe"
      narrow
      showLabel="sm"
      busy={starting || (on && stopping)}
      label={label}
      tone={on ? 'on' : 'neutral'}
      icon={<Captions className={ICON} />}
      onClick={on ? stop : starting ? () => {} : start}
    />
  );
}

function MobilePrincipleOverflow({
  onReviewPrinciple,
  transcribe,
}: {
  onReviewPrinciple: () => void;
  transcribe?: TranscribeAction | null;
}) {
  const transcribeLabel = transcribe
    ? transcribe.on ? CALL_SCREEN_COPY.stopTranscribing : transcribe.starting ? TRANSCRIBE_STARTING : TRANSCRIBE_MENU_LABEL
    : null;
  return (
    <div className="min-[481px]:hidden">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="call-more-controls"
            aria-label={LISTENING_GAME_UI.moreControls}
            title={LISTENING_GAME_UI.moreControls}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="z-[70]">
          {transcribe && transcribeLabel && (
            <DropdownMenuItem
              data-testid="call-more-transcribe"
              className="min-h-10 gap-2"
              disabled={transcribe.starting}
              onSelect={() => { if (transcribe.on) transcribe.stop(); else transcribe.start(); }}
            >
              <Captions className="h-4 w-4" aria-hidden="true" />
              <span>{transcribeLabel}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            data-testid="call-more-review-principle"
            className="min-h-10 gap-2"
            onSelect={onReviewPrinciple}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>{LISTENING_GAME_UI.reviewPrinciple}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function InCallControls({ model, ctx, chatOpen, chatDot, onChat, onEnd, transcribe, listeningBar }: Props) {
  const { call } = ctx;
  const leaving = call.status === 'leaving';
  return (
    <div className={IN_CALL_ROW} data-testid="call-controls-bar">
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
      {listeningBar ? (
        <div className="hidden min-[481px]:block">
          <TranscribeControl transcribe={transcribe} />
        </div>
      ) : (
        <TranscribeControl transcribe={transcribe} />
      )}
      {listeningBar?.showRing && (
        <RoundButton
          testId="call-bar-ring"
          narrow
          showLabel="sm"
          busy={listeningBar.ringBusy}
          label={LISTENING_GAME_UI.ring}
          tone="neutral"
          icon={<Bell className={ICON} />}
          onClick={listeningBar.onRing}
        />
      )}
      {listeningBar && (
        <>
          <div className="hidden min-[481px]:block">
            <RoundButton
              testId="call-review-principle"
              narrow
              showLabel="sm"
              label={LISTENING_GAME_UI.reviewPrinciple}
              tone="neutral"
              icon={<FileText className={ICON} />}
              onClick={listeningBar.onReviewPrinciple}
            />
          </div>
          <MobilePrincipleOverflow onReviewPrinciple={listeningBar.onReviewPrinciple} transcribe={transcribe} />
        </>
      )}
      <RoundButton testId="call-chat" narrow showLabel="sm" label={chatOpen ? CALL_SCREEN_COPY.closeChat : CALL_SCREEN_COPY.chat} tone={chatOpen ? 'active' : 'neutral'} dot={chatDot && !chatOpen} dotLabel={CALL_SCREEN_COPY.newMessage} icon={<MessageSquare className={ICON} />} onClick={onChat} />
      <Gap />
      <RoundButton testId="chat-call-leave" narrow showLabel="sm" label={model.direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
    </div>
  );
}

export function CallControls(props: Props) {
  const { model, ctx } = props;
  if (model.mode === 'outcome' || model.mode === 'refused') return <OutcomeControls model={model} ctx={ctx} />;
  if (model.mode === 'ended') return null;
  if (model.mode === 'ringing') return <RingingControls direct={ctx.direct} />;
  return <InCallControls {...props} />;
}
