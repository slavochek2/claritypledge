/**
 * @file GuestTile.tsx
 * @description The person's own tile on every screen before the call (P1825 the waiting screen; P1809, founder 2026-12-15, from the
 * first one, like Meet): camera off by default, initials on a dark tile, and the microphone and camera toggles. The choices live in
 * use-guest-preview.ts, held by the page, so they carry from one screen to the next and into the call.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { GuestPreview } from './use-guest-preview';

function Toggle({ on, label, hint, onClick, disabled, children }: {
  on: boolean;
  label: string;
  hint: string | null;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex w-20 flex-col items-center gap-1">
      <Button
        type="button"
        variant="outline"
        aria-label={label}
        aria-pressed={on}
        aria-disabled={disabled || undefined}
        onClick={onClick}
        className={cn('h-12 w-12 rounded-full p-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50', !on && 'bg-muted')}
      >
        {children}
      </Button>
      <span className="min-h-4 text-xs text-muted-foreground" data-testid={hint ? 'guest-hint' : undefined}>{hint}</span>
    </div>
  );
}

export function GuestTile({ preview, name }: { preview: GuestPreview; name: string }) {
  const { micOn, camOn, stream, micHint, camHint, toggleMic, toggleCamera } = preview;
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl bg-neutral-900" data-testid="guest-tile">
        {stream ? (
          <video ref={videoRef} autoPlay playsInline muted data-testid="guest-preview" className="h-full w-full -scale-x-100 object-cover" />
        ) : (
          <PersonAvatar person={{ name: name.trim() || 'You', hasPledged: false }} size="lg" />
        )}
      </div>
      <div className="flex justify-center gap-4">
        <Toggle on={micOn} label={micOn ? 'Turn off microphone' : 'Turn on microphone'} hint={micHint} onClick={toggleMic} disabled={!!micHint}>
          {micOn ? <Mic className="h-5 w-5" aria-hidden="true" /> : <MicOff className="h-5 w-5" aria-hidden="true" />}
        </Toggle>
        <Toggle on={camOn} label={camOn ? 'Turn off camera' : 'Turn on camera'} hint={camHint} onClick={() => void toggleCamera()}>
          {camOn ? <Video className="h-5 w-5" aria-hidden="true" /> : <VideoOff className="h-5 w-5" aria-hidden="true" />}
        </Toggle>
      </div>
    </div>
  );
}
