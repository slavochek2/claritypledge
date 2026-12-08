/**
 * @file canvas-topic-filter.ts
 * @description P1779: the canvas half of the round picker's search and grouping (pure helpers).
 */
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { boxTitle } from '@/app/data/call-listening-canvas';
import { CANVAS_LAYERS } from '@/lib/canvas-boxes';

export { boxTitle };

export interface CanvasPicker {
  topics: readonly EligibleRoundTopic[];
  /** A server search's answer while more than one page exists; null when the loaded points are filtered here. */
  searchHits: readonly EligibleRoundTopic[] | null;
  hasMore: boolean;
  loading: boolean;
  /** The canvas points could not be read. */
  failed?: boolean;
  onRetry?: () => void;
  onLoadMore: () => void;
  onQueryChange: (query: string) => void;
}

const BOX_ORDER: readonly string[] = CANVAS_LAYERS.flatMap((l) => l.boxes);

function matches(t: EligibleRoundTopic, q: string): boolean {
  const c = t.canvas;
  return [t.label, c?.title, c?.name?.replace(/_/g, ' '), c?.ownerName, boxTitle(c?.box)].some((s) => (s ?? '').toLowerCase().includes(q));
}

/** The canvas points to list: the search applied, and any point already among the chat's topics left out. */
export function filterCanvasTopics(canvas: CanvasPicker, query: string, chatPointIds: ReadonlySet<string>): EligibleRoundTopic[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: EligibleRoundTopic[] = [];
  const add = (t: EligibleRoundTopic) => {
    const k = `${t.canvas?.id}:${t.id}`;
    if (chatPointIds.has(t.id) || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  for (const t of canvas.topics) if (!q || matches(t, q)) add(t);
  for (const t of canvas.searchHits ?? []) add(t);
  return out;
}

export interface CanvasGroup { canvasId: string; title: string; ownerId: string; ownerName: string; topics: EligibleRoundTopic[] }

/** Grouped by canvas in the order given (newest canvas first); inside a canvas, box by box in the canvas's order. */
export function canvasTopicGroups(topics: readonly EligibleRoundTopic[]): CanvasGroup[] {
  const groups = new Map<string, CanvasGroup>();
  for (const t of topics) {
    const c = t.canvas;
    if (!c) continue;
    let g = groups.get(c.id);
    if (!g) {
      g = { canvasId: c.id, title: c.title, ownerId: c.ownerId, ownerName: c.ownerName, topics: [] };
      groups.set(c.id, g);
    }
    g.topics.push(t);
  }
  for (const g of groups.values()) {
    const rank = (t: EligibleRoundTopic) => { const i = BOX_ORDER.indexOf(t.canvas?.box ?? ''); return i < 0 ? BOX_ORDER.length : i; };
    g.topics = g.topics.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t);
  }
  return [...groups.values()];
}
