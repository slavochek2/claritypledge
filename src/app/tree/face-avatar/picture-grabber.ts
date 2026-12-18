/**
 * @file picture-grabber.ts
 * @description Reads back from the live camera only the part of the picture the patches need, at the size the face
 * reader works at. One small canvas is reused; nothing is stored beyond it, and close() lets go of it. The picture
 * is never shown, saved or sent: it goes to patchNumbers and is dropped.
 */
import { patchBox, type Picture } from './patches';
import type { FacePoint } from './point-signals';

/** The whole picture's long side, as the reader's own picture. Never enlarged. */
const LONG_SIDE = 640;
const HAVE_CURRENT_DATA = 2;

export interface PictureGrabber {
  /** The patch part of the un-mirrored video, or null when the video is not ready, the points are unusable, or reading fails. */
  grab(video: HTMLVideoElement, points: FacePoint[]): Picture | null;
  close(): void;
}

export function createPictureGrabber(): PictureGrabber {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;

  function grab(video: HTMLVideoElement, points: FacePoint[]): Picture | null {
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (video.readyState < HAVE_CURRENT_DATA || !(vw > 0) || !(vh > 0)) return null;
      const scale = Math.min(1, LONG_SIDE / Math.max(vw, vh));
      const fullWidth = Math.max(2, Math.round(vw * scale));
      const fullHeight = Math.max(2, Math.round(vh * scale));
      const box = patchBox(points, fullWidth, fullHeight);
      if (!box || box.width < 2 || box.height < 2) return null;
      if (!canvas) {
        canvas = document.createElement('canvas');
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      }
      if (!ctx) return null;
      if (canvas.width !== box.width) canvas.width = box.width;
      if (canvas.height !== box.height) canvas.height = box.height;
      // Source rectangle in video pixels, kept inside the video.
      const sx = box.left / scale;
      const sy = box.top / scale;
      const sw = Math.min(box.width / scale, vw - sx);
      const sh = Math.min(box.height / scale, vh - sy);
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, box.width, box.height);
      const image = ctx.getImageData(0, 0, box.width, box.height);
      return { data: image.data, width: box.width, height: box.height, left: box.left, top: box.top, fullWidth, fullHeight };
    } catch {
      return null;
    }
  }

  function close(): void {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    canvas = null;
    ctx = null;
  }

  return { grab, close };
}
