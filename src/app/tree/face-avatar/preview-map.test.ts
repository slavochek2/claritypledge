import { describe, expect, it } from 'vitest';
import { mapToPreview } from './preview-map';

const BOX = { width: 400, height: 300 };

describe('mapToPreview', () => {
  it('a picture of the same shape only mirrors', () => {
    const at = mapToPreview({ x: 0.25, y: 0.5 }, { width: 640, height: 480 }, BOX);
    expect(at.x).toBeCloseTo(300);
    expect(at.y).toBeCloseTo(150);
  });

  it('a wide picture is scaled to the box height and cropped left and right', () => {
    const picture = { width: 1600, height: 900 };
    // scale 1/3: drawn 533.3 x 300, so 66.7 px is cropped on each side
    expect(mapToPreview({ x: 0.5, y: 0.5 }, picture, BOX)).toEqual({ x: expect.closeTo(200), y: expect.closeTo(150) });
    expect(mapToPreview({ x: 0.2, y: 0 }, picture, BOX).x).toBeCloseTo(360);
    // the picture's left edge is the preview's right edge, beyond the box
    expect(mapToPreview({ x: 0, y: 1 }, picture, BOX)).toEqual({ x: expect.closeTo(466.67), y: expect.closeTo(300) });
  });

  it('a tall picture is scaled to the box width and cropped top and bottom', () => {
    const picture = { width: 900, height: 1600 };
    // scale 4/9: drawn 400 x 711.1, so 205.6 px is cropped above and below
    expect(mapToPreview({ x: 0.25, y: 0.5 }, picture, BOX)).toEqual({ x: expect.closeTo(300), y: expect.closeTo(150) });
    expect(mapToPreview({ x: 0.5, y: 0.25 }, picture, BOX).y).toBeCloseTo(-27.78);
  });

  it('the person\'s left of the picture ends up on the left of the mirrored preview', () => {
    const picture = { width: 640, height: 480 };
    const right = mapToPreview({ x: 0.3, y: 0.5 }, picture, BOX);
    const left = mapToPreview({ x: 0.7, y: 0.5 }, picture, BOX);
    expect(left.x).toBeLessThan(right.x);
  });

  it('a picture with no size gives the origin instead of NaN', () => {
    expect(mapToPreview({ x: 0.5, y: 0.5 }, { width: 0, height: 0 }, BOX)).toEqual({ x: 0, y: 0 });
  });
});
