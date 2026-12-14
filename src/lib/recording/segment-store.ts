/**
 * @file segment-store.ts
 * @description P1799 Solution §4, §6, §7 and the "Stored segments belong to one user" invariant.
 *
 * Every segment a recorder hands over is written here BEFORE it is queued for upload, so a crash or a closed tab loses at
 * most the last 10 s. This is a NEW IndexedDB database, not P566's (`chunk-store.ts`, /live only, keys without a user).
 * Keys carry the user id, the recording, the device, the track (picture-and-sound or sound), the span and the segment
 * number; every read is scoped to one user, so a different person signing in on this browser never sees, and never
 * uploads, another person's segments.
 *
 * Where IndexedDB is missing or full, segments wait in memory up to 500 MB; past that, `save` answers `full` and the
 * device stops recording and says so (the call must never run out of memory).
 *
 * Upload order: the first segment of a span carries the container header, so it goes before any other segment of its
 * span and is retried first.
 */

export type SegmentTrack = 'av' | 'audio';

export interface SegmentId {
  userId: string;
  recordingId: string;
  deviceId: string;
  track: SegmentTrack;
  span: number;
  seq: number;
}

export interface SegmentMeta extends SegmentId {
  mime: string;
  bytes: number;
  /** Server time (epoch ms) when the recorder handed this segment over (§9). */
  arrivedServerMs: number | null;
  /** Local wall time when stored, used only for the 14-day purge on this device. */
  storedAt: number;
}

export interface SegmentRecord extends SegmentMeta {
  key: string;
  blob: Blob;
}

export const MEMORY_CAP_BYTES = 500 * 1024 * 1024;
export const LOCAL_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** After an IndexedDB write fails, how long segments go to memory before IndexedDB is tried again. */
export const PERSISTENT_RETRY_MS = 30_000;
/** An IndexedDB call that has not settled by then counts as failed (a blocked open or a stuck transaction never settles). */
export const PERSISTENT_TIMEOUT_MS = 5_000;

/** Rejects if `p` has not settled within `ms`; the late result, if any, is dropped. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('IndexedDB timed out')), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** The stored key; sorts by user, recording, device, track, span, segment. */
export function segmentKey(id: SegmentId): string {
  return [id.userId, id.recordingId, id.deviceId, id.track, pad(id.span, 4), pad(id.seq, 6)].join('/');
}

/**
 * The object name in the bucket (relative to the recordings prefix). The server signer derives the same name. The person
 * is part of it, as of the device row's key: device ids are readable by others in the recording, so an id alone must never
 * name an object (P1799 security review, device squatting).
 */
export function segmentObjectName(id: SegmentId, container: 'webm' | 'mp4'): string {
  return `${id.recordingId}/${id.userId}/${id.deviceId}/${id.track}/${pad(id.span, 4)}/${pad(id.seq, 6)}.${container}`;
}

/** Header segments first (seq 0), then oldest span and segment first. */
export function uploadOrder(a: SegmentMeta, b: SegmentMeta): number {
  const ha = a.seq === 0 ? 0 : 1;
  const hb = b.seq === 0 ? 0 : 1;
  if (ha !== hb) return ha - hb;
  if (a.storedAt !== b.storedAt) return a.storedAt - b.storedAt;
  const ka = segmentKey(a);
  const kb = segmentKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/** Where segments live. One implementation per kind of storage; the store above it holds the rules. */
export interface SegmentBackend {
  put(rec: SegmentRecord): Promise<void>;
  get(key: string): Promise<SegmentRecord | null>;
  delete(key: string): Promise<void>;
  /** Metadata of every stored segment (no blobs). */
  list(): Promise<SegmentMeta[]>;
}

export class MemorySegmentBackend implements SegmentBackend {
  private readonly items = new Map<string, SegmentRecord>();
  bytes = 0;

  async put(rec: SegmentRecord): Promise<void> {
    const old = this.items.get(rec.key);
    if (old) this.bytes -= old.bytes;
    this.items.set(rec.key, rec);
    this.bytes += rec.bytes;
  }
  async get(key: string): Promise<SegmentRecord | null> {
    return this.items.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    const old = this.items.get(key);
    if (!old) return;
    this.bytes -= old.bytes;
    this.items.delete(key);
  }
  async list(): Promise<SegmentMeta[]> {
    return [...this.items.values()].map(metaOf);
  }
}

function metaOf(r: SegmentRecord): SegmentMeta {
  const { key: _key, blob: _blob, ...meta } = r;
  return meta;
}

const DB_NAME = 'claritypledge-recordings';
const DB_VERSION = 1;
const STORE = 'segments';

/** IndexedDB storage. Construction never throws; `open` rejects where IndexedDB is missing (Safari private browsing). */
export class IndexedDBSegmentBackend implements SegmentBackend {
  private db: Promise<IDBDatabase> | null = null;

  open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('no IndexedDB'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // A newer version opened elsewhere: let it upgrade, and open again next time.
        db.onversionchange = () => {
          db.close();
          this.db = null;
        };
        resolve(db);
      };
      req.onblocked = () => {
        this.db = null;
        reject(new Error('IndexedDB open blocked'));
      };
      req.onerror = () => {
        this.db = null; // a failed open is tried again next time, not remembered for the tab's life
        reject(req.error ?? new Error('IndexedDB open failed'));
      };
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      let value: T;
      req.onsuccess = () => {
        value = req.result;
      };
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async put(rec: SegmentRecord): Promise<void> {
    await this.run('readwrite', (s) => s.put(rec));
  }
  async get(key: string): Promise<SegmentRecord | null> {
    return ((await this.run('readonly', (s) => s.get(key))) as SegmentRecord | undefined) ?? null;
  }
  async delete(key: string): Promise<void> {
    await this.run('readwrite', (s) => s.delete(key));
  }
  async list(): Promise<SegmentMeta[]> {
    const db = await this.open();
    return new Promise<SegmentMeta[]>((resolve, reject) => {
      const out: SegmentMeta[] = [];
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        out.push(metaOf(cur.value as SegmentRecord));
        cur.continue();
      };
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB list failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB list aborted'));
    });
  }
}

/** Where a saved segment ended up. `memory`: it will not survive closing the tab, and the person is told. */
export type SaveResult = 'persisted' | 'memory' | 'full';

const UNREADABLE_MS = 2 * 60_000;

/** The segment store: persistent first, memory when that fails, refusal past the memory cap. */
export class SegmentStore {
  private readonly memory = new MemorySegmentBackend();
  /** Since when listing IndexedDB has failed; null while it works. */
  private unreadSince: number | null = null;
  private wroteThere = false;
  /** When IndexedDB may be tried again after a failure; null while it works. */
  private retryAt: number | null = null;
  /**
   * Keys removed in this tab. IndexedDB can fail a delete, or land a write that timed out after its segment was removed;
   * either would bring an uploaded or deleted segment back. Such keys are hidden and their delete retried at each listing.
   * Kept for the tab's life (keys only, a few per minute of recording); saving the key again clears it.
   */
  private readonly removed = new Set<string>();
  /** People whose account was deleted in this tab: nothing of theirs is stored again (a recorder still winding down). */
  private readonly erased = new Set<string>();

  constructor(
    private readonly persistent: SegmentBackend | null,
    private readonly memoryCap = MEMORY_CAP_BYTES,
    private readonly retryMs = PERSISTENT_RETRY_MS,
    private readonly now: () => number = Date.now,
    private readonly timeoutMs = PERSISTENT_TIMEOUT_MS,
  ) {}

  /** IndexedDB is missing, or its last write failed: segments are going to memory. */
  get degraded(): boolean {
    return !this.persistent || this.retryAt !== null;
  }

  /**
   * The last listing may be missing segments: IndexedDB could not be read. One this tab never wrote to counts as broken
   * after two minutes; what this tab stored there is waited for (the server joins the video after a day without us).
   */
  get mayHoldMore(): boolean {
    return this.unreadSince !== null && (this.wroteThere || this.now() - this.unreadSince < UNREADABLE_MS);
  }

  async save(meta: Omit<SegmentMeta, 'bytes'>, blob: Blob): Promise<SaveResult> {
    if (this.erased.has(meta.userId)) return 'full'; // the recorder stops on it
    const saved = await this.store(meta, blob);
    if (!this.erased.has(meta.userId)) return saved;
    await this.remove(meta); // the account went while this was being written
    return 'full';
  }

  private async store(meta: Omit<SegmentMeta, 'bytes'>, blob: Blob): Promise<SaveResult> {
    const rec: SegmentRecord = { ...meta, bytes: blob.size, key: segmentKey(meta), blob };
    this.removed.delete(rec.key);
    if (this.persistent && (this.retryAt === null || this.now() >= this.retryAt)) {
      try {
        await withTimeout(this.persistent.put(rec), this.timeoutMs);
        this.retryAt = null;
        this.wroteThere = true;
        return 'persisted';
      } catch {
        // Quota or a passing IndexedDB error: memory for now, tried again after retryMs (uploads free space). Never
        // silent: the caller tells the person while degraded.
        this.retryAt = this.now() + this.retryMs;
      }
    }
    if (this.memory.bytes + rec.bytes > this.memoryCap) return 'full';
    await this.memory.put(rec);
    return 'memory';
  }

  async get(id: SegmentId): Promise<SegmentRecord | null> {
    const key = segmentKey(id);
    if (this.removed.has(key)) return null;
    const m = await this.memory.get(key);
    if (m) return m;
    if (!this.persistent) return null;
    try {
      return await withTimeout(this.persistent.get(key), this.timeoutMs);
    } catch {
      return null;
    }
  }

  /** Every stored segment once: a key in both storages is listed once, from memory (as get reads it). */
  private async all(): Promise<SegmentMeta[]> {
    const byKey = new Map<string, SegmentMeta>();
    if (this.persistent) {
      try {
        for (const m of await withTimeout(this.persistent.list(), this.timeoutMs)) {
          const key = segmentKey(m);
          if (this.removed.has(key)) void this.deletePersistent(key);
          else byKey.set(key, m);
        }
        this.unreadSince = null;
      } catch {
        this.unreadSince ??= this.now(); // memory only, and mayHoldMore says so
      }
    }
    for (const m of await this.memory.list()) byKey.set(segmentKey(m), m);
    return [...byKey.values()];
  }

  /** This person's stored segments, in upload order. Never another person's. */
  async pending(userId: string): Promise<SegmentMeta[]> {
    return (await this.all()).filter((m) => m.userId === userId).sort(uploadOrder);
  }

  /** Deletes one segment (the server confirmed it). */
  async remove(id: SegmentId): Promise<void> {
    const key = segmentKey(id);
    this.removed.add(key);
    await this.memory.delete(key);
    await this.deletePersistent(key);
  }

  /** A failed or timed-out delete is not reported: the key stays hidden and the next listing tries again. */
  private async deletePersistent(key: string): Promise<void> {
    if (this.persistent) await withTimeout(this.persistent.delete(key), this.timeoutMs).catch(() => undefined);
  }

  /** Deletes all of one recording's segments of this person (the server says it was deleted or has expired). */
  async removeRecording(userId: string, recordingId: string): Promise<number> {
    const doomed = (await this.all()).filter((m) => m.userId === userId && m.recordingId === recordingId);
    for (const m of doomed) await this.remove(m);
    return doomed.length;
  }

  /** Deletes everything this person still has here (they deleted their account, so no upload will ever take it). */
  async removeUser(userId: string): Promise<number> {
    this.erased.add(userId);
    const doomed = (await this.all()).filter((m) => m.userId === userId);
    for (const m of doomed) await this.remove(m);
    return doomed.length;
  }

  /** Deletes anything stored longer than 14 days, whoever's it is. */
  async purgeOld(nowMs: number, maxAgeMs = LOCAL_MAX_AGE_MS): Promise<number> {
    const doomed = (await this.all()).filter((m) => nowMs - m.storedAt > maxAgeMs);
    for (const m of doomed) await this.remove(m);
    return doomed.length;
  }

  /** Bytes waiting in memory (not persisted). */
  get memoryBytes(): number {
    return this.memory.bytes;
  }
}

let shared: SegmentStore | null = null;
/** The tab's one store. */
export function recordingSegmentStore(): SegmentStore {
  shared ??= new SegmentStore(typeof indexedDB === 'undefined' ? null : new IndexedDBSegmentBackend());
  return shared;
}
