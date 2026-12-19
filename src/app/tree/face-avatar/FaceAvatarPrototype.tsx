/**
 * @file FaceAvatarPrototype.tsx
 * @description Dev-only phone-first prototype: the camera reads the face on-device and a chosen avatar copies the
 * expression. No emotion labels, no network calls beyond the library and model download, no storage.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FIRST_CHARACTER, FIRST_DRAWING, type AvatarId } from './avatar-list';
import { AvatarView } from './AvatarView';
import { FaceAvatarControls } from './FaceAvatarControls';
import { has3D } from './head3d/three-loader';
import { MovementTest } from './MovementTest';
import { PointsOverlay } from './PointsOverlay';
import { PullFaces } from './PullFaces';
import { ScoreBars } from './ScoreBars';
import type { Results } from './use-movement-test';
import { TakePanel, TakePrompts } from './takes/TakePanel';
import { useTakeRecorder, type TakeRecorder } from './takes/use-take-recorder';
import { useFaceAvatar, type ErrorKind, type FaceAvatarState } from './use-face-avatar';

const ERROR_TEXT: Record<ErrorKind, string> = {
  denied: 'Camera access was blocked. Allow the camera for this site in the browser settings, then try again.',
  none: 'No front camera found.',
  busy: "The camera couldn't start. Close other apps using the camera, then try again.",
  insecure: "The camera can't be used here. Open the page's https link in Chrome or Safari.",
  library: "The face reader didn't load. Check the connection and try again.",
};

type Panel = 'none' | 'pull' | 'movement' | 'takes';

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

// One <video> element for every view: only its classes change, so the camera never restarts.
const VIDEO_LARGE = 'absolute bottom-0 left-0 aspect-[4/3] w-full scale-x-[-1] rounded-xl border border-blue-600 object-cover';
const VIDEO_SMALL = 'absolute right-2 top-[calc(min(90vw,420px)-80px)] h-[72px] w-[96px] scale-x-[-1] rounded border border-blue-600 object-cover';
// The takes panel shows the whole frame, mirrored, small enough that prompt, picture and Stop fit a 360 x 640 screen.
const VIDEO_TAKES = 'mx-auto block aspect-[4/3] max-w-full scale-x-[-1] rounded-xl border border-blue-600 object-contain';
const TAKES_RECORDING = `${VIDEO_TAKES} h-[min(45vh,67.5vw,315px)]`;
/** Between takes it only shows that the camera is on: the list and the Record button need the room. */
const TAKES_WAITING = `${VIDEO_TAKES} h-[20vh]`;
const VIDEO_HIDDEN = 'pointer-events-none absolute bottom-0 right-0 h-[72px] w-[96px] opacity-0';

const takesVideo = ({ state }: TakeRecorder) =>
  (state.status === 'preparing' || state.status === 'recording' ? TAKES_RECORDING : TAKES_WAITING);

function usualVideo(large: boolean, small: boolean): string {
  if (large) return VIDEO_LARGE;
  return small ? VIDEO_SMALL : VIDEO_HIDDEN;
}

interface OpenPanelProps { panel: Panel; fa: FaceAvatarState; take: TakeRecorder; onClose: () => void }
/** The test that is open below the picture. Always mounted: the movement test's results outlive its panel. */
function OpenPanel({ panel, fa, take, onClose }: OpenPanelProps) {
  const results = useState<Results>({});
  switch (panel) {
    case 'movement': return <MovementTest fa={fa} kept={results} onClose={onClose} />;
    case 'pull': return <PullFaces fa={fa} onClose={onClose} />;
    case 'takes': return <TakePanel take={take} onClose={onClose} />;
    default: return null;
  }
}

function NoFace({ fa }: { fa: FaceAvatarState }) {
  if (fa.phase !== 'running' || !fa.noFace) return null;
  return <p className="absolute inset-x-0 bottom-3 px-3 text-center text-sm" role="status">Can&apos;t see your face. Move into the light.</p>;
}

/** `guest`: for people who only try it. The testing buttons stay away. */
export function FaceAvatarPrototype({ guest = false }: { guest?: boolean }) {
  const fa = useFaceAvatar();
  const [can3D] = useState(has3D);
  const [avatar, setAvatar] = useState<AvatarId>(can3D ? FIRST_CHARACTER : FIRST_DRAWING);
  const [preview, setPreview] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [panel, setPanel] = useState<Panel>('none');
  const running = fa.phase === 'running';
  const takes = running && panel === 'takes';
  const large = inspect && running && !takes;
  const take = useTakeRecorder({ ctxRef: fa.ctxRef, videoRef: fa.videoRef });
  const close = () => setPanel('none');
  const stopTake = take.stop;
  useEffect(() => { if (!running) stopTake('The camera went off. Nothing was saved.'); }, [running, stopTake]);
  const open = (next: Panel) => {
    // A countdown left running behind a panel would record a test movement as the resting face.
    fa.calibration.cancel();
    setPanel(next);
  };
  // The camera went off while a panel was open: come back to the controls, not to a half-run test.
  if (!running && panel !== 'none') setPanel('none');

  return (
    <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-4">
      <h1 className="text-base font-semibold">Face avatar (prototype)</h1>
      {!takes && <p className="text-center text-sm text-muted-foreground">Your face stays on this device. Only the avatar is shown.</p>}
      {takes && <TakePrompts take={take} />}

      <div className="relative w-[min(90vw,420px)]">
        {!takes && (
          <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-blue-600 bg-white">
            <AvatarView store={fa.store} avatar={avatar} live={running} light={fa.light} />
            <NoFace fa={fa} />
          </div>
        )}
        {large && <div className="mt-3 aspect-[4/3] w-full rounded-xl border border-blue-600 bg-white" aria-hidden />}
        <video ref={fa.videoRef} playsInline muted autoPlay className={takes ? takesVideo(take) : usualVideo(large, preview && running)} />
        {large && <PointsOverlay ctxRef={fa.ctxRef} videoRef={fa.videoRef} className="absolute bottom-0 left-0 aspect-[4/3] w-full" />}
      </div>

      <PhaseMessage fa={fa} />
      {large && panel === 'none' && <ScoreBars ctxRef={fa.ctxRef} />}
      <OpenPanel panel={running ? panel : 'none'} fa={fa} take={take} onClose={close} />
      {running && panel === 'none' && (
        <FaceAvatarControls
          fa={fa} avatar={avatar} can3D={can3D} onAvatar={setAvatar} preview={preview} onPreview={setPreview}
          inspect={inspect} onInspect={setInspect} onPanel={open} guest={guest}
        />
      )}
    </main>
  );
}
