/**
 * P1857 round 3 D41, replaced by round 4 D51, D52, D56 and D50: one card per role, identical for everyone who sees it
 * (words, form, size, place); the job in white on the card's own colour; no card while a request only waits; the pair
 * laid out large only once it is accepted; a camera that is off shows the person, not a wave. /game's printed card is
 * unchanged (p1706-role-cards stays untouched).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-types';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { CallRoleCard } from '@/app/components/calls/call-role-card';
import { buildTileListeningProps, callRoleCardSide, pinnedPairIds, roundPairIds, tileCardSide } from '@/app/components/calls/call-stage-listening';
import { CallTileView } from '@/app/components/calls/call-tile';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const ROLE_IDS = ['speaker', 'listener'] as const;
// D62: the text is measured. jsdom has no layout, so the measuring reads these stand-ins: the room, and the height the
// off-screen words take (`words`). The words fit where `words` is no taller than the room allows.
const layout = (room: { width: number; height: number }, words: number) => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(room.width);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(room.height);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(room.width);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(words);
};

const round = (over: Partial<ListeningRound> = {}) =>
  ({ id: 'r1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', status: 'active', ...over }) as ListeningRound;
const pending = () => round({ status: 'pending', listenerId: null as never });
const speaker = callRoleCardSide('speaker');
const listener = callRoleCardSide('listener');
const game = (r: ListeningRound | null) => ({ enabled: true, rosterLoaded: true, optedInIds: new Set(['u1', 'u2']), openRound: r, activeRound: r, ringingUserId: null }) as unknown as ListeningGameState;
const tile = (identity: string, over: Record<string, unknown> = {}) => ({ identity, name: identity === 'u1' ? 'Ada Lovelace' : 'Ben', isLocal: false, isSpeaking: false, micMuted: false, video: null, quality: 'good', ...over }) as never;
const view = (identity: string, viewer: string, r: ListeningRound | null, extra: Record<string, unknown> = {}) =>
  <CallTileView tile={tile(identity)} speakingLabel="Speaking" mutedLabel="Muted" listening={buildTileListeningProps(identity, game(r), viewer)} {...extra} />;

describe('P1857 D51: the words', () => {
  it('each role shows its own job, verbatim', () => {
    expect(listener.job).toEqual(['Explain back what they mean.', 'Ask open questions.']);
    expect(speaker.job).toEqual(["Share what's missing.", 'Ask questions to test understanding.']);
  });
  it('the card names the role, then its job, in white on the role colour: no "I am", no "Your job", no white panel', () => {
    render(<CallRoleCard side={listener} place="beside" />);
    const card = screen.getByTestId('role-card-listener');
    expect(card).toHaveTextContent('LISTENER');
    for (const line of listener.job) expect(screen.getByTestId('role-card-job')).toHaveTextContent(line);
    expect(card.style.backgroundColor).not.toBe('');
    expect(card.className).toContain('text-white');
    expect(card.innerHTML).not.toMatch(/i am|your job|bg-white/i);
  });
  it('D62: a phone row or picture too small for the job shows the role alone on both cards', () => {
    layout({ width: 120, height: 40 }, 80);
    for (const side of [speaker, listener]) {
      const { unmount } = render(<CallRoleCard side={side} place="beside" />);
      expect(screen.getByTestId('tile-role-only').textContent).toBe(side.role);
      expect(screen.queryByTestId('role-card-job')).toBeNull();
      unmount();
    }
  });
  it('D62: a room the job fits in shows the job, at the largest size (20 px), the same on both cards', () => {
    layout({ width: 400, height: 300 }, 40);
    const sizes = ROLE_IDS.map((side) => {
      const { unmount } = render(<CallRoleCard side={callRoleCardSide(side)} place="beside" />);
      const full = screen.getByTestId('role-card-full');
      const size = full.style.fontSize;
      expect(screen.getByTestId('role-card-job')).toBeInTheDocument();
      unmount();
      return size;
    });
    expect(sizes).toEqual(['20px', '20px']);
  });
});

describe('P1857 D51: identical for everyone', () => {
  it('the wearer, the other person and a watcher read the same card markup', () => {
    const html = (viewer: string) => {
      const { unmount } = render(view('u2', viewer, round()));
      const out = screen.getByTestId('tile-role-card').innerHTML;
      unmount();
      return out;
    };
    const mine = html('u2');
    expect(html('u1')).toBe(mine);
    expect(html('u3')).toBe(mine);
    expect(mine).toContain('LISTENER');
  });
  it('D62: both cards of a pair use the same size rule; the corner card is at most 56% wide, and never taller than a third of the picture', () => {
    // Picture 400 x 300: a third is 99 px. Words 60 px tall fit, so both cards show the job, at one size.
    layout({ width: 400, height: 300 }, 60);
    const { unmount } = render(<>{view('u1', 'u1', round())}{view('u2', 'u1', round())}</>);
    const [a, b] = screen.getAllByTestId('tile-role-card');
    expect(a!.className).toBe(b!.className);
    expect(a!.className).toContain('max-w-[56%]');
    const [fa, fb] = screen.getAllByTestId('role-card-full');
    expect(fa!.style.fontSize).toBe(fb!.style.fontSize);
    unmount();
    // D86: the corner cards are laid out from measured words, not a probe. A picture 90 px high allows 29 px: the job cannot
    // stand there, so both cards show the role alone (never over the picture's centre).
    vi.restoreAllMocks();
    layout({ width: 400, height: 90 }, 60);
    render(<>{view('u1', 'u1', round())}{view('u2', 'u1', round())}</>);
    expect(screen.getAllByTestId('tile-role-only').map((e) => e.textContent)).toEqual(['SPEAKER', 'LISTENER']);
  });
});

describe('P1857 D56: nothing until the yes', () => {
  it('no card on anyone while the request waits; both once it is active', () => {
    expect(tileCardSide(pending(), 'u1')).toBeNull();
    expect(tileCardSide(pending(), 'u2')).toBeNull();
    expect(tileCardSide(round(), 'u1')).toBe('speaker');
    expect(tileCardSide(round(), 'u2')).toBe('listener');
    render(view('u1', 'u2', pending()));
    expect(screen.queryByTestId('tile-role-card')).toBeNull();
  });
  // Round 7, D100: once accepted the pair is pinned for everyone, a desktop watcher included (it was nobody's on a
  // watcher's desktop, D39).
  it('the pair is pinned only once the request is accepted, then for everyone', () => {
    expect(pinnedPairIds(pending())).toBeUndefined();
    expect(roundPairIds(pending())).toBeUndefined();
    expect(pinnedPairIds(round())).toEqual(['u1', 'u2']);
    // The case D100 changed: a watcher (u3) on a desktop. Asked as the round-3 rule asked it (viewer, desktop), so a rule
    // that still leaves a desktop watcher's pictures alone fails here.
    const asked = pinnedPairIds as unknown as (r: ReturnType<typeof round>, viewer: string, desktop: boolean) => string[] | undefined;
    expect(asked(round(), 'u3', true)).toEqual(['u1', 'u2']);
  });
});

describe('P1857 D50: a camera that is off shows the person', () => {
  it('initials in the middle, no sound wave', () => {
    render(view('u1', 'u2', null, { }));
    expect(screen.getByTestId('tile-avatar')).toHaveTextContent('AL');
    expect(screen.queryByTestId('tile-voice-wave')).toBeNull();
  });
  it('the photo and pledge state when the author is known', () => {
    render(view('u1', 'u2', null, { author: { id: 'u1', name: 'Ada Lovelace', slug: null, avatarUrl: 'https://example.com/ada.png', avatarColor: '#123456', hasPledged: true } }));
    expect(screen.getByTestId('tile-avatar').querySelector('img')?.getAttribute('src')).toBe('https://example.com/ada.png');
  });
  it('the ring is the speaking signal on the picture', () => {
    render(<CallTileView tile={tile('u1', { isSpeaking: true })} speakingLabel="Speaking" mutedLabel="Muted" />);
    expect(screen.getByTestId('call-tile').className).toContain('ring-white');
  });
});
