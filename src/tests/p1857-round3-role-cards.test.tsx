/**
 * P1857 round 3 D41, replaced by round 4 D51, D52, D56 and D50: one card per role, identical for everyone who sees it
 * (words, form, size, place); the job in white on the card's own colour; no card while a request only waits; the pair
 * laid out large only once it is accepted; a camera that is off shows the person, not a wave. /game's printed card is
 * unchanged (p1706-role-cards stays untouched).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-types';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { CallRoleCard } from '@/app/components/calls/call-role-card';
import { buildTileListeningProps, callRoleCardSide, pinnedPairIds, roundPairIds, tileCardSide } from '@/app/components/calls/call-stage-listening';
import { CallTileView } from '@/app/components/calls/call-tile';

afterEach(cleanup);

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
    render(<CallRoleCard side={listener} />);
    const card = screen.getByTestId('role-card-listener');
    expect(card).toHaveTextContent('LISTENER');
    for (const line of listener.job) expect(screen.getByTestId('role-card-job')).toHaveTextContent(line);
    expect(card.style.backgroundColor).not.toBe('');
    expect(card.className).toContain('text-white');
    expect(card.innerHTML).not.toMatch(/i am|your job|bg-white/i);
  });
  it('a phone row or picture too small for the job shows the role alone on both cards', () => {
    for (const side of [speaker, listener]) {
      const { unmount } = render(<CallRoleCard side={side} fit />);
      expect(screen.getByTestId('tile-role-only').textContent).toBe(side.role);
      unmount();
    }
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
  it('both cards of a pair use the same size rule; the corner card stays a third of the picture at most', () => {
    render(<>{view('u1', 'u1', round())}{view('u2', 'u1', round())}</>);
    const [a, b] = screen.getAllByTestId('tile-role-card');
    expect(a!.className).toBe(b!.className);
    expect(a!.className).toContain('max-h-[33%]');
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
  it('the pair is pinned only once the request is accepted, on a phone and a desktop', () => {
    for (const viewer of ['u1', 'u2', 'u3']) {
      for (const desktop of [true, false]) expect(pinnedPairIds(pending(), viewer, desktop)).toBeUndefined();
    }
    expect(roundPairIds(pending())).toBeUndefined();
    expect(pinnedPairIds(round(), 'u3', false)).toEqual(['u1', 'u2']);
    expect(pinnedPairIds(round(), 'u1', true)).toEqual(['u1', 'u2']);
    expect(pinnedPairIds(round(), 'u2', true)).toEqual(['u1', 'u2']);
    expect(pinnedPairIds(round(), 'u3', true)).toBeUndefined();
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
