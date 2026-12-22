/**
 * @file picture-fit.ts
 * @description P1857 D60 (founder: "the other person is zoomed in on the screen"): on a desktop a person's picture loses at
 * most 10% of its height or width. A box that would cut more takes the video's own shape, centred in the room there is, and
 * everything drawn on the picture (name, words, role card, ring) sits in that box.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export const MOST_CUT = 0.1;
/** Before the first frame says otherwise, a camera is taken to be as wide as most are, so the box rarely changes shape. */
const USUAL_RATIO = 16 / 9;

/** The shape a phone's own camera most likely has: held upright 9:16, sideways 16:9. */
export const phoneCameraRatio = () => (window.innerWidth > window.innerHeight ? 16 / 9 : 9 / 16);

/** How much of the video `object-cover` cuts in a box of this shape (0 to 1), of its height or of its width. */
export function cutBy(boxRatio: number, videoRatio: number): number {
  return 1 - Math.min(boxRatio, videoRatio) / Math.max(boxRatio, videoRatio);
}

/** The picture's box in the room there is; null: it fills it. */
export function fittedBox(room: { width: number; height: number }, videoRatio: number | null): { width: number; height: number } | null {
  if (!videoRatio || room.width <= 0 || room.height <= 0) return null;
  const roomRatio = room.width / room.height;
  if (cutBy(roomRatio, videoRatio) <= MOST_CUT) return null;
  return roomRatio > videoRatio
    ? { width: room.height * videoRatio, height: room.height }
    : { width: room.width, height: room.width / videoRatio };
}

/** The shape of what a video element plays, following it when the camera turns or another layer comes in. `before`: the
 *  shape until the first frame; null where the room already has the likely shape, so the picture does not flash sideways. */
export function useVideoRatio(ref: RefObject<HTMLVideoElement | null>, track: unknown, before: number | null = USUAL_RATIO): number | null {
  const [seen, setSeen] = useState<{ track: unknown; ratio: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    const read = () => { if (el.videoWidth > 0 && el.videoHeight > 0) setSeen({ track, ratio: el.videoWidth / el.videoHeight }); };
    read();
    el.addEventListener('loadedmetadata', read);
    el.addEventListener('resize', read);
    return () => { el.removeEventListener('loadedmetadata', read); el.removeEventListener('resize', read); };
  }, [ref, track]);
  if (!track) return null;
  return seen?.track === track ? seen.ratio : before;
}

/** An element's inner size, kept up to date. Zero until it is laid out (and in a test without layout). */
export function useRoom<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = { width: el.clientWidth, height: el.clientHeight };
    setRoom((was) => (was.width === next.width && was.height === next.height ? was : next));
  }, []);
  useLayoutEffect(() => {
    measure();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  return [ref, room];
}
