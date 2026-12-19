/**
 * @file GuestTile.tsx
 * @description The person's own tile on every screen before the call (P1825 the waiting screen; P1809, founder 2026-12-15, from the
 * first one, like Meet): camera off by default, initials on a dark tile, and the microphone and camera toggles, drawn as the call tray's Mute and Camera, arrow included (P1857 D49, D77). The choices live in
 * use-guest-preview.ts, held by the page, so they carry from one screen to the next and into the call.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import { DeviceMenu } from '@/app/components/calls/DeviceMenu';
import { DevicePill } from '@/app/components/calls/DevicePill';
import type { GuestPreview } from './use-guest-preview';
import { HINT_BLOCKED, unblockLine } from './guest-waiting-copy';
import { DARK_MUTED, DARK_TILE } from './meeting-dark';

function Toggle({ on, label, hint, onClick, disabled, children }: {
  on: boolean;
  label: string;
  hint: string | null;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    // From sm up as wide as its circle, so it never lies over the arrow; a longer hint stands centred under it.
    <div className="flex min-w-20 flex-col items-center gap-1 sm:w-14 sm:min-w-0">
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        aria-disabled={disabled || undefined}
        onClick={onClick}
        className={cn(
          // The call tray's own Mute and Camera (RoundButton): neutral while on, filled light while off.
          'flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-900 sm:h-14 sm:w-14',
          on ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-white text-neutral-900 hover:bg-white/90',
          'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
        )}
      >
        {children}
      </button>
      <span className={cn('min-h-4 max-w-28 text-center text-xs sm:w-max', DARK_MUTED)} data-testid={hint ? 'guest-hint' : undefined}>{hint}</span>
    </div>
  );
}

/** What the browser blocks, in one line on how to undo it (P1857 D84); null when it blocks nothing. */
function blockedLine(mic: boolean, cam: boolean): string | null {
  if (!mic && !cam) return null;
  return unblockLine(mic && cam ? 'microphone and camera' : mic ? 'microphone' : 'camera');
}

export function GuestTile({ preview, name }: { preview: GuestPreview; name: string }) {
  const { micOn, camOn, stream, micHint, camHint, toggleMic, toggleCamera, devices } = preview;
  const undo = blockedLine(micHint === HINT_BLOCKED, camHint === HINT_BLOCKED);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className={`relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl ${DARK_TILE}`} data-testid="guest-tile">
        {stream ? (
          <video ref={videoRef} autoPlay playsInline muted data-testid="guest-preview" className="h-full w-full -scale-x-100 object-cover" />
        ) : (
          <PersonAvatar person={{ name: name.trim() || 'You', hasPledged: false }} size="lg" />
        )}
      </div>
      <div className="flex items-start justify-center gap-4 sm:gap-6">
        {/* D59, D77: from sm up the arrow and its button are one pill, as in the call. */}
        <DevicePill section="mic" actions={devices}>
          <Toggle on={micOn} label={micOn ? 'Turn off microphone' : 'Turn on microphone'} hint={micHint} onClick={toggleMic} disabled={!!micHint}>
            {micOn ? <Mic className="h-5 w-5" aria-hidden="true" /> : <MicOff className="h-5 w-5" aria-hidden="true" />}
          </Toggle>
        </DevicePill>
        {/* Below sm one button opens all the lists, as in the call tray (CallControls). */}
        <div className="flex h-12 items-center sm:hidden"><DeviceMenu variant="sheet" sections={['mic', 'cam']} actions={devices} /></div>
        <DevicePill section="cam" actions={devices}>
          <Toggle on={camOn} label={camOn ? 'Turn off camera' : 'Turn on camera'} hint={camHint} onClick={() => void toggleCamera()}>
            {camOn ? <Video className="h-5 w-5" aria-hidden="true" /> : <VideoOff className="h-5 w-5" aria-hidden="true" />}
          </Toggle>
        </DevicePill>
      </div>
      {undo && <p data-testid="guest-unblock" className={cn('text-center text-xs', DARK_MUTED)}>{undo}</p>}
    </div>
  );
}
