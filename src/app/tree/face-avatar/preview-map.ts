/**
 * @file preview-map.ts
 * @description Where a face point lands in the camera preview box. The video is shown mirrored (scale-x -1) with
 * object-fit cover, so the picture is flipped sideways, scaled to fill the box and centred, with the overflow cropped.
 */
export interface Size { width: number; height: number }
export interface Spot { x: number; y: number }

/**
 * `p` holds shares (0..1) of the un-mirrored camera picture. The result is in box pixels and may lie outside the box
 * when the point sits in the cropped part of the picture.
 */
export function mapToPreview(p: Spot, picture: Size, box: Size): Spot {
  if (!picture.width || !picture.height) return { x: 0, y: 0 };
  const scale = Math.max(box.width / picture.width, box.height / picture.height);
  const drawnW = picture.width * scale;
  const drawnH = picture.height * scale;
  return {
    x: (1 - p.x) * drawnW + (box.width - drawnW) / 2,
    y: p.y * drawnH + (box.height - drawnH) / 2,
  };
}
