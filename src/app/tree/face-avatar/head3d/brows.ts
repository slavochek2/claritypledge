/**
 * @file brows.ts
 * @description Two brow ribbons that follow the skin, so a raised or lowered brow is readable under fur and scales.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Character } from './character-kit';
import { ridePoint, riderAt, type Rider } from './props';
import type { Three } from './three-loader';

interface Brow { riders: Rider[]; mesh: Three; points: Float32Array }

const BROW_X = [0.17, 0.27, 0.37, 0.47, 0.57];
const BROW_Y = [0.56, 0.6, 0.6, 0.56, 0.48];
const BROW_ROUND = 8;

export class Brows {
  readonly group: Three;
  private readonly brows: Brow[] = [];
  private readonly owned: Three[] = [];

  constructor(THREE: Three, rest: Float32Array, private readonly look: NonNullable<Character['brows']>) {
    this.group = new THREE.Group();
    const material = this.own(new THREE.MeshStandardMaterial({ color: look.colour, roughness: 0.9, side: THREE.DoubleSide }));
    const rings = BROW_X.length;
    const index: number[] = [];
    for (let r = 0; r < rings - 1; r++) for (let k = 0; k < BROW_ROUND; k++) {
      const a = r * BROW_ROUND + k, b = r * BROW_ROUND + ((k + 1) % BROW_ROUND);
      index.push(a, b, a + BROW_ROUND, b, b + BROW_ROUND, a + BROW_ROUND);
    }
    for (const side of [-1, 1]) {
      const g = this.own(new THREE.BufferGeometry());
      const points = new Float32Array(rings * BROW_ROUND * 3);
      g.setAttribute('position', new THREE.BufferAttribute(points, 3));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.brows.push({ riders: BROW_X.map((x, j) => riderAt(rest, [x * side, BROW_Y[j]! - (look.drop ?? 0), 0.5], 0.08)), mesh, points });
    }
  }

  /** Lay both brows on the skin as it is now. */
  place(skin: Float32Array): void {
    const { thick, lift } = this.look;
    for (const b of this.brows) {
      const line = b.riders.map((r) => ridePoint(r, skin));
      line.forEach((p, j) => {
        const before = line[Math.max(0, j - 1)]!, after = line[Math.min(line.length - 1, j + 1)]!;
        const dx = after[0] - before[0], dy = after[1] - before[1], l = Math.hypot(dx, dy) || 1;
        const size = thick * [0.95, 1.15, 1.05, 0.8, 0.3][j]!;
        for (let k = 0; k < BROW_ROUND; k++) {
          const t = (k / BROW_ROUND) * Math.PI * 2, u = Math.cos(t) * size, v = Math.sin(t) * size * 0.8;
          b.points.set([p[0] - (dy / l) * u, p[1] + (dx / l) * u, p[2] + lift + v], (j * BROW_ROUND + k) * 3);
        }
      });
      b.mesh.geometry.attributes.position.needsUpdate = true;
      b.mesh.geometry.computeVertexNormals();
    }
  }

  private own<T>(thing: T): T { this.owned.push(thing); return thing; }

  dispose(): void { for (const thing of this.owned) thing.dispose(); }
}
