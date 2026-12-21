/**
 * @file even-grid.ts
 * @description P1857 round 7, D101: a desktop group's grid of places, each a camera's usual shape (16:9), as large as the
 * room allows and centred in it. A camera picture then fills its place (D60 cuts nothing) and a camera that is off has
 * the same size, in every window shape.
 */
const SHAPE = 16 / 9;
/** The grid's gap, as `gap-1.5`. */
const GAP = 6;

/** The grid's width and height; null until the room is measured (it then fills the room, as before). */
export function evenGrid(room: { width: number; height: number }, cols: number, rows: number): { width: number; height: number } | null {
  if (room.width <= 0 || room.height <= 0 || cols < 1 || rows < 1) return null;
  const across = (room.width - GAP * (cols - 1)) / cols;
  const down = (room.height - GAP * (rows - 1)) / rows;
  const width = Math.max(0, Math.min(across, down * SHAPE));
  const height = width / SHAPE;
  return { width: Math.floor(width * cols + GAP * (cols - 1)), height: Math.floor(height * rows + GAP * (rows - 1)) };
}
