/**
 * P1857 round 3, D41 (founder: "We have two cards, so we just highlight your job on the other person's card. They don't
 * need to say I am, this is confusing. On my card I see I am…"): the call tiles' card variant. /game's printed card is
 * unchanged (p1706-role-cards stays untouched).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-types';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { CallRoleCard } from '@/app/components/calls/call-role-card';
import { buildTileListeningProps, callRoleCardSide, cardViewer } from '@/app/components/calls/call-stage-listening';
import { CallTileView } from '@/app/components/calls/call-tile';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

afterEach(cleanup);

const round = (over: Partial<ListeningRound> = {}) =>
  ({ id: 'r1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', status: 'active', ...over }) as ListeningRound;
const speaker = callRoleCardSide('speaker');
const listener = callRoleCardSide('listener');

describe('D41: who reads a card', () => {
  it('the wearer reads their own; the other one in the round reads the job; anyone else watches', () => {
    expect(cardViewer(round(), 'u1', 'u1')).toBe('mine');
    expect(cardViewer(round(), 'u1', 'u2')).toBe('theirs');
    expect(cardViewer(round(), 'u2', 'u1')).toBe('theirs');
    expect(cardViewer(round(), 'u1', 'u3')).toBe('watcher');
    expect(cardViewer(null, 'u1', 'u3')).toBe('watcher');
  });
  it('while a request waits, the person asked reads the job on the asker\'s card', () => {
    expect(cardViewer(round({ status: 'pending', listenerId: null as never }), 'u1', 'u2')).toBe('theirs');
    expect(cardViewer(round({ status: 'pending', listenerId: null as never }), 'u1', 'u3')).toBe('watcher');
  });
});

describe('D41: what each card says', () => {
  it('the other person\'s card: their role and "Your job:" with your job, highlighted; never "I am"', () => {
    render(<CallRoleCard side={listener} viewer="theirs" />);
    const card = screen.getByTestId('role-card-listener');
    expect(card).toHaveTextContent('LISTENER');
    const job = within(card).getByTestId('role-card-your-job');
    expect(job).toHaveTextContent(LISTENING_GAME_UI.cardYourJob);
    for (const line of listener.job) expect(job).toHaveTextContent(line);
    expect(job.className).toContain('bg-white');
    expect(card.textContent).not.toMatch(/i am/i);
  });
  it('your own card: "I am" and your role, with no job', () => {
    render(<CallRoleCard side={speaker} viewer="mine" />);
    const card = screen.getByTestId('role-card-speaker');
    expect(card).toHaveTextContent(/I am\s*SPEAKER/);
    expect(within(card).queryByTestId('role-card-your-job')).toBeNull();
    for (const line of speaker.job) expect(card).not.toHaveTextContent(line);
  });
  it('someone watching: the role alone', () => {
    render(<CallRoleCard side={speaker} viewer="watcher" />);
    const card = screen.getByTestId('role-card-speaker');
    expect(card.textContent).toBe('SPEAKER');
  });
  it('a phone row too low for the job falls back to the same words: the role alone on theirs, "I am" on yours', () => {
    const view = render(<CallRoleCard side={listener} viewer="theirs" fit />);
    expect(screen.getByTestId('tile-role-only').textContent).toBe('LISTENER');
    view.unmount();
    render(<CallRoleCard side={speaker} viewer="mine" fit />);
    expect(screen.getByTestId('role-card-speaker')).toHaveTextContent(/I am\s*SPEAKER/);
  });
});

describe('D41: the desktop tile wears the variant', () => {
  const game = { enabled: true, rosterLoaded: true, optedInIds: new Set(['u1', 'u2']), openRound: round(), activeRound: round(), ringingUserId: null } as unknown as ListeningGameState;
  const tile = (identity: string, isLocal: boolean) => ({ identity, name: identity === 'u1' ? 'Ada' : 'Ben', isLocal, isSpeaking: false, micMuted: false, video: null, quality: 'good' }) as never;
  it('as the Speaker: the Listener\'s picture shows your job; yours says "I am Speaker"', () => {
    render(<>
      <CallTileView tile={tile('u2', false)} speakingLabel="Speaking" mutedLabel="Muted" listening={buildTileListeningProps('u2', game, 'u1')} />
      <CallTileView tile={tile('u1', true)} speakingLabel="Speaking" mutedLabel="Muted" listening={buildTileListeningProps('u1', game, 'u1')} />
    </>);
    const [theirs, mine] = screen.getAllByTestId('tile-role-card');
    expect(within(theirs!).getByTestId('role-card-your-job')).toHaveTextContent(listener.job[0]!);
    expect(mine).toHaveTextContent(/I am\s*SPEAKER/);
  });
  it('the other card may take up to a third of the picture\'s height, from its corner (class-level: jsdom cannot lay out)', () => {
    render(<CallTileView tile={tile('u2', false)} speakingLabel="Speaking" mutedLabel="Muted" listening={buildTileListeningProps('u2', game, 'u1')} />);
    expect(screen.getByTestId('tile-role-card').className).toContain('max-h-[33%]');
  });
});
