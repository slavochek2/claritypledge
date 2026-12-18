/**
 * @file PointsOverlay.tsx
 * @description The face points drawn over the camera preview, for the person only. Reads the latest reading from the
 * loop's context each animation frame and draws nothing when no face is in view.
 */
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { LoopCtx } from './face-loop';
import { mapToPreview } from './preview-map';

const DOT = '#2563eb';

interface Props {
  ctxRef: MutableRefObject<LoopCtx>;
  videoRef: RefObject<HTMLVideoElement | null>;
  className?: string;
}

export function PointsOverlay({ ctxRef, videoRef, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      const g = canvas?.getContext('2d');
      if (!canvas || !g) return;
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      const reading = ctxRef.current.reading;
      const video = videoRef.current;
      if (!reading || !video || !video.videoWidth) return;
      const picture = { width: video.videoWidth, height: video.videoHeight };
      g.fillStyle = DOT;
      g.beginPath();
      for (const p of reading.points) {
        const at = mapToPreview(p, picture, { width, height });
        g.moveTo(at.x + 1.5, at.y);
        g.arc(at.x, at.y, 1.5, 0, Math.PI * 2);
      }
      g.fill();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [ctxRef, videoRef]);

  return <canvas ref={canvasRef} aria-hidden className={`pointer-events-none ${className ?? ''}`} />;
}
