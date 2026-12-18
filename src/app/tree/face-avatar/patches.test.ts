/**
 * @file patches.test.ts
 * @description Patch numbers on made-up pictures: a face drawn from a texture in the face's own axes, so the same
 * face can be turned, cropped or brightened and the numbers compared.
 */
import { describe, expect, it } from 'vitest';
import { PATCH_NAMES, patchBox, patchNumbers, type Picture } from './patches';
import type { FacePoint } from './point-signals';

const W = 400;
const H = 480;
const SCALE = 80; // eye-to-eye width in pixels

/** Face-frame positions (eye width = 1, origin between the eyes, u toward the person's left, v down) of the used points. */
const TEMPLATE: Record<number, [number, number]> = {
  33: [-0.5, 0], 263: [0.5, 0], 10: [0, -0.9], 152: [0, 1.5], 9: [0, -0.25], 8: [0, -0.05], 168: [0, 0.05], 6: [0, 0.3],
  197: [0, 0.45], 195: [0, 0.35], 358: [0.45, 0.55], 129: [-0.45, 0.55], 374: [0.5, 0.2], 145: [-0.5, 0.2],
  291: [0.4, 0.95], 61: [-0.4, 0.95], 13: [0, 0.95], 14: [0, 1.0], 17: [0, 1.2], 50: [-0.55, 0.5], 280: [0.55, 0.5], 151: [0, -0.6],
};
type Tex = (u: number, v: number) => number;

function toPicture(x: number, y: number, a: number, u: number, v: number): [number, number] {
  return [x + SCALE * (u * Math.cos(a) - v * Math.sin(a)), y + SCALE * (u * Math.sin(a) + v * Math.cos(a))];
}

function facePoints(a: number, cx = 200, cy = 190): FacePoint[] {
  return Array.from({ length: 478 }, (_, i) => {
    const t = TEMPLATE[i] ?? [0, 0];
    const [x, y] = toPicture(cx, cy, a, t[0], t[1]);
    return { x: x / W, y: y / H, z: 0 };
  });
}

/** A picture whose grey value is `tex` of the face-frame position of each pixel. */
function render(tex: Tex, a = 0, cx = 200, cy = 190): Picture {
  const data = new Uint8ClampedArray(W * H * 4);
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - cx) / SCALE;
      const dy = (y - cy) / SCALE;
      const g = tex(dx * c + dy * s, -dx * s + dy * c);
      data.set([g, g, g, 255], (y * W + x) * 4);
    }
  }
  return { data, width: W, height: H };
}

const val = (n: number[], name: string) => n[PATCH_NAMES.indexOf(name)] as number;
const pair = (n: number[], name: string) => val(n, `${name}0`) + val(n, `${name}1`);
const smooth: Tex = (u, v) => 120 + 40 * Math.sin(3 * u + 1) * Math.cos(2.5 * v) + 20 * Math.sin(5 * v);
const cheekLine: Tex = (u, v) => (u > 0.5 && u < 0.95 && Math.abs(v - 0.65) < 0.02 ? 30 : 128);

describe('patchNumbers', () => {
  it('names every number', () => {
    expect(PATCH_NAMES).toHaveLength(145);
    expect(PATCH_NAMES.at(-1)).toBe('size');
    expect(new Set(PATCH_NAMES).size).toBe(145);
  });

  it('a horizontal line in one patch raises that patch\'s h and not its v', () => {
    const n = patchNumbers(render(cheekLine), facePoints(0));
    expect(n).not.toBeNull();
    const nums = n as number[];
    expect(pair(nums, 'cheekL.h')).toBeGreaterThan(pair(nums, 'cheekL.v') * 3);
    expect(pair(nums, 'cheekL.h')).toBeGreaterThan(0.5);
  });

  it('keeps left and right apart: a line at the person\'s left cheek moves only L patches', () => {
    const nums = patchNumbers(render(cheekLine), facePoints(0)) as number[];
    expect(pair(nums, 'cheekR.h')).toBeLessThan(0.01);
    expect(pair(nums, 'foldR.h')).toBeLessThan(0.01);
    expect(pair(nums, 'cheekL.h')).toBeGreaterThan(0.5);
    expect(val(nums, 'size')).toBeCloseTo(SCALE, 5);
  });

  it('barely changes edge numbers when the brightness doubles', () => {
    // Half and double of the same picture; neither reaches 255, so nothing is clipped.
    const a = patchNumbers(render((u, v) => smooth(u, v) * 0.5), facePoints(0)) as number[];
    const b = patchNumbers(render((u, v) => smooth(u, v)), facePoints(0)) as number[];
    PATCH_NAMES.forEach((name, i) => {
      if (/\.(h|v)[01]$/.test(name)) expect(Math.abs((b[i] as number) - (a[i] as number))).toBeLessThan(0.03 * (a[i] as number) + 0.01);
    });
  });

  it('gives the same numbers from a crop that sits at left/top', () => {
    const full = render(smooth, 0.2);
    const pts = facePoints(0.2);
    const box = patchBox(pts, W, H);
    expect(box).not.toBeNull();
    const b = box as NonNullable<typeof box>;
    const data = new Uint8ClampedArray(b.width * b.height * 4);
    for (let y = 0; y < b.height; y++) {
      const from = ((y + b.top) * W + b.left) * 4;
      data.set(full.data.subarray(from, from + b.width * 4), y * b.width * 4);
    }
    const crop = patchNumbers({ data, width: b.width, height: b.height, left: b.left, top: b.top, fullWidth: W, fullHeight: H }, pts) as number[];
    const whole = patchNumbers(full, pts) as number[];
    whole.forEach((v, i) => expect(crop[i]).toBeCloseTo(v, 9));
    expect(b.width * b.height).toBeLessThan(W * H);
  });

  it('gives nearly the same numbers for a turned face', () => {
    const a = patchNumbers(render(smooth, 0), facePoints(0)) as number[];
    const b = patchNumbers(render(smooth, 0.4), facePoints(0.4)) as number[];
    PATCH_NAMES.forEach((name, i) => {
      if (/\.(h|v|dy)[01]$/.test(name)) expect(Math.abs((b[i] as number) - (a[i] as number))).toBeLessThan(0.05 * Math.abs(a[i] as number) + 0.02);
    });
  });

  it('is null when one point is not a number, whichever point it is', () => {
    const pic = render(smooth);
    for (const i of [33, 13, 280, 151]) {
      const bad = facePoints(0).map((q, k) => (k === i ? { ...q, x: NaN } : q));
      expect(patchNumbers(pic, bad)).toBeNull();
      expect(patchBox(bad, W, H)).toBeNull();
    }
  });

  it('is null with too few points or eyes on the same spot', () => {
    const pic = render(smooth);
    expect(patchNumbers(pic, facePoints(0).slice(0, 100))).toBeNull();
    const same = facePoints(0).map((p) => ({ ...p }));
    (same[263] as FacePoint).x = (same[33] as FacePoint).x;
    (same[263] as FacePoint).y = (same[33] as FacePoint).y;
    expect(patchNumbers(pic, same)).toBeNull();
    expect(patchBox(same, W, H)).toBeNull();
  });
});

describe('patchBox', () => {
  it('holds the face parts, stays inside the picture, and clips a face near the edge', () => {
    const b = patchBox(facePoints(0.3), W, H) as NonNullable<ReturnType<typeof patchBox>>;
    for (const i of [33, 263, 17, 50, 280, 151]) {
      const p = facePoints(0.3)[i] as FacePoint;
      expect(p.x * W).toBeGreaterThanOrEqual(b.left);
      expect(p.x * W).toBeLessThanOrEqual(b.left + b.width);
      expect(p.y * H).toBeGreaterThanOrEqual(b.top);
      expect(p.y * H).toBeLessThanOrEqual(b.top + b.height);
    }
    const edge = patchBox(facePoints(0, 40, 40), W, H) as NonNullable<ReturnType<typeof patchBox>>;
    expect(edge.left).toBe(0);
    expect(edge.top).toBe(0);
    expect(edge.left + edge.width).toBeLessThanOrEqual(W);
  });
});
