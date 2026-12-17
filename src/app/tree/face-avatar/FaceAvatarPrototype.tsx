/**
 * @file FaceAvatarPrototype.tsx
 * @description Dev-only phone-first prototype: the camera reads the face on-device and a chosen avatar copies the
 * expression. No emotion labels, no network calls beyond the library and model download, no storage.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AvatarId } from './avatar-list';
import { AvatarView } from './AvatarView';
import { FaceAvatarControls } from './FaceAvatarControls';
import { useFaceAvatar, type ErrorKind, type FaceAvatarState } from './use-face-avatar';

const ERROR_TEXT: Record<ErrorKind, string> = {
  denied: 'Camera access was blocked. Allow the camera for this site in the browser settings, then try again.',
  none: 'No front camera found.',
  busy: "The camera couldn't start. Close other apps using the camera, then try again.",
  insecure: 'The camera only works on a secure page. Open it at localhost (adb reverse) or over https.',
  library: "The face reader didn't load. Check the connection and try again.",
};

function PhaseMessage({ fa }: { fa: FaceAvatarState }) {
  const { phase, error, start } = fa;
  if (phase === 'idle' || phase === 'loading') {
    // P1586: the wait is the control's own operation label ("Starting the camera…"), not loose page text.
    const loading = phase === 'loading';
    return (
      <>
        <p className="text-center text-sm">The camera reads your face on this device and the avatar copies it.</p>
        <Button className="h-12 w-full" aria-busy={loading || undefined} onClick={loading ? undefined : start}>
          {loading ? 'Starting the camera…' : 'Turn on camera'}
        </Button>
      </>
    );
  }
  if (phase !== 'error') return null;
  const showDetail = (error.kind === 'library' || error.kind === 'busy') && error.detail;
  return (
    <div className="flex flex-col items-center gap-2 text-center" role="alert">
      <p className="text-sm">{ERROR_TEXT[error.kind]}</p>
      {showDetail && <p className="text-xs text-muted-foreground">{error.detail}</p>}
      <Button variant="outline" className="h-10" onClick={start}>Try again</Button>
    </div>
  );
}

export function FaceAvatarPrototype() {
  const fa = useFaceAvatar();
  const [avatar, setAvatar] = useState<AvatarId>('face');
  const [preview, setPreview] = useState(false);
  const running = fa.phase === 'running';
  const videoClass = preview && running
    ? 'absolute bottom-2 right-2 h-[72px] w-[96px] scale-x-[-1] rounded border border-blue-600 object-cover'
    : 'pointer-events-none absolute bottom-0 right-0 h-[72px] w-[96px] opacity-0';

  return (
    <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-4">
      <h1 className="text-base font-semibold">Face avatar (prototype)</h1>
      <p className="text-sm text-muted-foreground">Your face stays on this phone. Only the avatar is shown.</p>

      <div className="relative aspect-square w-[min(90vw,420px)] overflow-hidden rounded-xl border border-blue-600 bg-white">
        <AvatarView store={fa.store} avatar={avatar} live={running} />
        <video ref={fa.videoRef} playsInline muted autoPlay className={videoClass} />
      </div>

      <PhaseMessage fa={fa} />
      {running && <FaceAvatarControls fa={fa} avatar={avatar} onAvatar={setAvatar} preview={preview} onPreview={setPreview} />}
    </main>
  );
}
