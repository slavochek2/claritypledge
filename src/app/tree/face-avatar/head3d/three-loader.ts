/**
 * @file three-loader.ts
 * @description Loads the 3D library, its two decoders and the two heads at runtime from pinned public addresses. Nothing
 * here is bundled or committed: the heads state no licence, so they are only ever fetched from where they are published.
 */
const THREE_BASE = 'https://cdn.jsdelivr.net/npm/three@0.170.0';
const GH = 'https://cdn.jsdelivr.net/gh';

export type HeadId = 'human' | 'raccoon';
export const HEAD_URL: Record<HeadId, string> = {
  human: `${GH}/mrdoob/three.js@beab9e845f9e5ae11d648f55b24a0e910b56a85a/examples/models/gltf/facecap.glb`,
  raccoon: `${GH}/playcanvas/web-components@4edb8c2a843db9087f9d6d33c57bd0982cced357/examples/assets/models/raccoon-head.glb`,
};

/** The library has no types here (it is not a dependency), so it is used untyped behind this one name. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- no types without installing the package
export type Three = any;
export interface Library {
  THREE: Three;
  GLTFLoader: new () => Three;
  KTX2Loader: new () => Three;
  MeshoptDecoder: Three;
  RoomEnvironment: new () => Three;
}

const load = (path: string) => import(/* @vite-ignore */ `${THREE_BASE}${path}`) as Promise<Three>;

/** Keep one promise per thing, but forget a failed one so "Try again" really tries again. */
function remember<T>(make: () => Promise<T>): () => Promise<T> {
  let held: Promise<T> | null = null;
  return () => {
    held ??= make().catch((err: unknown) => { held = null; throw err; });
    return held;
  };
}

export const loadLibrary = remember(async (): Promise<Library> => {
  const [THREE, gltf, ktx2, meshopt, room] = await Promise.all([
    load('/+esm'),
    load('/examples/jsm/loaders/GLTFLoader.js/+esm'),
    load('/examples/jsm/loaders/KTX2Loader.js/+esm'),
    load('/examples/jsm/libs/meshopt_decoder.module.js/+esm'),
    load('/examples/jsm/environments/RoomEnvironment.js/+esm'),
  ]);
  return {
    THREE, GLTFLoader: gltf.GLTFLoader, KTX2Loader: ktx2.KTX2Loader, MeshoptDecoder: meshopt.MeshoptDecoder, RoomEnvironment: room.RoomEnvironment,
  };
});

/** The raw glTF scene of a head. The renderer decides which compressed texture format this phone can show. */
export async function fetchHead(lib: Library, renderer: Three, id: HeadId): Promise<Three> {
  const textures = new lib.KTX2Loader().setTranscoderPath(`${THREE_BASE}/examples/jsm/libs/basis/`).detectSupport(renderer);
  try {
    const gltf = await new lib.GLTFLoader().setKTX2Loader(textures).setMeshoptDecoder(lib.MeshoptDecoder).loadAsync(HEAD_URL[id]);
    return gltf.scene;
  } finally {
    textures.dispose();
  }
}

/** False on a phone without 3D support. The probe canvas is released at once, because phones allow only a few. */
export function has3D(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}
