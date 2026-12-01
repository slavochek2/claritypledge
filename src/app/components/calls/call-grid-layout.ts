/**
 * @file call-grid-layout.ts
 * @description P1746 — Google Meet-style balanced, centered row partition for call video grids
 * (shared by P1711 CallStage and P1746 EventMeetingRoom).
 */

const DESKTOP_ROW_LAYOUTS: Record<number, number[]> = {
  1: [1],
  2: [2],
  3: [2, 1],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [3, 2, 2],
  8: [3, 3, 2],
  9: [3, 3, 3],
};

const MOBILE_ROW_LAYOUTS: Record<number, number[]> = {
  1: [1],
  2: [1, 1],
  3: [2, 1],
  4: [2, 2],
};

/** Balanced, centered row sizes so odd counts never leave an off-center hole. */
export function meetingGridRows(count: number, isDesktop: boolean): number[] {
  if (count <= 0) return [];
  const table = isDesktop ? DESKTOP_ROW_LAYOUTS : MOBILE_ROW_LAYOUTS;
  if (table[count]) return table[count];
  const cols = isDesktop ? 3 : 2;
  const rows: number[] = [];
  for (let rem = count; rem > 0; rem -= cols) rows.push(Math.min(cols, rem));
  return rows;
}

export function sliceMeetingRows<T>(items: readonly T[], isDesktop: boolean): { rows: T[][]; maxCols: number } {
  const sizes = meetingGridRows(items.length, isDesktop);
  const rows: T[][] = [];
  let idx = 0;
  for (const n of sizes) {
    rows.push(items.slice(idx, idx + n));
    idx += n;
  }
  return { rows, maxCols: sizes.length > 0 ? Math.max(...sizes) : 1 };
}
