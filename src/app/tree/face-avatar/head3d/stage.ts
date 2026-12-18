/**
 * @file stage.ts
 * @description The one 3D canvas of the page: light, camera and the character on show. Characters are swapped inside it,
 * because phones allow only a few 3D canvases and the face reader may hold one of its own.
 */
import type { AvatarFrame } from '../expression';
import { CharacterModel } from './character-model';
import { CHARACTERS, type CharacterId } from './characters';
import { clampPlace, presenceOf } from './place';
import { readHead, type Head } from './read-head';
import { fetchHead, loadLibrary, type HeadId, type Library, type Three } from './three-loader';

/** What the camera sees across the frame at the head's depth, so a share of the frame's width is this many world units. */
const FRAME_WIDTH = 2 * 7.2 * Math.tan((24 / 2) * (Math.PI / 180));

export class Stage {
  private readonly renderer: Three;
  private readonly scene: Three;
  private readonly camera: Three;
  private readonly heads = new Map<HeadId, Promise<Head>>();
  private model: CharacterModel | null = null;
  private wanted: CharacterId | null = null;
  private holder: Three = null;
  /** The frame size and height of the character on show. */
  private base = { scale: 1, y: 0 };
  private light = false;
  private closed = false;

  private constructor(private readonly lib: Library, canvas: HTMLCanvasElement) {
    const { THREE } = lib;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    const env = new THREE.PMREMGenerator(this.renderer);
    const room = new lib.RoomEnvironment();
    this.scene.environment = env.fromScene(room, 0.04).texture;
    room.dispose();
    this.scene.environmentIntensity = 0.55;
    env.dispose();
    const key = new THREE.DirectionalLight('#fff1de', 2.6); key.position.set(-2.6, 3.2, 4);
    const rim = new THREE.DirectionalLight('#cfe0ff', 1.8); rim.position.set(3, 2, -3);
    this.scene.add(key, rim);
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 40);
    this.camera.position.set(0, 0, 7.2);
  }

  /** Null when the page moved on while the library was loading, so no canvas is opened for nothing. */
  static async open(canvas: HTMLCanvasElement, cancelled: () => boolean = () => false): Promise<Stage | null> {
    const lib = await loadLibrary();
    return cancelled() ? null : new Stage(lib, canvas);
  }

  private headOf(id: HeadId): Promise<Head> {
    let head = this.heads.get(id);
    if (!head) {
      head = fetchHead(this.lib, this.renderer, id).then((scene) => readHead(this.lib.THREE, scene));
      this.heads.set(id, head);
      head.catch(() => this.heads.delete(id));
    }
    return head;
  }

  /** Swap the character. The last one asked for wins, however the downloads finish. */
  async show(id: CharacterId): Promise<void> {
    this.wanted = id;
    const c = CHARACTERS[id];
    const head = await this.headOf(c.head).catch((err: unknown) => {
      // The page shows the failure: the old character must not keep drawing behind it.
      if (this.wanted === id) this.drop();
      throw err;
    });
    if (this.closed || this.wanted !== id) return;
    const model = new CharacterModel(this.lib.THREE, head, id, this.light);
    this.drop();
    this.model = model;
    const holder = new this.lib.THREE.Group();
    holder.scale.setScalar(c.frame.scale);
    holder.position.y = -c.frame.y * c.frame.scale;
    holder.add(model.group);
    this.holder = holder;
    this.base = c.frame;
    this.scene.add(holder);
  }

  private drop(): void {
    const holder = this.model?.group.parent;
    if (holder) this.scene.remove(holder);
    this.model?.dispose();
    this.model = null;
    this.holder = null;
  }

  setLight(light: boolean): void {
    this.light = light;
    this.model?.setLight(light);
  }

  resize(cssSize: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(Math.min(pixelRatio, this.light ? 1.25 : 2));
    this.renderer.setSize(cssSize, cssSize, false);
  }

  /** The character on show, for checks on the drawn geometry. */
  get shown(): CharacterModel | null { return this.model; }

  /** Move and size the character inside its frame; the face's middle stays where the scale is measured from. */
  private place(frame: AvatarFrame): void {
    if (!this.holder) return;
    const base = this.base;
    const p = clampPlace(frame.place);
    this.holder.scale.setScalar(base.scale * p.scale);
    this.holder.position.set(p.x * FRAME_WIDTH, -base.y * base.scale * p.scale + p.y * FRAME_WIDTH, 0);
  }

  draw(frame: AvatarFrame): void {
    // Nobody in view: the picture is invisible, so nothing is worked out or drawn.
    if (!this.model || this.closed || presenceOf(frame) <= 0) return;
    this.place(frame);
    this.model.update(frame);
    this.renderer.render(this.scene, this.camera);
  }

  close(): void {
    this.closed = true;
    this.drop();
    this.heads.clear();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    // Phones allow only a few 3D canvases: give this one back now, not when it is collected.
    this.renderer.forceContextLoss();
  }
}
