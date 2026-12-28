/**
 * P1857 round 4, D53 and D54: in the round panel the information stands at the top with the question under it, End round
 * is alone at the bottom edge in every state, and the number question has no padding of its own.
 */
import { quietSliderSaver } from '@/tests/helpers/quiet-slider-saver';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';
import { ListeningRoundPanel } from '@/app/pages/chat/call/ListeningRoundPanel';
import { ActivePreRevealSection, PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';

const h = vi.hoisted(() => ({ desktop: { value: false } }));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));

afterEach(() => { cleanup(); h.desktop.value = false; });

const round = (over: Partial<ListeningRound> = {}) =>
  ({ id: 'r1', threadRootId: 'root1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', status: 'active', endedBy: null, speakerSlider: null, listenerSlider: null, ...over }) as ListeningRound;
const check = (over: Partial<ListeningCheck> = {}) =>
  ({ id: 'c1', roundId: 'r1', checkNo: 1, speakerAnswered: true, listenerAnswered: true, speakerRating: 6, listenerRating: 5, revealedAt: 'x', ...over }) as ListeningCheck;
const nameOf = (id: string) => (id === 'u1' ? 'Ada' : 'Ben');

const sliders = (over: Partial<ListeningRound>, onCelebrating = vi.fn()) => (
  <PostRevealLiveSliders round={round(over)} check1={check()} viewerId="u1" nameOf={nameOf} slider={quietSliderSaver()} onCelebrating={onCelebrating} />
);

describe('D53: information at the top, End round alone at the bottom', () => {
  it('the result comes first and the slider right under it', () => {
    render(sliders({ speakerSlider: 6, listenerSlider: 5 }));
    const journey = screen.getByTestId('listening-journey-section');
    const slider = screen.getByTestId('listening-live-sliders');
    expect(journey.compareDocumentPosition(slider) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (let el: HTMLElement | null = journey; el; el = el.parentElement) expect(el.className).not.toContain('mt-auto');
  });

  it('the same button in the same place before 10/10 and at it, filled only at 10/10', () => {
    const panel = (ten: boolean) => (
      <ListeningRoundPanel round={round()} viewerId="u1" liveGame={null} handlers={{ busy: null, onEndOrCancel: vi.fn() }} close={vi.fn()} closeLabel="Close chat"
        body={(onCelebrating) => sliders(ten ? { speakerSlider: 10, listenerSlider: 10 } : { speakerSlider: 6, listenerSlider: 5 }, onCelebrating as never)} />
    );
    const view = render(panel(false));
    const before = within(screen.getByTestId('listening-round-footer')).getByRole('button');
    expect(before.className).not.toContain('bg-blue-600');
    view.rerender(panel(true));
    const at10 = within(screen.getByTestId('listening-round-footer')).getByRole('button');
    expect(at10).toBe(before);
    expect(at10.className).toContain('bg-blue-600');
    expect(within(screen.getByTestId('listening-verified-10')).queryByRole('button', { name: 'End round' })).toBeNull();
  });
});

describe('D54: the number question is compact', () => {
  const rating = (topic: string | null = null) => (
    <ActivePreRevealSection round={round()} check1={check({ speakerAnswered: false, listenerAnswered: false, revealedAt: null })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={topic} />
  );

  it('the shared card\'s padding, shadow and background are gone (a desktop)', () => {
    h.desktop.value = true;
    const { container } = render(rating());
    const card = container.querySelector('.bg-white.rounded-lg')!;
    for (const c of ['!p-0', '!bg-transparent', '!shadow-none']) expect(card.className).toContain(c);
  });

  // D115: on a phone the card is pinned: no card frame of its own; the question and the point scroll, the slider and Submit
  // stand under them.
  it('D115: on a phone the question and the point scroll; the slider and Submit are outside the scrolling part', () => {
    const { container } = render(rating('the point'));
    expect(container.querySelector('.bg-white.rounded-lg')).toBeNull();
    const scroll = screen.getByTestId('rating-card-scroll');
    expect(scroll.className).toContain('overflow-y-auto');
    expect(scroll).toContainElement(screen.getByRole('heading'));
    expect(scroll).toHaveTextContent('the point');
    const submit = screen.getByRole('button', { name: 'Submit' });
    expect(scroll).not.toContainElement(submit);
    expect(scroll).not.toContainElement(screen.getByRole('slider'));
    expect(submit.parentElement!.className).toContain('shrink-0');
  });
});

// D110 replaced the yielding of D19's walk fix: Submit carries no class that takes its fill away later. Whether it shows
// filled is decided when it appears (p1857-round9-one-filled.test.tsx).
describe('D110: the round\'s Submit is the product\'s filled button, with no yield class', () => {
  it('D110: Submit is filled and carries no yield class', () => {
    render(
      <ActivePreRevealSection round={round()} check1={check({ speakerAnswered: false, listenerAnswered: false, revealedAt: null })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={null} />,
    );
    const submit = screen.getByRole('button', { name: 'Submit' });
    expect(submit.classList.contains('bg-blue-600')).toBe(true);
    expect(submit.className).not.toContain('yields');
  });
});
