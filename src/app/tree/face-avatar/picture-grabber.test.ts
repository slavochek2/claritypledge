/**
 * @file picture-grabber.test.ts
 * @description The grabber with a made-up canvas: what it draws, at which size, and that it never throws.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPictureGrabber } from './picture-grabber';
import type { FacePoint } from './point-signals';

const TEMPLATE: Record<number, [number, number]> = {
  33: [-0.5, 0], 263: [0.5, 0], 10: [0, -0.9], 152: [0, 1.5], 9: [0, -0.25], 8: [0, -0.05], 168: [0, 0.05], 6: [0, 0.3],
  197: [0, 0.45], 195: [0, 0.35], 358: [0.45, 0.55], 129: [-0.45, 0.55], 374: [0.5, 0.2], 145: [-0.5, 0.2],
  291: [0.4, 0.95], 61: [-0.4, 0.95], 13: [0, 0.95], 14: [0, 1.0], 17: [0, 1.2], 50: [-0.55, 0.5], 280: [0.55, 0.5], 151: [0, -0.6],
};
const points = (): FacePoint[] => Array.from({ length: 478 }, (_, i) => {
  const t = TEMPLATE[i] ?? [0, 0];
  return { x: 0.5 + t[0] * 0.1, y: 0.4 + t[1] * 0.1 * (4 / 3), z: 0 };
});

function fakeCanvas(fail = false) {
  const ctx = {
    drawImage: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      if (fail) throw new Error('tainted');
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    }),
  };
  const canvas = { width: 300, height: 150, getContext: vi.fn(() => ctx) };
  vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
  return { ctx, canvas };
}
const video = (over: Partial<HTMLVideoElement> = {}) => ({ readyState: 4, videoWidth: 1920, videoHeight: 1080, ...over }) as HTMLVideoElement;

afterEach(() => vi.restoreAllMocks());

describe('createPictureGrabber', () => {
  it('draws only the patch part, scaled to a 640 long side, and reads it back once', () => {
    const { ctx, canvas } = fakeCanvas();
    const g = createPictureGrabber();
    const pic = g.grab(video(), points());
    expect(pic).not.toBeNull();
    expect(pic?.fullWidth).toBe(640);
    expect(pic?.fullHeight).toBe(360);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.getImageData).toHaveBeenCalledTimes(1);
    expect(canvas.getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
    const [, sx, , sw] = ctx.drawImage.mock.calls[0] as number[];
    expect(sx).toBeCloseTo((pic?.left ?? 0) * 3, 5);
    expect(sw).toBeLessThan(1920);
    expect(pic?.width).toBeLessThan(640);
  });

  it('never enlarges a small picture and reuses one canvas', () => {
    fakeCanvas();
    const create = vi.spyOn(document, 'createElement');
    const g = createPictureGrabber();
    expect(g.grab(video({ videoWidth: 320, videoHeight: 240 }), points())?.fullWidth).toBe(320);
    g.grab(video({ videoWidth: 320, videoHeight: 240 }), points());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('gives null, not an error, for an unready video, bad points or a failed read', () => {
    const { canvas } = fakeCanvas();
    const g = createPictureGrabber();
    expect(g.grab(video({ readyState: 0 }), points())).toBeNull();
    expect(g.grab(video({ videoWidth: 0 }), points())).toBeNull();
    expect(g.grab(video(), [])).toBeNull();
    expect(canvas.getContext).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    fakeCanvas(true);
    expect(createPictureGrabber().grab(video(), points())).toBeNull();
  });

  it('close() sets the canvas to size 0', () => {
    const { canvas } = fakeCanvas();
    const g = createPictureGrabber();
    g.grab(video(), points());
    expect(canvas.width).toBeGreaterThan(0);
    g.close();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
