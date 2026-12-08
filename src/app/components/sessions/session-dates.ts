/**
 * @file session-dates.ts
 * @description Date formatting and day grouping shared by the Session History rows (sessions and listening rounds).
 */

export function formatGroupDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export function formatRowTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** Groups items (already in display order) under their calendar day, keeping that order. */
export function groupByDay<T extends { date: string }>(entries: T[]): Array<{ label: string; items: T[] }> {
  const map = new Map<string, { label: string; items: T[] }>();
  for (const e of entries) {
    const key = new Date(e.date).toDateString();
    const group = map.get(key) ?? { label: formatGroupDate(e.date), items: [] };
    group.items.push(e);
    map.set(key, group);
  }
  return Array.from(map.values());
}
