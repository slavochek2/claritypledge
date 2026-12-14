/**
 * @file offline-entry-store.ts
 * @description The storage behind the offline read cache (P1369; moved out of offline-read-cache.ts, P1848).
 */
import type { OfflineResourceType } from './offline-read-cache';

export interface Entry {
  key: string;
  type: OfflineResourceType;
  data: unknown;
  storedAt: number;
}

/** The storage behind the cache — IndexedDB in the browser, memory where it is unavailable. */
export interface OfflineEntryStore {
  get(key: string): Promise<Entry | undefined>;
  put(entry: Entry): Promise<void>;
  delete(key: string): Promise<void>;
  listType(type: OfflineResourceType): Promise<Array<{ key: string; storedAt: number }>>;
  clear(): Promise<void>;
  /** Last resort when `clear` fails: remove the whole backing database. */
  destroy?(): Promise<void>;
}

// ─── Stores ──────────────────────────────────────────────────────────────────

const DB_NAME = 'clarity-offline-reads';
const STORE = 'entries';

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IndexedDbEntryStore implements OfflineEntryStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('type', 'type');
        };
        req.onsuccess = () => {
          const db = req.result;
          // Another tab deleting the cache (sign-out clear fallback) must never be blocked by
          // this connection: close it and reopen lazily on the next read (/finish review, P1369).
          db.onversionchange = () => {
            db.close();
            if (this.db === opening) this.db = null; // never drop a newer connection
          };
          resolve(db);
        };
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('offline-read-cache: open blocked'));
      });
      this.db = opening;
      // A failed open is retried on the next call rather than cached forever.
      opening.catch(() => {
        if (this.db === opening) this.db = null;
      });
    }
    return this.db;
  }

  private async tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.open();
    return db.transaction(STORE, mode).objectStore(STORE);
  }

  async get(key: string) {
    return requestToPromise((await this.tx('readonly')).get(key)) as Promise<Entry | undefined>;
  }

  async put(entry: Entry) {
    await requestToPromise((await this.tx('readwrite')).put(entry));
  }

  async delete(key: string) {
    await requestToPromise((await this.tx('readwrite')).delete(key));
  }

  async listType(type: OfflineResourceType) {
    const all = (await requestToPromise((await this.tx('readonly')).index('type').getAll(type))) as Entry[];
    return all.map((e) => ({ key: e.key, storedAt: e.storedAt }));
  }

  async clear() {
    await requestToPromise((await this.tx('readwrite')).clear());
  }

  /** indexedDB.deleteDatabase — needs no open connection, so it also works when `open` is broken. */
  async destroy() {
    const open = this.db;
    this.db = null;
    if (open) {
      try {
        (await open).close();
      } catch {
        /* an open that failed has nothing to close */
      }
    }
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      // onblocked: only a connection without the versionchange close (an old build) can block;
      // the delete then completes when that tab closes, and clear-pending keeps reads off meanwhile.
    });
  }
}

export class MemoryEntryStore implements OfflineEntryStore {
  private map = new Map<string, Entry>();
  async get(key: string) {
    return this.map.get(key);
  }
  async put(entry: Entry) {
    this.map.set(entry.key, entry);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async listType(type: OfflineResourceType) {
    return [...this.map.values()].filter((e) => e.type === type).map((e) => ({ key: e.key, storedAt: e.storedAt }));
  }
  async clear() {
    this.map.clear();
  }
}
