import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AvatarView } from './AvatarView';
import { NEUTRAL_FRAME, type AvatarFrame } from './expression';
import { createStore } from './expression-store';

afterEach(cleanup);

const show = (frame: AvatarFrame, live = true) => render(<AvatarView store={createStore(frame)} avatar="fox" live={live} light={false} />);

describe('AvatarView flat drawings', () => {
  it('a frame without presence or place is drawn with no wrapper', () => {
    const { container } = show(NEUTRAL_FRAME);
    expect(container.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  });

  it('fades with presence, fully clear at 0', () => {
    const { container } = show({ ...NEUTRAL_FRAME, presence: 0 });
    expect((container.firstElementChild as HTMLElement).style.opacity).toBe('0');
  });

  it('moves and sizes with place, held inside the limits', () => {
    const { container } = show({ ...NEUTRAL_FRAME, place: { x: 0.15, y: -0.1, scale: 9 } });
    expect((container.firstElementChild as HTMLElement).style.transform).toBe('translate(15%, 10%) scale(1.5)');
  });

  it('shows the neutral drawing, fully present, when not live', () => {
    const { container } = show({ ...NEUTRAL_FRAME, presence: 0 }, false);
    expect(container.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  });
});
