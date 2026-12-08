/**
 * @file CallFloatingWindow.tsx
 * @description P1796: the floating call window, a second view of the same call drawn into a document picture-in-picture
 * window. Loaded only once a call is live (the host lazy-imports this file). It shows the other person (video, or name and
 * initial), Mute, Stop sharing while this person shares, and the call page's End call / Leave; alone, "Waiting for others
 * to join". It publishes nothing and only attaches tracks this page already receives; the engine counts video attached in a
 * document picture-in-picture window as visible, so the adaptive stream keeps it moving while the tab is hidden.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, MonitorX, PhoneOff } from 'lucide-react';
import type { CallTile, UseCall } from '@/lib/calls/call-config';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { RoundButton } from './RoundButton';
import { TrackVideo } from './CallVideo';
import { EMPTY_SPEAKER_MEMORY, pickShownTile, rememberSpeakers } from './floating-window-model';
import { useFloatingWindow } from './use-floating-window';

const ICON = 'h-5 w-5';

interface Props {
  call: UseCall;
  /** A 1:1 call: the end button reads "End call"; otherwise "Leave". */
  direct: boolean;
  onEnd: () => void;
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
    <div className="flex flex-col items-center gap-2" data-testid="floating-call-person">
      <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-full bg-white/15 text-2xl font-semibold">{initial}</span>
      {name && <span className="max-w-full truncate px-2 text-sm">{name}</span>}
    </div>
  );
}

export function FloatingCallView({ call, direct, onEnd, shown }: Props & { shown: CallTile | null }) {
  const leaving = call.status === 'leaving';
  return (
    <div data-testid="floating-call-window" className="flex h-screen w-screen flex-col overflow-hidden bg-neutral-900 text-white">
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden" data-testid="floating-call-stage">
        {shown ? <Person tile={shown} /> : <p className="px-3 text-center text-sm text-white/80">{CALL_SCREEN_COPY.waitingForOthers}</p>}
        {shown?.video && shown.name.trim() && (
          <span className="absolute bottom-1 left-1.5 max-w-[70%] truncate rounded bg-black/50 px-1.5 text-xs" data-testid="floating-call-name">{shown.name}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-center gap-2 px-2 py-1.5" data-testid="floating-call-controls">
        {!call.micLost && (
          <RoundButton testId="floating-call-mute" small showLabel={false} label={call.muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} tone={call.muted ? 'active' : 'neutral'} icon={call.muted ? <MicOff className={ICON} /> : <Mic className={ICON} />} onClick={() => void call.toggleMute()} />
        )}
        {call.sharing && (
          <RoundButton testId="floating-call-stop-share" small showLabel={false} label={ROOM_CALL_COPY.stopSharing} tone="on" busy={call.sharePending} icon={<MonitorX className={ICON} />} onClick={() => void call.toggleShare()} />
        )}
        <RoundButton testId="floating-call-end" small showLabel={false} label={direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave} tone="end" busy={leaving} icon={<PhoneOff className={ICON} />} onClick={onEnd} />
      </div>
    </div>
  );
}

/** Default export for the host's lazy import: owns the window for as long as the call is live. */
export default function CallFloatingWindow(props: Props) {
  const win = useFloatingWindow();
  // Kept here, mounted for the whole call, so closing and reopening the window keeps who spoke last.
  const shown = useShownTile(props.call.tiles);
  const [title] = useState(() => document.title);
  useEffect(() => {
    if (win) win.document.title = title;
  }, [win, title]);
  return win ? createPortal(<FloatingCallView {...props} shown={shown} />, win.document.body) : null;
}
