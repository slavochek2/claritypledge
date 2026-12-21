/**
 * P1857 round 4, D53 and D54: in the round panel the information stands at the top with the question under it, End round
 * is alone at the bottom edge in every state, and the number question has no padding of its own.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-types';
import { ListeningRoundPanel } from '@/app/pages/chat/call/ListeningRoundPanel';
import { ActivePreRevealSection, PostRevealLiveSliders } from '@/app/pages/chat/call/ListeningRoundSections';

afterEach(cleanup);

const round = (over: Partial<ListeningRound> = {}) =>
  ({ id: 'r1', threadRootId: 'root1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', status: 'active', endedBy: null, speakerSlider: null, listenerSlider: null, ...over }) as ListeningRound;
const check = (over: Partial<ListeningCheck> = {}) =>
  ({ id: 'c1', roundId: 'r1', checkNo: 1, speakerAnswered: true, listenerAnswered: true, speakerRating: 6, listenerRating: 5, revealedAt: 'x', ...over }) as ListeningCheck;
const nameOf = (id: string) => (id === 'u1' ? 'Ada' : 'Ben');

const sliders = (over: Partial<ListeningRound>, onCelebrating = vi.fn()) => (
  <PostRevealLiveSliders round={round(over)} check1={check()} viewerId="u1" nameOf={nameOf} onQueueSlider={vi.fn()} onCommitSlider={vi.fn()} onCelebrating={onCelebrating} />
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
  it('the shared card\'s padding, shadow and background are gone', () => {
    const { container } = render(
      <ActivePreRevealSection round={round()} check1={check({ speakerAnswered: false, listenerAnswered: false, revealedAt: null })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={null} />,
    );
    const card = container.querySelector('.bg-white.rounded-lg')!;
    for (const c of ['!p-0', '!bg-transparent', '!shadow-none']) expect(card.className).toContain(c);
  });
});

// P1857 round 7's walk (D19): with the host's meeting card up, Submit and Add others were both filled. Submit yields as the
// call's asks and Accept do (index.css, call-ask-yields-light).
describe('D19: the round\'s Submit gives up its fill while a question stands over the call', () => {
  it('Submit carries the yield class', () => {
    render(
      <ActivePreRevealSection round={round()} check1={check({ speakerAnswered: false, listenerAnswered: false, revealedAt: null })} viewerId="u1" busy={null} nameOf={nameOf} onSubmitRating={vi.fn()} topic={null} />,
    );
    expect(screen.getByRole('button', { name: 'Submit' }).className).toContain('call-ask-yields-light');
  });
});
