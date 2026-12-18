/**
 * @file patches.ts
 * @description Small patches of the camera picture, lined up with the face points, as numbers: how much each patch
 * has horizontal and vertical edges, which way the brightness changes, and its brightness and colour. Nose wrinkles,
 * cheek raises and the tongue show here when the face points barely move. Only these numbers leave the picture.
 * Ported from the tested research script (feats.py); same numbers. No DOM, no allocation per sampled pixel.
 */
import type { FacePoint } from './point-signals';

/** RGBA pixels. left/top/fullWidth/fullHeight say where a crop sits in the whole camera picture; missing: it is the whole picture. */
export interface Picture {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  left?: number;
  top?: number;
  fullWidth?: number;
  fullHeight?: number;
}

/** Each patch is a 20 x 20 grid of samples laid on the face's own axes (across the eyes, down the face). */
const GRID = 20;
/** Rows of the edge grid counted as the first half of a patch. */
const HALF = (GRID - 1) >> 1;
/** The grid spans -0.475..0.475 of the patch size on each axis. */
const REACH = 0.5 - 0.5 / GRID;
const MIN_POINTS = 468;

/**
 * The patches. Unit: the eye-to-eye width `s`. Centre = mean of the listed face points, moved by `ax` along the
 * eye line (toward the person's left) and `dn` down the face. Patch is `w` wide and `h` tall; 'gap' is the mouth
 * opening itself. L / R are the person's own sides; L lies on the right of the picture.
 */
interface Region { name: string; at: number[]; ax?: number; dn?: number; w: number; h: number | 'gap' }
const REGIONS: Region[] = [
  { name: 'glab', at: [9, 8], w: 0.34, h: 0.30 },
  { name: 'root', at: [168, 6], w: 0.30, h: 0.26 },
  { name: 'bridge', at: [197, 195], w: 0.26, h: 0.26 },
  { name: 'sideL', at: [6, 358], w: 0.22, h: 0.36 },
  { name: 'sideR', at: [6, 129], w: 0.22, h: 0.36 },
  { name: 'lidL', at: [374], dn: 0.10, w: 0.40, h: 0.20 },
  { name: 'lidR', at: [145], dn: 0.10, w: 0.40, h: 0.20 },
  { name: 'cheekL', at: [374, 291], ax: 0.06, w: 0.36, h: 0.40 },
  { name: 'cheekR', at: [145, 61], ax: -0.06, w: 0.36, h: 0.40 },
  { name: 'foldL', at: [358, 291], w: 0.26, h: 0.40 },
  { name: 'foldR', at: [129, 61], w: 0.26, h: 0.40 },
  { name: 'crowL', at: [263], ax: 0.12, w: 0.22, h: 0.30 },
  { name: 'crowR', at: [33], ax: -0.12, w: 0.22, h: 0.30 },
  { name: 'mouth', at: [13, 14], w: 0.30, h: 'gap' },
  { name: 'below', at: [17], dn: 0.02, w: 0.30, h: 0.24 },
  { name: 'lips', at: [13, 14], w: 0.62, h: 0.50 },
];
/** Cheek and nose-side points whose colour stands for the person's skin. */
const SKIN_POINTS = [50, 280, 151];
const MIN_MOUTH_GAP = 0.02;

const PER_REGION = ['h0', 'h1', 'v0', 'v1', 'dy0', 'dy1', 'lum', 'r', 'g'];
export const PATCH_NAMES: string[] = [...REGIONS.flatMap((r) => PER_REGION.map((n) => `${r.name}.${n}`)), 'size'];

// Scratch space, reused by every call.
const PTS = new Float64Array(MIN_POINTS * 2);
const LAYOUT = new Float64Array(REGIONS.length * 6); // per region: centre x, y, step across x, y, step down x, y
const RGB = new Float64Array(GRID * GRID * 3);
const LUM = new Float64Array(GRID * GRID);
const SKIN = new Float64Array(3);
const ACC = new Float64Array(6);
const SPOT = new Float64Array(3);

/** Eye-to-eye width in pixels, and every patch's centre and steps in LAYOUT; 0 when the points can't give one. */
function layoutRegions(points: FacePoint[], width: number, height: number): number {
  if (points.length < MIN_POINTS || !(width > 0) || !(height > 0)) return 0;
  for (let i = 0; i < MIN_POINTS; i++) {
    const p = points[i] as FacePoint;
    // One broken number would stay in everything learned from it.
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return 0;
    PTS[i * 2] = p.x * width;
    PTS[i * 2 + 1] = p.y * height;
  }
  const ex = (PTS[263 * 2] as number) - (PTS[33 * 2] as number);
  const ey = (PTS[263 * 2 + 1] as number) - (PTS[33 * 2 + 1] as number);
  const s = Math.hypot(ex, ey);
  if (!(s > 0)) return 0;
  const axx = ex / s;
  const axy = ey / s;
  let dnx = -axy;
  let dny = axx;
  const chinX = (PTS[152 * 2] as number) - (PTS[10 * 2] as number);
  const chinY = (PTS[152 * 2 + 1] as number) - (PTS[10 * 2 + 1] as number);
  if (dnx * chinX + dny * chinY < 0) { dnx = -dnx; dny = -dny; }
  REGIONS.forEach((r, k) => {
    let cx = 0;
    let cy = 0;
    for (const i of r.at) { cx += PTS[i * 2] as number; cy += PTS[i * 2 + 1] as number; }
    cx = cx / r.at.length + (r.ax ?? 0) * s * axx + (r.dn ?? 0) * s * dnx;
    cy = cy / r.at.length + (r.ax ?? 0) * s * axy + (r.dn ?? 0) * s * dny;
    const h = r.h === 'gap'
      ? Math.max(Math.hypot((PTS[14 * 2] as number) - (PTS[13 * 2] as number), (PTS[14 * 2 + 1] as number) - (PTS[13 * 2 + 1] as number)) / s, MIN_MOUTH_GAP)
      : r.h;
    LAYOUT.set([cx, cy, r.w * s * axx, r.w * s * axy, h * s * dnx, h * s * dny], k * 6);
  });
  return s;
}

/** Bilinear colour at a whole-picture position; positions outside the crop clamp to its edge. Writes SPOT. */
function sampleAt(p: Picture, x: number, y: number): void {
  const left = p.left ?? 0;
  const top = p.top ?? 0;
  const cx = Math.min(Math.max(x - left, 0), p.width - 1.001);
  const cy = Math.min(Math.max(y - top, 0), p.height - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const a = (y0 * p.width + x0) * 4;
  const b = a + p.width * 4;
  const wa = (1 - fx) * (1 - fy);
  const wb = fx * (1 - fy);
  const wc = (1 - fx) * fy;
  const wd = fx * fy;
  const d = p.data;
  for (let c = 0; c < 3; c++) {
    SPOT[c] = (d[a + c] as number) * wa + (d[a + 4 + c] as number) * wb + (d[b + c] as number) * wc + (d[b + 4 + c] as number) * wd;
  }
}

/** Fills RGB with one patch's grid of samples. */
function samplePatch(p: Picture, k: number): void {
  const [cx, cy, ux, uy, vx, vy] = [0, 1, 2, 3, 4, 5].map((j) => LAYOUT[k * 6 + j] as number);
  for (let j = 0; j < GRID; j++) {
    const gy = (j + 0.5) / GRID - 0.5;
    for (let i = 0; i < GRID; i++) {
      const gx = (i + 0.5) / GRID - 0.5;
      sampleAt(p, (cx as number) + gx * (ux as number) + gy * (vx as number), (cy as number) + gx * (uy as number) + gy * (vy as number));
      RGB.set(SPOT, (j * GRID + i) * 3);
    }
  }
}

/** Edge numbers of the brightness in LUM (already divided by its mean): h, v and dy, each for the first and second half. */
function edgeNumbers(): void {
  ACC.fill(0);
  for (let j = 0; j < GRID - 1; j++) {
    const half = j < HALF ? 0 : 1;
    for (let i = 0; i < GRID - 1; i++) {
      const here = LUM[j * GRID + i] as number;
      const gx = (LUM[j * GRID + i + 1] as number) - here;
      const gy = (LUM[(j + 1) * GRID + i] as number) - here;
      ACC[half] = (ACC[half] as number) + Math.abs(gy);
      ACC[2 + half] = (ACC[2 + half] as number) + Math.abs(gx);
      ACC[4 + half] = (ACC[4 + half] as number) + gy;
    }
  }
}

/**
 * The patch numbers of one camera picture, in PATCH_NAMES order, or null when the points can't be used (too few,
 * or the eyes at the same place). `points` are shares of the whole picture.
 */
export function patchNumbers(p: Picture, points: FacePoint[]): number[] | null {
  const width = p.fullWidth ?? p.width;
  const height = p.fullHeight ?? p.height;
  const s = layoutRegions(points, width, height);
  if (!s) return null;
  SKIN.fill(1);
  for (const i of SKIN_POINTS) {
    sampleAt(p, (PTS[i * 2] as number), (PTS[i * 2 + 1] as number));
    for (let c = 0; c < 3; c++) SKIN[c] = (SKIN[c] as number) + (SPOT[c] as number) / SKIN_POINTS.length;
  }
  const out: number[] = [];
  const cells = GRID * GRID;
  const rows = [HALF, GRID - 1 - HALF];
  REGIONS.forEach((_, k) => {
    samplePatch(p, k);
    let mean = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let n = 0; n < cells; n++) {
      const rr = RGB[n * 3] as number;
      const gg = RGB[n * 3 + 1] as number;
      const bb = RGB[n * 3 + 2] as number;
      LUM[n] = 0.299 * rr + 0.587 * gg + 0.114 * bb;
      mean += LUM[n] as number;
      r += rr; g += gg; b += bb;
    }
    mean = mean / cells + 1;
    for (let n = 0; n < cells; n++) LUM[n] = (LUM[n] as number) / mean;
    edgeNumbers();
    for (let a = 0; a < 3; a++) {
      for (let half = 0; half < 2; half++) out.push(((ACC[a * 2 + half] as number) / (rows[half] as number) / (GRID - 1)) * GRID);
    }
    r /= cells; g /= cells; b /= cells;
    out.push(((r / (SKIN[0] as number) + g / (SKIN[1] as number) + b / (SKIN[2] as number)) / 3));
    out.push(r / (r + g + b + 1), g / (r + g + b + 1));
  });
  out.push(s);
  return out;
}

/**
 * The whole-pixel rectangle that holds every sample of every patch and the skin points, clipped to the picture,
 * so a caller can read back only that part. `width`/`height` are the whole picture's size.
 */
export function patchBox(points: FacePoint[], width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  if (!layoutRegions(points, width, height)) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const see = (x: number, y: number) => {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  };
  for (let k = 0; k < REGIONS.length; k++) {
    const [cx, cy, ux, uy, vx, vy] = [0, 1, 2, 3, 4, 5].map((j) => LAYOUT[k * 6 + j] as number) as [number, number, number, number, number, number];
    for (const gx of [-REACH, REACH]) for (const gy of [-REACH, REACH]) see(cx + gx * ux + gy * vx, cy + gx * uy + gy * vy);
  }
  for (const i of SKIN_POINTS) see(PTS[i * 2] as number, PTS[i * 2 + 1] as number);
  // Samples clamp to the picture first; one pixel more each side for the bilinear neighbour, and a margin for rounding.
  const clamp = (v: number, size: number) => Math.min(Math.max(v, 0), size - 1.001);
  const left = Math.max(0, Math.floor(clamp(x0, width)) - 1);
  const top = Math.max(0, Math.floor(clamp(y0, height)) - 1);
  const right = Math.min(width, Math.floor(clamp(x1, width)) + 3);
  const bottom = Math.min(height, Math.floor(clamp(y1, height)) + 3);
  return { left, top, width: right - left, height: bottom - top };
}
