/**
 * @file p1857-round8-marks-and-notice.test.tsx
 * @description P1857 round 8. D106: every opt-in mark has its icon (check, question mark, X) in the quiet colours, a small
 * picture shows the icon alone; round 11, D121: your own reads its state in the same grey until you have opted in. D107: the request notice reads
 * "See the point" / "See the story", then "Show less". D108: not opted in, its filled button reads "Review principle", with
 * no explaining line, and the yes on the principle it opens accepts the request.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/pages/chat/call/use-topic-preview', () => ({ useTopicPreview: () => null }));
vi.mock('@/app/pages/chat/call/RoundTopic', () => ({ RoundTopicCard: () => <div data-testid="topic-card" /> }));

import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ListeningRound } from '@/app/data/call-listening-game';

afterEach(cleanup);

const icons = (el: Element) => [...el.querySelectorAll('svg')].map((s) => [...s.classList].find((c) => c.startsWith('lucide-')));
const ICON = { in: 'lucide-check', undecided: 'lucide-circle-help', out: 'lucide-x' } as const;
const WORD = { in: LISTENING_GAME_UI.optedInMark, undecided: LISTENING_GAME_UI.undecidedMark, out: LISTENING_GAME_UI.optedOutMark };
const STATES = ['in', 'undecided', 'out'] as const;

describe('D106: every mark has its icon', () => {
  it('someone else: icon before the word, quiet, not a button', () => {
    for (const s of STATES) {
      render(<OptInMark optedIn={s === 'in'} state={s} onClick={null} />);
      const mark = screen.getByTestId(s === 'in' ? 'tile-opted-in' : 'tile-opt-in-word');
      expect(icons(mark)).toEqual([ICON[s]]);
      expect(mark).toHaveTextContent(WORD[s]);
      expect(mark.innerHTML).not.toMatch(/red|amber|yellow/);
      expect(screen.queryByRole('button')).toBeNull();
      cleanup();
    }
  });

  it('a small picture shows the icon alone for all three, with the word as its label and title', () => {
    for (const s of STATES) {
      render(<OptInMark optedIn={s === 'in'} state={s} small onClick={null} />);
      const mark = screen.getByRole('img', { name: WORD[s] });
      expect(mark).toHaveAttribute('title', WORD[s]);
      expect(mark.textContent).toBe('');
      expect(icons(mark)).toEqual([ICON[s]]);
      cleanup();
    }
  });

  it('a phone\'s pair in a round: opted in is the check alone; the others keep their word, with the icon', () => {
    for (const s of STATES) {
      render(<OptInMark optedIn={s === 'in'} state={s} checkOnly onClick={null} />);
      const mark = screen.getByRole('img', { name: WORD[s] });
      expect(mark.textContent).toBe(s === 'in' ? '' : WORD[s]);
      expect(icons(mark)).toEqual([ICON[s]]);
      cleanup();
    }
  });

  it('D121: your own reads its state with its icon, in everyone\'s grey until opted in; each opens the principle', () => {
    for (const s of STATES) {
      for (const small of [false, true]) {
        const open = vi.fn();
        render(<OptInMark optedIn={s === 'in'} state={s} small={small} onClick={open} />);
        const button = screen.getByTestId('tile-review-principle');
        expect(button.textContent).toBe(s === 'in' ? (small ? '' : WORD.in) : WORD[s]);
        expect(icons(button)).toEqual([ICON[s]]);
        expect(button.className).toContain('after:-inset-3');
        if (s !== 'in') {
          expect(button.innerHTML).not.toMatch(/blue|red/);
          expect(button.firstElementChild!.className).toContain('text-neutral-300');
          expect(button.getAttribute('aria-label')!.startsWith(WORD[s])).toBe(true);
        }
        fireEvent.click(button);
        expect(open).toHaveBeenCalledTimes(1);
        cleanup();
      }
    }
  });
});

const round = (over: Partial<ListeningRound> = {}) => ({ id: 'r1', speakerId: 'u2', partnerId: 'u1', pointId: null, storyId: null, status: 'pending', ...over }) as ListeningRound;
const notice = (r: ListeningRound, selfOptedIn = true) => render(
  <RequestNotice round={r} userId="u1" game={{
    listening: { busyAction: null, selfOptedIn, rosterLoaded: true },
    authorNames: { u2: 'Ben Okri' },
    ask: { acceptRequest: vi.fn(), declineRequest: vi.fn() },
  } as never} />,
);

describe('D106: your own mark in a phone\'s strip', () => {
  it('a picture too narrow for the word drops it and keeps the icon and the full label; a large picture never does', () => {
    const { rerender } = render(<OptInMark optedIn={false} state="undecided" small onClick={() => {}} />);
    const word = () => screen.getByText(LISTENING_GAME_UI.undecidedMark);
    expect(word().className).toContain('[@container(max-width:62px)]:hidden');
    expect(screen.getByTestId('tile-review-principle').getAttribute('aria-label')).toContain(LISTENING_GAME_UI.undecidedMark);
    rerender(<OptInMark optedIn={false} state="undecided" onClick={() => {}} />);
    expect(word().className).not.toContain('hidden');
  });
});

describe('D107: the request notice says what it opens', () => {
  it('"See the point" or "See the story" as one control, then "Show less"', () => {
    for (const [r, word] of [[round({ pointId: 'p1' }), 'See the point'], [round({ storyId: 's1' }), 'See the story']] as const) {
      notice(r);
      const control = screen.getByTestId('request-topic');
      expect(control.textContent).toBe(word);
      expect(control.querySelector('.lucide-chevron-down')).not.toBeNull();
      fireEvent.click(control);
      expect(control.textContent).toBe('Show less');
      fireEvent.click(control);
      expect(control.textContent).toBe(word);
      cleanup();
    }
  });
});

describe('D108: the filled button says what the press does', () => {
  it('not opted in: "Review principle", no explaining line', () => {
    notice(round(), false);
    expect(screen.getByTestId('listening-accept').textContent).toBe(LISTENING_GAME_UI.reviewPrinciple);
    expect(screen.queryByTestId('listening-accept-order')).toBeNull();
    expect(screen.getByTestId('listening-request-notice')).not.toHaveTextContent('Accept');
  });

  it('opted in: "Accept"', () => {
    notice(round(), true);
    expect(screen.getByTestId('listening-accept').textContent).toBe(LISTENING_GAME_UI.accept);
  });

  it('the press opens the principle and accepts nothing; the yes there accepts, so the round starts', async () => {
    const listening = {
      openRound: round(), selfOptedIn: false, rosterLoaded: true,
      accept: vi.fn().mockResolvedValue(true), decline: vi.fn(), setOptInChoice: vi.fn().mockResolvedValue(true),
    };
    const setPrincipleOpen = vi.fn();
    const hook = renderHook(({ principleOpen }) => useRoomAsk({
      listening: listening as never, userId: 'u1', participantIds: ['u1', 'u2'], authorNames: {}, principleOpen, setPrincipleOpen,
    }), { initialProps: { principleOpen: false } });
    act(() => hook.result.current.acceptRequest());
    expect(setPrincipleOpen).toHaveBeenCalledWith(true);
    expect(listening.accept).not.toHaveBeenCalled();
    hook.rerender({ principleOpen: true });
    await act(async () => { await hook.result.current.choosePrinciple(true); });
    expect(listening.setOptInChoice).toHaveBeenCalledWith(true);
    expect(listening.accept).toHaveBeenCalledWith('r1');
  });
});
