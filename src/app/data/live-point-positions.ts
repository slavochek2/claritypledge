/**
 * @file live-point-positions.ts
 * @description P1772: one store for the positions a shared point card shows, kept current without a reload.
 *
 * A card WATCHES a point (with the person whose position it shows, if any) while it is on screen. The store:
 * - holds ONE Realtime channel for the watched points: inserts and updates filtered to them, and removals (opaque row ids);
 * - has ONE kind of read: every position on a batch of points, with its person, in one query (readLivePoints), so the counts, the
 *   viewer's own position, the shown people's rows and every row id come from one snapshot;
 * - reads a newly watched point once the channel covering it has joined, so a change between the read and the join is never lost;
 * - on a change (or a removal of a known row), reads that point again; events within one fixed window join into one read;
 * - a removal of an UNKNOWN row while a read is in flight reads those points again (the read may predate it);
 * - applies a response only if no later response for that point has been applied (responses can arrive out of order);
 * - keeps nothing for a point no card shows: the next card to show it reads it again;
 * - while the tab is hidden, holds no channel and makes no request; when it is shown it joins again and reads once.
 * A failed read is kept apart from "no position": the person's row is then `failed` (left out), and the next read tries again.
 */
import type { PointPosition, PointPositionWithUser } from '@/app/types';
import { readLivePoints, subscribeToPositions, type ChannelState, type LivePointRead, type PositionCounts } from './live-point-positions-service';

/** The shown person's position on one point. */
export type LiveOwner =
  | { status: 'pending' }
  | { status: 'failed' }
  | { status: 'none' }
  | { status: 'row'; row: PointPositionWithUser };

/** What a read found: the counts and the viewer's own position, read together. */
export type LiveFresh = { positionCounts: PositionCounts; totalPositions: number; userPosition: PointPosition | undefined };

export type LivePointSnapshot = { owner: LiveOwner | null; fresh: LiveFresh | null };

/** Events within this window of the first one join into one read (later events never push it back). */
export const LIVE_REREAD_DELAY_MS = 400;
/** The channel follows the watched set after it settles. */
const RESUBSCRIBE_DELAY_MS = 300;

type Watch = { pointId: string; ownerId: string | null; listener: () => void };
type Channel = { ids: string; idSet: Set<string>; stop: () => void; joined: boolean; failed: boolean; old: (() => void) | null };

const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

class LivePointPositions {
  private viewerId: string | null = null;
  private watches = new Set<Watch>();
  /** per point, the last read applied (null until one is) */
  private reads = new Map<string, LivePointRead | null>();
  private failed = new Set<string>();
  private fresh = new Map<string, LiveFresh>();
  /** row id -> point id, every row of every point read: a removal matching one reads that point again */
  private rowIds = new Map<string, string>();
  private snapshots = new Map<string, LivePointSnapshot>();
  private seq = 0;
  private applied = new Map<string, number>();
  private inFlight = new Map<string, number>();
  /** per point, bumped when nothing shows it any more: a read started before is from an earlier visit and is not applied */
  private visit = new Map<string, number>();

  /** points waiting for their first read (made once the channel covers them) */
  private waiting = new Set<string>();
  /** points waiting for a read after a change */
  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** the channel was dropped (hidden tab) or never joined while points were read: read everything once it joins */
  private owed = false;

  private channel: Channel | null = null;
  private channelTimer: ReturnType<typeof setTimeout> | undefined;
  private listening = false;
  private onVisibility = () => {
    if (tabHidden()) {
      if (this.watches.size > 0) this.owed = true;
      this.stopChannel();
      return;
    }
    this.syncChannel();
  };

  watch(viewerId: string, pointId: string, ownerId: string | null, listener: () => void): () => void {
    if (this.viewerId !== viewerId) this.reset(viewerId);
    const w: Watch = { pointId, ownerId, listener };
    this.watches.add(w);
    this.listenVisibility();
    if (!this.reads.has(pointId)) {
      this.reads.set(pointId, null);
      this.waiting.add(pointId);
    }
    this.scheduleChannel();
    if (this.channel?.joined && this.channel.idSet.has(pointId)) this.readWaiting();
    return () => {
      this.watches.delete(w);
      if (![...this.watches].some((x) => x.pointId === pointId)) this.forget(pointId);
      this.scheduleChannel();
      if (this.watches.size === 0) this.unlistenVisibility();
    };
  }

  snapshot(pointId: string, ownerId: string | null): LivePointSnapshot {
    const key = `${pointId}|${ownerId ?? ''}`;
    const owner = ownerId ? this.ownerOf(pointId, ownerId) : null;
    const fresh = this.fresh.get(pointId) ?? null;
    const prev = this.snapshots.get(key);
    if (prev && sameOwner(prev.owner, owner) && prev.fresh === fresh) return prev;
    const next = { owner, fresh };
    this.snapshots.set(key, next);
    return next;
  }

  /** Tests only. */
  resetForTests(): void {
    this.reset(null);
    this.watches.clear();
    this.unlistenVisibility();
  }

  // -------------------------------------------------------------------------

  private ownerOf(pointId: string, ownerId: string): LiveOwner {
    if (this.failed.has(pointId)) return { status: 'failed' };
    const read = this.reads.get(pointId);
    if (!read) return { status: 'pending' };
    const row = read.rows.find((r) => r.userId === ownerId);
    return row ? { status: 'row', row } : { status: 'none' };
  }

  private reset(viewerId: string | null) {
    this.viewerId = viewerId;
    for (const m of [this.reads, this.fresh, this.rowIds, this.snapshots, this.applied, this.inFlight]) m.clear();
    this.failed.clear();
    this.waiting.clear();
    this.dirty.clear();
    this.owed = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    clearTimeout(this.channelTimer);
    this.stopChannel();
  }

  private listenVisibility() {
    if (this.listening || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.listening = true;
  }

  private unlistenVisibility() {
    if (!this.listening) return;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.listening = false;
  }

  private watchedPoints(): Set<string> {
    return new Set([...this.watches].map((w) => w.pointId));
  }

  private notify(pointIds: Iterable<string>) {
    const ids = new Set(pointIds);
    for (const w of [...this.watches]) if (ids.has(w.pointId)) w.listener();
  }

  /** Nothing shows this point any more: keep nothing, so the next card to show it reads it again. */
  private forget(pointId: string) {
    this.visit.set(pointId, (this.visit.get(pointId) ?? 0) + 1);
    this.reads.delete(pointId);
    this.failed.delete(pointId);
    this.fresh.delete(pointId);
    this.dirty.delete(pointId);
    this.waiting.delete(pointId);
    this.applied.delete(pointId);
    this.dropRows(pointId);
    for (const k of [...this.snapshots.keys()]) if (k.startsWith(`${pointId}|`)) this.snapshots.delete(k);
  }

  private dropRows(pointId: string) {
    for (const [id, p] of [...this.rowIds]) if (p === pointId) this.rowIds.delete(id);
  }

  // ---- reads -------------------------------------------------------------

  /** Reads the waiting points the joined channel covers (all of them when `force`: the channel cannot join). */
  private readWaiting(force = false) {
    if (this.waiting.size === 0 || tabHidden()) return;
    const covered = force ? null : this.channel?.joined ? this.channel.idSet : new Set<string>();
    const pointIds = [...this.waiting].filter((p) => !covered || covered.has(p));
    for (const p of pointIds) this.waiting.delete(p);
    this.read(pointIds);
  }

  private markDirty(pointId: string) {
    if (!this.watchedPoints().has(pointId)) return;
    this.dirty.add(pointId);
    if (tabHidden()) {
      this.owed = true;
      return;
    }
    // A fixed window from the first event: later events join it and never push it back.
    if (this.timer === undefined) this.timer = setTimeout(() => this.readDirty(), LIVE_REREAD_DELAY_MS);
  }

  private readDirty() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (tabHidden()) {
      if (this.dirty.size) this.owed = true;
      return;
    }
    const pointIds = [...this.dirty];
    this.dirty.clear();
    for (const p of pointIds) this.waiting.delete(p); // this read is their first read too
    this.read(pointIds);
  }

  private readAll() {
    for (const p of this.watchedPoints()) this.dirty.add(p);
    this.readDirty();
  }

  private read(ids: string[]) {
    const watched = this.watchedPoints();
    const pointIds = ids.filter((p) => watched.has(p));
    const viewer = this.viewerId;
    if (pointIds.length === 0 || viewer === null) return;
    const n = ++this.seq;
    const visits = new Map(pointIds.map((p) => [p, this.visit.get(p) ?? 0]));
    for (const p of pointIds) this.inFlight.set(p, (this.inFlight.get(p) ?? 0) + 1);
    const settle = (apply: (p: string) => void) => {
      for (const p of pointIds) {
        const left = (this.inFlight.get(p) ?? 1) - 1;
        if (left > 0) this.inFlight.set(p, left);
        else this.inFlight.delete(p);
      }
      if (this.viewerId !== viewer) return;
      const still = this.watchedPoints();
      for (const p of pointIds) {
        if (!still.has(p) || (this.visit.get(p) ?? 0) !== visits.get(p) || (this.applied.get(p) ?? 0) >= n) continue;
        this.applied.set(p, n);
        apply(p);
      }
      this.notify(pointIds);
    };
    readLivePoints(pointIds, viewer).then(
      (byPoint) => settle((p) => this.apply(p, byPoint.get(p))),
      // Spec item 3: a failed read leaves the row out (never a stale position, never "No position"); the next read tries again.
      () => settle((p) => this.failed.add(p)),
    );
  }

  private apply(p: string, read: LivePointRead | undefined) {
    if (!read) {
      this.failed.add(p); // that point alone could not be read (it reached the row cap)
      return;
    }
    this.failed.delete(p);
    this.reads.set(p, read);
    this.dropRows(p);
    for (const r of read.rows) if (r.id) this.rowIds.set(r.id, p);
    this.fresh.set(p, {
      positionCounts: read.counts,
      totalPositions: Object.values(read.counts).reduce((s, n) => s + n, 0),
      userPosition: read.mine ?? undefined,
    });
  }

  // ---- channel -----------------------------------------------------------

  private scheduleChannel() {
    clearTimeout(this.channelTimer);
    this.channelTimer = setTimeout(() => this.syncChannel(), RESUBSCRIBE_DELAY_MS);
  }

  private stopChannel() {
    this.channel?.stop();
    this.channel?.old?.();
    this.channel = null;
  }

  private syncChannel() {
    clearTimeout(this.channelTimer);
    if (tabHidden()) return; // a hidden tab holds no channel (onVisibility dropped it)
    const watched = this.watchedPoints();
    const ids = [...watched].sort().join(',');
    if (!ids) {
      this.stopChannel();
      return;
    }
    if (this.channel?.ids === ids) return;
    // The new channel joins before the last JOINED one leaves, so no change falls in a gap; one never joined is replaced at once.
    const prev = this.channel;
    let old: (() => void) | null = null;
    if (prev && !prev.joined) {
      prev.stop();
      old = prev.old;
    } else if (prev) old = prev.stop;
    // A replaced channel that never joined: if it failed, the working one is already gone, so the new one must read everything on join.
    const entry: Channel = { ids, idSet: watched, stop: () => undefined, joined: false, failed: !!prev && !prev.joined && prev.failed, old };
    this.channel = entry;
    entry.stop = subscribeToPositions([...watched], {
      change: (p) => this.markDirty(p),
      remove: (rowId) => this.onRemove(rowId),
      state: (s) => this.onChannelState(entry, s),
    });
  }

  private onRemove(rowId: string) {
    const p = this.rowIds.get(rowId);
    if (p) {
      this.markDirty(p);
      return;
    }
    // An unknown id while reads are in flight: a read may predate the removal, so read those points again.
    for (const q of this.inFlight.keys()) this.markDirty(q);
  }

  private onChannelState(entry: Channel, s: ChannelState) {
    if (this.channel !== entry) return;
    if (s === 'failed') {
      // It may never join: the old channel goes, and the waiting points are read anyway so the cards are not left loading.
      entry.old?.();
      entry.old = null;
      entry.failed = true;
      this.readWaiting(true);
      return;
    }
    if (s === 'rejoined') {
      this.readAll(); // a reconnect: events may have been missed
      return;
    }
    entry.joined = true;
    entry.old?.();
    entry.old = null;
    if (this.owed || entry.failed) {
      // A hidden spell, or reads made before this channel ever joined: changes may have been missed.
      this.owed = false;
      entry.failed = false;
      this.readAll();
    } else this.readWaiting();
  }
}

function sameOwner(a: LiveOwner | null, b: LiveOwner | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.status !== b.status) return false;
  return a.status !== 'row' || (b.status === 'row' && a.row === b.row);
}

export const livePointPositions = new LivePointPositions();
