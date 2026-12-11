/**
 * @file GuestWaitingScreen.tsx
 * @description P1825: what a guest sees while the host has not let them in yet, like Meet's lobby: their own tile (camera off by
 * default, initials on a dark tile), mic and camera toggles, the waiting line with a spinner, and Cancel. Mounted only
 * in the waiting state, so leaving that state unmounts it and stops every track it opened (use-guest-preview.ts).
 */
import { useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { ClarityLoader } from '@/components/ui/clarity-loader';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import { GUEST_WAITING_LINE } from './guest-waiting-copy';
import { useGuestPreview, type GuestHandle } from './use-guest-preview';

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

export function GuestWaitingScreen({ handle, onCancel, busy, error }: {
  handle: MutableRefObject<GuestHandle | null>;
  onCancel: () => void;
  busy: boolean;
  error: ReactNode;
}) {
  const { user } = useAuth();
  const { micOn, camOn, stream, micHint, camHint, toggleMic, toggleCamera } = useGuestPreview(handle);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <>
      <div
        className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-2xl bg-neutral-900"
        data-testid="guest-tile"
      >
        {stream ? (
          <video ref={videoRef} autoPlay playsInline muted data-testid="guest-preview" className="h-full w-full -scale-x-100 object-cover" />
        ) : (
          <PersonAvatar person={{ name: user?.name?.trim() || 'You', hasPledged: false }} size="lg" />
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
      <p role="status" className="flex items-center justify-center gap-2 text-base text-foreground">
        <ClarityLoader size="sm" />
        <span>{GUEST_WAITING_LINE}</span>
      </p>
      <Button size="lg" variant="outline" className="w-full" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      {error}
    </>
  );
}
