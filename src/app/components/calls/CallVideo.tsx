/**
 * @file CallVideo.tsx
 * @description P1711 D24: video on the call screen. `TrackVideo` shows a call track (the other person large, the self-view
 * small); `StreamVideo` shows the caller's own camera while ringing. Both fill their box; the self-view is mirrored.
 */
import { useEffect, useRef } from 'react';
import type { VideoTrack } from 'livekit-client';
import { cn } from '@/lib/utils';
import { useVideoRatio } from './picture-fit';
import { usePictureFade } from './use-picture-fade';
import { useDrawn } from './room/hidden-controls-context';

export function TrackVideo({ track, mirror = false, className, onRatio }: { track: VideoTrack; mirror?: boolean; className?: string; onRatio?: (ratio: number | null) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const ratio = useVideoRatio(ref, track, null);
  useEffect(() => onRatio?.(ratio), [ratio, onRatio]);
  useDrawn('picture', true);
  usePictureFade(ref, track);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  // Live call video: there is no caption source (muted: the sound plays through the call's audio elements).
  return <video ref={ref} data-testid="call-video" autoPlay playsInline muted className={cn('h-full w-full object-cover', mirror && '-scale-x-100', className)} />;
}

export function StreamVideo({ stream, className }: { stream: MediaStream; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  // The caller's own camera preview: no sound, so no captions.
  return <video ref={ref} data-testid="call-preview" autoPlay playsInline muted className={cn('h-full w-full -scale-x-100 object-cover', className)} />;
}
