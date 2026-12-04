/**
 * @file live-point-positions.ts
 * @description P1772: one store for the positions a shared point card shows, kept current without a reload.
 *
 * A card WATCHES a point (with the person whose position it shows, if any) while it is on screen. The store:
 * - holds ONE Realtime channel for the watched points: inserts and updates filtered to them, and removals (opaque row ids);
 * - reads a newly watched point only once that channel has joined, so a change made between the read and the join is never lost:
 *   the shown people's and the viewer's positions, for every new point, in ONE request (point ids AND people ids in the filter);
 * - on a change, re-reads that point once (events within one window join into one): the counts and the viewer's own position from one
 *   query (one snapshot, so a card never counts the viewer's vote twice), and the shown people's positions;
 * - applies a response only if no later response for that point has been applied (responses can arrive out of order);
 * - while the tab is hidden, holds no channel and makes no request; when it is shown it joins again and reads once.
 * A failed read is kept apart from "no position": the person's row is then `failed` (left out), and the next read tries again.
 */
import type { PointPosition, PointPositionWithUser } from '@/app/types';
import { readPointSpreads, readPositionsOfUsers, subscribeToPositions, type ChannelState, type PositionCounts } from './live-point-positions-service';

/** The shown person's position on one point. */
export type LiveOwner =
  | { status: 'pending' }
  | { status: 'failed' }
  | { status: 'none' }
  | { status: 'row'; row: PointPositionWithUser };

/** What a re-read found: the counts and the viewer's own position, read together. */
export type LiveFresh = { positionCounts: PositionCounts; totalPositions: number; userPosition: PointPosition | undefined };

export type LivePointSnapshot = { owner: LiveOwner | null; fresh: LiveFresh | null };

/** Events within this window of the first one join into one re-read (the window is not extended by later events). */
export const LIVE_REREAD_DELAY_MS = 400;
/** The channel follows the watched set after it settles. */
const RESUBSCRIBE_DELAY_MS = 300;

type Watch = { pointId: string; ownerId: string | null; listener: () => void };
type Channel = { ids: string; idSet: Set<string>; stop: () => void; joined: boolean; old: (() => void) | null };

const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

class LivePointPositions {
  private viewerId: string | null = null;
  private watches = new Set<Watch>();
  /** pointId -> ownerId -> state */
  private owners = new Map<string, Map<string, LiveOwner>>();
  private fresh = new Map<string, LiveFresh>();
  /** row id -> point id, for every row read (shown people and the viewer): a removal matching one re-reads that point. */
  private rowIds = new Map<string, string>();
  private snapshots = new Map<string, LivePointSnapshot>();
  /** the order of reads, and per point the latest read applied */
  private seq = 0;
  private applied = new Map<string, number>();

  /** points waiting for their first read */
  private pendingFirst = new Set<string>();
  /** points waiting for a re-read */
  private dirty = new Set<string>();
  private rereadTimer: ReturnType<typeof setTimeout> | undefined;
  /** the channel was dropped (hidden tab) while points were watched: read everything once it joins again */
  private owedOnShow = false;

  private channel: Channel | null = null;
  private channelTimer: ReturnType<typeof setTimeout> | undefined;
  private listening = false;
  private onVisibility = () => {
    if (tabHidden()) {
      if (this.watches.size > 0) this.owedOnShow = true;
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
    if (!this.applied.has(pointId)) this.pendingFirst.add(pointId);
    if (ownerId && !this.owners.get(pointId)?.has(ownerId)) {
      this.setOwner(pointId, ownerId, { status: 'pending' });
      this.pendingFirst.add(pointId);
    }
    this.scheduleChannel();
    if (this.channel?.joined && this.channel.idSet.has(pointId)) this.flushFirst();
    return () => {
      this.watches.delete(w);
      if (![...this.watches].some((x) => x.pointId === pointId)) this.forget(pointId);
      this.scheduleChannel();
      if (this.watches.size === 0) this.unlistenVisibility();
    };
  }

  snapshot(pointId: string, ownerId: string | null): LivePointSnapshot {
    const key = `${pointId}|${ownerId ?? ''}`;
    const owner = ownerId ? this.owners.get(pointId)?.get(ownerId) ?? null : null;
    const fresh = this.fresh.get(pointId) ?? null;
    const prev = this.snapshots.get(key);
    if (prev && prev.owner === owner && prev.fresh === fresh) return prev;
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

  private reset(viewerId: string | null) {
    this.viewerId = viewerId;
    for (const m of [this.owners, this.fresh, this.rowIds, this.snapshots, this.applied]) m.clear();
    this.pendingFirst.clear();
    this.dirty.clear();
    this.owedOnShow = false;
    clearTimeout(this.rereadTimer);
    this.rereadTimer = undefined;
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

  private shownPeople(pointIds: Iterable<string>): Map<string, Set<string>> {
    const wanted = new Set(pointIds);
    const out = new Map<string, Set<string>>();
    for (const w of this.watches) {
      if (!w.ownerId || !wanted.has(w.pointId)) continue;
      const set = out.get(w.pointId) ?? new Set<string>();
      set.add(w.ownerId);
      out.set(w.pointId, set);
    }
    return out;
  }

  private notify(pointIds: Iterable<string>) {
    const ids = new Set(pointIds);
    for (const w of [...this.watches]) if (ids.has(w.pointId)) w.listener();
  }

  private setOwner(pointId: string, ownerId: string, state: LiveOwner) {
    const byOwner = this.owners.get(pointId) ?? new Map<string, LiveOwner>();
    byOwner.set(ownerId, state);
    this.owners.set(pointId, byOwner);
  }

  private keepRow(id: string | undefined, pointId: string) {
    if (id) this.rowIds.set(id, pointId);
  }

  /** Nothing shows this point any more: the next card to show it reads it again. */
  private forget(pointId: string) {
    this.owners.delete(pointId);
    this.fresh.delete(pointId);
    this.dirty.delete(pointId);
    this.pendingFirst.delete(pointId);
    this.applied.delete(pointId);
    for (const [id, p] of [...this.rowIds]) if (p === pointId) this.rowIds.delete(id);
    for (const k of [...this.snapshots.keys()]) if (k.startsWith(`${pointId}|`)) this.snapshots.delete(k);
  }

  /** Claims the next read number. A response is applied to a point only if no later read for it has been applied (`take`). */
  private claim(): { isLatest: (p: string) => boolean; take: (p: string) => boolean } {
    const n = ++this.seq;
    const isLatest = (p: string) => (this.applied.get(p) ?? 0) < n;
    return {
      isLatest,
      take: (p) => {
        if (!isLatest(p)) return false;
        this.applied.set(p, n);
        return true;
      },
    };
  }

  // ---- first read --------------------------------------------------------

  /** Reads the points waiting for their first read: only those the joined channel covers, unless `force` (the channel cannot join). */
  private flushFirst(force = false) {
    if (this.pendingFirst.size === 0 || tabHidden() || this.viewerId === null) return;
    const covered = force ? null : this.channel?.joined ? this.channel.idSet : new Set<string>();
    const pointIds = [...this.pendingFirst].filter((p) => !covered || covered.has(p));
    if (pointIds.length === 0) return;
    for (const p of pointIds) this.pendingFirst.delete(p);
    const viewer = this.viewerId;
    const shown = this.shownPeople(pointIds);
    const people = new Set<string>(viewer ? [viewer] : []);
    for (const set of shown.values()) for (const o of set) people.add(o);
    const read = this.claim();
    readPositionsOfUsers(pointIds, [...people]).then(
      (rows) => {
        if (this.viewerId !== viewer) return;
        const watched = this.watchedPoints();
        for (const p of pointIds) {
          if (!watched.has(p) || !read.take(p)) continue;
          for (const r of rows) if (r.pointId === p) this.keepRow(r.id, p);
          for (const o of shown.get(p) ?? []) {
            const row = rows.find((r) => r.pointId === p && r.userId === o);
            this.setOwner(p, o, row ? { status: 'row', row } : { status: 'none' });
          }
        }
        this.notify(pointIds);
      },
      () => {
        if (this.viewerId !== viewer) return;
        for (const [p, set] of shown) if (read.isLatest(p)) for (const o of set) this.setOwner(p, o, { status: 'failed' });
        this.notify(pointIds);
      },
    );
  }

  // ---- re-read -----------------------------------------------------------

  private markDirty(pointId: string) {
    if (!this.watchedPoints().has(pointId)) return;
    this.dirty.add(pointId);
    if (tabHidden()) {
      this.owedOnShow = true;
      return;
    }
    // A fixed window from the first event: later events join it and never push it back.
    if (this.rereadTimer === undefined) this.rereadTimer = setTimeout(() => this.flushReread(), LIVE_REREAD_DELAY_MS);
  }

  private rereadAll() {
    for (const p of this.watchedPoints()) this.dirty.add(p);
    this.flushReread();
  }

  private flushReread() {
    clearTimeout(this.rereadTimer);
    this.rereadTimer = undefined;
    if (tabHidden()) {
      if (this.dirty.size) this.owedOnShow = true;
      return;
    }
    const watched = this.watchedPoints();
    const pointIds = [...this.dirty].filter((p) => watched.has(p));
    this.dirty.clear();
    if (pointIds.length === 0 || this.viewerId === null) return;
    for (const p of pointIds) this.pendingFirst.delete(p); // this read covers their first read too
    const viewer = this.viewerId;
    const shown = this.shownPeople(pointIds);
    const people = new Set<string>();
    for (const set of shown.values()) for (const o of set) people.add(o);
    const read = this.claim();
    Promise.all([readPointSpreads(pointIds, viewer), readPositionsOfUsers(pointIds, [...people])]).then(
      ([spreads, rows]) => {
        if (this.viewerId !== viewer) return;
        const still = this.watchedPoints();
        for (const p of pointIds) {
          const spread = spreads.get(p);
          if (!still.has(p) || !spread || !read.take(p)) continue;
          this.applyReread(p, spread, rows, shown.get(p));
        }
        this.notify(pointIds);
      },
      () => {
        // Spec item 3: on a failed read the row is left out (never a stale position, never "No position"); the next read tries again.
        if (this.viewerId !== viewer) return;
        for (const [p, set] of shown) if (read.isLatest(p)) for (const o of set) this.setOwner(p, o, { status: 'failed' });
        this.notify(pointIds);
      },
    );
  }

  private applyReread(p: string, spread: { counts: PositionCounts; mine: PointPosition | null }, rows: PointPositionWithUser[], shown: Set<string> | undefined) {
    for (const [id, q] of [...this.rowIds]) if (q === p) this.rowIds.delete(id);
    this.keepRow(spread.mine?.id, p);
    this.fresh.set(p, {
      positionCounts: spread.counts,
      totalPositions: Object.values(spread.counts).reduce((s, n) => s + n, 0),
      userPosition: spread.mine ?? undefined,
    });
    for (const o of shown ?? []) {
      const row = rows.find((r) => r.pointId === p && r.userId === o);
      if (row) this.keepRow(row.id, p);
      this.setOwner(p, o, row ? { status: 'row', row } : { status: 'none' });
    }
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
    const entry: Channel = { ids, idSet: watched, stop: () => undefined, joined: false, old };
    this.channel = entry;
    entry.stop = subscribeToPositions([...watched], {
      change: (p) => this.markDirty(p),
      remove: (rowId) => {
        const p = this.rowIds.get(rowId);
        if (p) this.markDirty(p);
      },
      state: (s) => this.onChannelState(entry, s),
    });
  }

  private onChannelState(entry: Channel, s: ChannelState) {
    if (this.channel !== entry) return;
    if (s === 'failed') {
      // It may never join: the old channel goes, and the waiting points are read anyway so the cards are not left loading.
      entry.old?.();
      entry.old = null;
      this.flushFirst(true);
      return;
    }
    if (s === 'rejoined') {
      this.rereadAll(); // a reconnect: events may have been missed
      return;
    }
    entry.joined = true;
    entry.old?.();
    entry.old = null;
    if (this.owedOnShow) {
      this.owedOnShow = false;
      this.rereadAll();
    } else this.flushFirst();
  }
}

export const livePointPositions = new LivePointPositions();
