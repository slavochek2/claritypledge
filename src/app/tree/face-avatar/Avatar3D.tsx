/**
 * @file Avatar3D.tsx
 * @description The 3D character. One canvas is kept while any 3D character is chosen; characters are swapped inside it.
 * Frames are drawn straight from the store, so React does not re-render while the face moves.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { NEUTRAL_FRAME, type AvatarFrame } from './expression';
import type { FrameStore } from './expression-store';
import type { CharacterId } from './head3d/characters';
import { presenceOf } from './head3d/place';
import { Stage } from './head3d/stage';

interface Props { store: FrameStore; character: CharacterId; live: boolean; light: boolean }
type Status = { kind: 'loading' | 'ready' } | { kind: 'failed'; text: string; detail: string };

const NOT_LOADED = "The 3D character didn't load. Check the connection and try again, or pick a drawing.";
const LOST = 'The 3D picture stopped. Try again, or pick a drawing.';
const said = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function Avatar3D({ store, character, live, light }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  /** The stage failed or was lost: the next character needs a new one, not this one. */
  const deadRef = useRef(false);
  const liveRef = useRef(live);
  liveRef.current = live;
  /** Draw one frame and fade the box with it; the caller already smooths presence, so it is set as it comes. */
  const paint = (s: Stage, frame: AvatarFrame) => {
    if (boxRef.current) boxRef.current.style.opacity = String(presenceOf(frame));
    s.draw(frame);
  };
  const paintRef = useRef(paint);
  paintRef.current = paint;

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let opened: Stage | null = null;
    let closed = false;
    const canvas = document.createElement('canvas');
    canvas.className = 'h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    box.append(canvas);
    deadRef.current = false;
    const onLost = () => {
      if (closed) return;
      deadRef.current = true;
      setStatus({ kind: 'failed', text: LOST, detail: '' });
    };
    canvas.addEventListener('webglcontextlost', onLost);
    setStatus({ kind: 'loading' });
    Stage.open(canvas, () => closed).then((s) => {
      if (!s) return;
      opened = s;
      setStage(s);
    }).catch((err: unknown) => {
      if (closed) return;
      deadRef.current = true;
      setStatus({ kind: 'failed', text: NOT_LOADED, detail: said(err) });
    });
    return () => {
      closed = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      opened?.close();
      canvas.remove();
      setStage(null);
    };
  }, [attempt]);

  useEffect(() => {
    if (deadRef.current) { setAttempt((n) => n + 1); return; }
    if (!stage) return;
    let wanted = true;
    setStatus({ kind: 'loading' });
    stage.show(character).then(() => {
      if (!wanted || deadRef.current) return;
      paintRef.current(stage, liveRef.current ? store.get() : NEUTRAL_FRAME);
      setStatus({ kind: 'ready' });
    }).catch((err: unknown) => { if (wanted && !deadRef.current) setStatus({ kind: 'failed', text: NOT_LOADED, detail: said(err) }); });
    return () => { wanted = false; };
  }, [stage, character, store]);

  useEffect(() => {
    const box = boxRef.current;
    if (!stage || !box) return;
    stage.setLight(light);
    const draw = () => paintRef.current(stage, liveRef.current ? store.get() : NEUTRAL_FRAME);
    const fit = () => { stage.resize(box.clientWidth, window.devicePixelRatio || 1); draw(); };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [stage, light, store]);

  useEffect(() => {
    if (!stage) return;
    let broken = false;
    const draw = () => {
      if (broken) return;
      // The listener runs inside the camera loop: a drawing fault must not stop the face reading.
      try { paintRef.current(stage, live ? store.get() : NEUTRAL_FRAME); } catch (err) {
        broken = true;
        deadRef.current = true;
        setStatus({ kind: 'failed', text: LOST, detail: said(err) });
      }
    };
    draw();
    return store.subscribe(draw);
  }, [stage, live, store]);

  return (
    <div className="relative h-full w-full bg-gradient-to-b from-blue-50 to-blue-100" aria-busy={status.kind === 'loading' || undefined}>
      <div ref={boxRef} className={`h-full w-full ${status.kind === 'failed' ? 'invisible' : ''}`} role="img" aria-label="3D avatar" />
      {status.kind === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center" data-testid="avatar-skeleton">
          <Skeleton className="h-3/5 w-1/2 rounded-full" />
        </div>
      )}
      {status.kind === 'failed' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center" role="alert">
          <p className="text-sm">{status.text}</p>
          {status.detail && <p className="max-w-full break-words text-xs text-muted-foreground">{status.detail}</p>}
          <Button variant="outline" className="h-10" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      )}
    </div>
  );
}
