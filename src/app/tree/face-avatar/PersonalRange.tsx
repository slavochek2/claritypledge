/**
 * @file PersonalRange.tsx
 * @description The "my biggest movements" panel: six prompts that record how far this person's face goes, so the
 * avatar can use their full range. Needs the resting face first.
 */
import { Button } from '@/components/ui/button';
import type { FaceAvatarState } from './use-face-avatar';
import { usePersonalRange } from './use-personal-range';

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

export function PersonalRange({ fa, onClose }: { fa: FaceAvatarState; onClose: () => void }) {
  const range = usePersonalRange(fa.ctxRef);
  const { view, prompts, summary } = range;
  const calibrated = fa.calibration.hasBaseline;

  if (view.status === 'running') {
    const prompt = prompts[view.index];
    return (
      <div className="flex flex-col items-center gap-2 text-center" role="status">
        <p className="text-xs text-muted-foreground">{view.index + 1} of {prompts.length}</p>
        <p className="text-lg font-semibold">{view.phase === 'read' ? prompt?.instruction : `Hold: ${prompt?.instruction}`}</p>
        <p className="font-mono text-2xl">{seconds(view.remainingMs)}</p>
        <Button variant="outline" className="h-10 w-full" onClick={range.stop}>Stop</Button>
      </div>
    );
  }

  const done = view.status === 'done';
  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className="text-base font-semibold">My biggest movements</h2>
      {done && (
        <p className="text-sm" role="status">
          {summary.recorded} of {summary.total} recorded.
          {summary.barelySeen.length > 0 && ` Barely seen: ${summary.barelySeen.join(', ')}.`}
        </p>
      )}
      {!done && <p className="text-sm">Six movements, about 30 seconds. Make each one as big as you can. The phone buzzes when to start and when to stop.</p>}
      {calibrated
        ? <Button className="h-12 w-full" onClick={range.start}>{done ? 'Run again' : 'Start'}</Button>
        : <p className="text-sm">Calibrate your resting face first. This needs it.</p>}
      {summary.recorded > 0 && <Button variant="outline" className="h-10" onClick={range.reset}>Clear my range</Button>}
      <Button variant="outline" className="h-10" onClick={onClose}>Close</Button>
    </div>
  );
}
