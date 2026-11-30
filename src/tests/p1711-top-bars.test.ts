/**
 * P1711 review round 20 (Codex 8): the room capture bar and the call bar stick inside ONE sticky stack. As siblings
 * that each stuck at the same top, the second drew over the first once the page scrolled (round 19, Codex 6). Sticky
 * layout does not exist in jsdom, and a browser case needs a running recording and a running call on one scrolled page,
 * so this pins the arrangement in the source: both slots sit inside the one `top-bars` wrapper, which is the one that
 * sticks. Control: a layout with the slots as siblings of the wrapper fails it (checked when written).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const LAYOUT = readFileSync('src/app/layouts/clarity-landing-layout.tsx', 'utf8');

/** The JSX between the opening `top-bars` div and the div that closes it (no nested divs in between). */
function topBarsBlock(src: string): string | null {
  const open = src.indexOf('data-testid="top-bars"');
  if (open < 0) return null;
  const close = src.indexOf('</div>', open);
  return close < 0 ? null : src.slice(open, close);
}

describe('P1711 the two top bars are one sticky stack', () => {
  it('the top-bars wrapper is the sticky element', () => {
    expect(LAYOUT).toMatch(/data-testid="top-bars" className=\{`sticky /);
  });

  it('both bars render inside it, and neither renders outside it', () => {
    const block = topBarsBlock(LAYOUT);
    expect(block).not.toBeNull();
    expect(block).toContain('<RoomCaptureBarSlot');
    expect(block).toContain('<CallBarSlot');
    expect(LAYOUT.split('<RoomCaptureBarSlot').length - 1).toBe(1);
    expect(LAYOUT.split('<CallBarSlot').length - 1).toBe(1);
  });

  it('control: the check fails for the sibling arrangement it guards against', () => {
    const siblings = LAYOUT.replace(/(<div data-testid="top-bars"[^>]*>)([\s\S]*?)(<\/div>)/, '$1$3$2');
    expect(topBarsBlock(siblings)).not.toContain('<CallBarSlot');
  });
});
