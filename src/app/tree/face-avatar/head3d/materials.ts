/**
 * @file materials.ts
 * @description Eye pictures and the fur and scale surfaces, added to the 3D library's own lit material.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- plain array maths: every index is below the length of the array it reads, and a 0 in place of a missing number would hide a bug */
import type { Character } from './character-kit';
import type { Three } from './three-loader';

export function eyeTexture(THREE: Three, eye: NonNullable<Character['eye']>): Three {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const g = canvas.getContext('2d')!;
  const [cx, cy, r] = [512, 256, 92 * (eye.iris ?? 1)];
  g.fillStyle = eye.white; g.fillRect(0, 0, 1024, 512);
  const iris = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
  iris.addColorStop(0, eye.light); iris.addColorStop(0.7, eye.dark); iris.addColorStop(0.92, eye.dark); iris.addColorStop(1, '#0d0806');
  g.fillStyle = iris; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 2;
  for (let i = 0; i < 72; i++) {
    const t = (i / 72) * Math.PI * 2, reach = 0.72 + 0.16 * Math.sin(i * 2.7);
    g.beginPath(); g.moveTo(cx + Math.cos(t) * r * 0.45, cy + Math.sin(t) * r * 0.45); g.lineTo(cx + Math.cos(t) * r * reach, cy + Math.sin(t) * r * reach); g.stroke();
  }
  g.fillStyle = '#060404'; g.beginPath();
  g.ellipse(cx, cy, eye.slit ? r * eye.pupil * 0.36 : r * eye.pupil, eye.slit ? r * 0.8 : r * eye.pupil, 0, 0, Math.PI * 2); g.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

const NOISE = `
float hash3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
vec2 cells(vec3 p){ vec3 i = floor(p), f = fract(p); float a = 9., b = 9.;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) {
    vec3 o = vec3(x, y, z); vec3 r = o + vec3(hash3(i + o), hash3(i + o + 7.1), hash3(i + o + 3.7)) * .6 - f; float d = dot(r, r);
    if (d < a) { b = a; a = d; } else if (d < b) b = d; }
  return sqrt(vec2(a, b)); }
`;

/** Fur: the skin is drawn again in thin layers, each a little further out, keeping only the dots that are strands. */
export function furMaterial(THREE: Three, rough: number): Three {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough });
  m.onBeforeCompile = (s: Three) => {
    s.vertexShader = `attribute float aFur; attribute float aLayer; attribute vec3 aRest; varying vec3 vRest; varying float vFur; varying float vLayer;\n${s.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = aRest; vFur = aFur; vLayer = aLayer;
        transformed += (objectNormal + vec3(0., -.5, 0.) * aLayer) * aFur * aLayer;`);
    s.fragmentShader = `varying vec3 vRest; varying float vFur; varying float vLayer;\n${NOISE}\n${s.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 q = vRest * 64.; float strand = hash3(floor(q)); float off = length(fract(q) - .5);
        if (vFur < .018 || strand < vLayer * .92 || off > .64 * (1. - vLayer * .72)) discard;
        diffuseColor.rgb *= mix(.6, 1.2, vLayer) * (.86 + .28 * hash3(floor(q) + 9.));`);
  };
  return m;
}

/** Skin: the library's material, with raised scales when asked. */
export function skinMaterial(THREE: Three, c: Character): Three {
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: c.rough, clearcoat: c.coat, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
  if (!c.scales) return m;
  m.onBeforeCompile = (s: Three) => {
    s.vertexShader = `attribute vec3 aRest; attribute float aPlain; varying vec3 vRest; varying float vPlain;\n${s.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRest = aRest; vPlain = aPlain;');
    s.fragmentShader = `varying vec3 vRest; varying float vPlain;\n${NOISE}\n${s.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 cell = cells(vRest * vec3(10., 12., 10.)); float plate = mix(smoothstep(.0, .2, cell.y - cell.x), 1., vPlain);
        diffuseColor.rgb *= mix(.55, 1.1, plate);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float rise = plate * .018; vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px); float det = dot(px, r1);
          vec3 slope = sign(det) * (dFdx(rise) * r1 + dFdy(rise) * r2); normal = normalize(abs(det) * normal - slope); }`);
  };
  return m;
}
