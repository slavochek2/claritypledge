/**
 * @file PullFaces.tsx
 * @description The setup panel: nine quick prompts (the resting face, then eight faces) that teach the avatar this
 * person's range, one tip at a time. Can be stopped at any point; it keeps what ran to its end.
 */
import { Button } from '@/components/ui/button';
import type { PullStatus } from './use-pull-faces';
import { usePullFaces } from './use-pull-faces';
import type { FaceAvatarState } from './use-face-avatar';

export const PULL_FACES_LABEL = 'Pull faces for 20 seconds';
const INTRO = 'Nine quick faces. It helps the avatar copy your nose, cheeks, tongue and brows. You can stop at any time.';
const AFTER: Record<Exclude<PullStatus, 'idle' | 'running'>, string> = {
  done: 'Done. The avatar now knows your face.',
  stopped: 'Stopped. It keeps what it has.',
  unseen: "Couldn't see your face. Try again.",
};

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

interface Props { fa: Pick<FaceAvatarState, 'ctxRef' | 'setupKept' | 'setSetupKept'>; onClose: () => void }

export function PullFaces({ fa, onClose }: Props) {
  const pull = usePullFaces(fa);
  const { view, prompts, status } = pull;

  if (status === 'running' && view.status === 'running') {
    return (
      <div className="flex flex-col items-center gap-2 text-center" role="status">
        <p className="text-xs text-muted-foreground">{view.index + 1} of {prompts.length}</p>
        <p className="text-lg font-semibold">{prompts[view.index]?.instruction}</p>
        <p className="font-mono text-2xl">{seconds(view.remainingMs)}</p>
        <Button variant="outline" className="h-10 w-full" onClick={pull.stop}>Stop</Button>
      </div>
    );
  }

  const over = status === 'idle' || status === 'running' ? null : AFTER[status];
  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className="text-base font-semibold">{PULL_FACES_LABEL}</h2>
      {over ? <p className="text-sm" role="status">{over}</p> : <p className="text-sm">{INTRO}</p>}
      <Button className="h-12 w-full" onClick={pull.start}>{over || fa.setupKept ? 'Start again' : 'Start'}</Button>
      {fa.setupKept && <Button variant="outline" className="h-10" onClick={pull.forget}>Forget my setup</Button>}
      <Button variant="outline" className="h-10" onClick={onClose}>Close</Button>
    </div>
  );
}
