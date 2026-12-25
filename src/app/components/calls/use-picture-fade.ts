/**
 * @file use-picture-fade.ts
 * @description P1918: a person's picture fades in over 300 ms when its first frame is there, also when it comes after the
 * stage is already on screen (a camera turned on in the call). Once per track: the same picture drawn again elsewhere (a
 * window made wider, a person moved to the strip) does not fade again. The video is never hidden while it waits, so a
 * browser that cannot animate, or never says the frame is there, still shows it. With reduced motion nothing fades.
 */
import { useEffect, type RefObject } from 'react';

const shown = new WeakSet<object>();
const HAVE_CURRENT_DATA = 2;

export function usePictureFade(ref: RefObject<HTMLVideoElement | null>, track: object | null): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !track || shown.has(track)) return;
    const fade = () => {
      if (shown.has(track)) return;
      shown.add(track);
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    };
    if (el.readyState >= HAVE_CURRENT_DATA) {
      fade();
      return;
    }
    el.addEventListener('loadeddata', fade, { once: true });
    return () => el.removeEventListener('loadeddata', fade);
  }, [ref, track]);
}
