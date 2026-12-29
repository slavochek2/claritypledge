/**
 * @file CallFloatingWindow.tsx
 * @description P1796: the floating call window, a second view of the same call drawn into a document picture-in-picture
 * window. Loaded only once a call is live (the host lazy-imports this file). It shows the other person (video, or name and
 * initial), this person's own camera small in a corner while it is on, and the call page's own Mute, camera, Share screen /
 * Stop sharing and End call / Leave (founder, 2026-12-08, after Google Meet's window; End call in a one-on-one, P1920 D1); alone, "Waiting for others to join",
 * and while "Are you still there?" is open that question with Stay (P1965).
 * It adds no track of its own and only attaches tracks this page already receives or sends; the engine counts video
 * attached in a document picture-in-picture window as visible, so the adaptive stream keeps it moving while the tab is hidden.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff } from 'lucide-react';
import type { CallTile, UseCall } from '@/lib/calls/call-config';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { RoundButton } from './RoundButton';
import { TrackVideo } from './CallVideo';
import { ConnectionBars, CornerBars } from './ConnectionBars';
import { EMPTY_SPEAKER_MEMORY, pickShownTile, rememberSpeakers } from './floating-window-model';
import { useFloatingWindow } from './use-floating-window';
import { setFloatingWindow, setFloatingWindowOpen } from './floating-window-store';
import { useAloneQuestion, type AloneQuestion } from './alone-question-store';
import { FloatingAloneQuestion } from './FloatingAloneQuestion';
import { WaitingChip } from './WaitingChip';
import { HostMutedLine } from './HostMutedLine';

const ICON = 'h-5 w-5';

interface Props {
  call: UseCall;
  /** P1920 D1: a one-on-one call: the end button reads "End call"; otherwise "Leave". */
  direct?: boolean;
  onEnd: () => void;
  /** P1793 (review round 10): the call screen's line for the person who stays ("{name} left the call…"), shown in place
   *  of the waiting line while nobody else is in the call. */
  notice?: string | null;
  /** P1825 §5: how many guests wait for the host (0 or absent for everyone else); the chip returns to the call on People. */
  waiting?: number;
  onOpenPeople?: () => void;
}

/** Who to show: the speaker memory lives here, so it lasts as long as the call, open window or not. */
function useShownTile(tiles: UseCall['tiles']) {
  const memory = useRef(EMPTY_SPEAKER_MEMORY);
  memory.current = rememberSpeakers(memory.current, tiles, Date.now());
  return pickShownTile(tiles, memory.current);
}

function Person({ tile }: { tile: CallTile }) {
  if (tile.video) return <TrackVideo track={tile.video} className="absolute inset-0" />;
  const name = tile.name.trim();
  const initial = name.charAt(0).toUpperCase() || '?';
  return (
    <div className="flex max-w-full flex-col items-center gap-1" data-testid="floating-call-person">
      <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-xl font-semibold">{initial}</span>
      {name && (
        <span className="flex max-w-full items-center gap-1 px-2 text-xs">
          <ConnectionBars quality={tile.quality} />
          <span className="min-w-0 truncate">{name}</span>
        </span>
      )}
    </div>
  );
}

/** The other person large; this person's own camera small in a corner while it is on, mirrored as on the call page. */
function FloatingStage({ call, shown, notice, question, chip }: { call: UseCall; shown: CallTile | null; notice?: string | null; question: AloneQuestion | null; chip: boolean }) {
  useLanguage();
  // P1965: with the question open the person's own picture is not drawn, so the question fits the smallest window.
  const self = question ? undefined : call.tiles.find((t) => t.isLocal);
  // Centred content (initial and name, or the waiting line) sits above the self-view, never under it: the self-view's
  // height is about 17% of the window's width (30% wide, 16:9).
  const clearSelfView = !!self?.video && !shown?.video;
  return (
    <div className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${clearSelfView ? 'pb-[18vw]' : ''}`} data-testid="floating-call-stage">
      {question ? <FloatingAloneQuestion question={question} narrow={chip} /> : shown ? <Person tile={shown} /> : <p className="px-3 text-center text-sm text-white/80" data-testid="floating-call-waiting">{notice ?? CALL_SCREEN_COPY.waitingForOthers}</p>}
      {!question && shown?.video && shown.name.trim() && (
        <span className="absolute bottom-1 left-1.5 flex max-w-[60%] items-center gap-1 rounded bg-black/50 px-1.5 text-xs">
          <ConnectionBars quality={shown.quality} />
          <span className="min-w-0 truncate" data-testid="floating-call-name">{shown.name}</span>
        </span>
      )}
      {self?.video && (
        <div data-testid="floating-call-self-view" className="absolute bottom-1.5 right-1.5 aspect-video w-[30%] max-w-40 overflow-hidden rounded-md border border-white/20 bg-black shadow-lg">
          <TrackVideo track={self.video} mirror />
          <CornerBars quality={self.quality} name={self.name} />
        </div>
      )}
    </div>
  );
}

/** Share screen while not sharing (where the call page offers it), Stop sharing while sharing: the call page's button. */
function FloatingShare({ call }: { call: UseCall }) {
  useLanguage();
  if (!call.canShare && !call.sharing) return null;
  const label = call.sharing ? ROOM_CALL_COPY.stopSharing : call.sharePending ? ROOM_CALL_COPY.shareStarting : ROOM_CALL_COPY.shareScreen;
  return (
    <RoundButton testId="floating-call-share" small showLabel={false} label={label} tone={call.sharing ? 'on' : 'neutral'} busy={call.sharePending} icon={call.sharing ? <MonitorX className={ICON} /> : <MonitorUp className={ICON} />} onClick={() => void call.toggleShare()} />
  );
}

function FloatingControls({ call, direct = false, onEnd }: Props) {
  useLanguage();
  const leaving = call.status === 'leaving';
  const cameraLabel = call.cameraOn ? ROOM_CALL_COPY.turnCameraOff : call.cameraPending ? ROOM_CALL_COPY.cameraStarting : ROOM_CALL_COPY.turnCameraOn;
  return (
    <div className="flex shrink-0 items-center justify-center gap-2 px-2 py-1.5" data-testid="floating-call-controls">
      {!call.micLost && (
        <RoundButton testId="floating-call-mute" small showLabel={false} label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={call.muted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={() => void call.toggleMute()} />
      )}
      <RoundButton testId="floating-call-camera" small showLabel={false} label={cameraLabel} tone={call.cameraOn ? 'neutral' : 'active'} busy={call.cameraPending} icon={call.cameraOn ? <Video className={ICON} /> : <VideoOff className={ICON} />} onClick={() => void call.toggleCamera()} />
      <FloatingShare call={call} />
      <RoundButton testId="floating-call-end" small showLabel={false} label={direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
    </div>
  );
}

/** No ⋮ menu (founder, 2026-12-08): the window holds the stage and the four call buttons only. */
export function FloatingCallView({ call, direct, onEnd, shown, notice, waiting = 0, onOpenPeople }: Props & { shown: CallTile | null }) {
  const question = useAloneQuestion();
  return (
    <div data-testid="floating-call-window" className="relative flex h-screen w-screen flex-col overflow-hidden bg-neutral-900 text-white">
      {onOpenPeople && <WaitingChip count={waiting} onClick={onOpenPeople} words={question ? 'number' : 'full'} className="absolute right-1.5 top-1.5 z-10" />}
      <FloatingStage call={call} shown={shown} notice={notice} question={question} chip={waiting > 0} />
      {!question && <HostMutedLine call={call} testId="floating-call-host-muted" className="shrink-0 px-2 pt-1 text-center text-xs" />}
      <FloatingControls call={call} direct={direct} onEnd={onEnd} />
    </div>
  );
}

/** Default export for the host's lazy import: owns the window for as long as the call is live. */
export default function CallFloatingWindow(props: Props) {
  const win = useFloatingWindow();
  // Kept here, mounted for the whole call, so closing and reopening the window keeps who spoke last.
  const shown = useShownTile(props.call.tiles);
  // The page's title as the window opens.
  useEffect(() => {
    if (win) win.document.title = document.title;
  }, [win]);
  // P1825 §5: while the window is open the host's waiting list keeps being read although the page is hidden.
  useEffect(() => {
    setFloatingWindowOpen(win !== null);
    return () => setFloatingWindowOpen(false);
  }, [win]);
  // P1965: the window in use may be this one, not the page's.
  useEffect(() => {
    setFloatingWindow(win);
    return () => setFloatingWindow(null);
  }, [win]);
  return win ? createPortal(<FloatingCallView {...props} shown={shown} />, win.document.body) : null;
}
