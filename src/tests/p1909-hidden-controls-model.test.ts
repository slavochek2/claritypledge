/**
 * P1909: when a phone's call offers to hide its controls (hidden-controls-model.ts), each condition alone. The browser tests
 * check the same on the screen, where the choice before a request also stands in an open panel, so two rules hold there.
 */
import { describe, expect, it } from 'vitest';
import { mayHide, mayStayHidden, type CallNow } from '@/app/components/calls/room/hidden-controls-model';

const CALM = {
  ctx: { call: { status: 'in-call', tiles: [] }, live: null, recording: undefined },
  model: { mode: 'direct', message: null },
  game: { listening: { openRound: null, drafting: false }, over: null, principleOpen: false },
  userId: 'me', onPhone: true, panelOpen: false, choiceShown: false, waiting: false,
} as unknown as CallNow;

type Change = { [K in keyof CallNow]?: unknown };
const now = (change: Change) => ({ ...CALM, ...change }) as CallNow;
const game = (listening: object, rest: object = {}) => ({ ...CALM.game, ...rest, listening: { ...CALM.game.listening, ...listening } });
const call = (status: string) => ({ ...CALM.ctx, call: { ...CALM.ctx.call, status } });

describe('P1909 mayHide', () => {
  it('a calm call on a phone, of two or a group', () => {
    expect(mayHide(CALM)).toBe(true);
    expect(mayHide(now({ model: { mode: 'group', message: null } }))).toBe(true);
  });

  it.each<[string, Change]>([
    ['not a phone', { onPhone: false }],
    ['a request or a round of anyone', { game: game({ openRound: { id: 'r' } }) }],
    ['a point is being chosen, whatever panel is open', { game: game({ drafting: true }) }],
    ['the choice before a request', { choiceShown: true }],
    ['a finished round still on screen', { game: game({}, { over: { round: {}, close: () => undefined } }) }],
    ['the principle', { game: game({}, { principleOpen: true }) }],
    ['a panel', { panelOpen: true }],
    ['someone waits to be let in', { waiting: true }],
    ['another call rings', { ctx: { ...CALM.ctx, direct: { incoming: {} } } }],
    ['reconnecting', { ctx: call('reconnecting') }],
    ['connecting', { ctx: call('connecting') }],
    ['leaving', { ctx: call('leaving') }],
    ['ringing', { model: { mode: 'outgoing', message: null } }],
    ['left', { model: { mode: 'left', message: null } }],
  ])('not while: %s', (_, change) => {
    expect(mayHide(now(change))).toBe(false);
  });
});

describe('P1957 mayStayHidden: only what asks you something brings the controls back', () => {
  it.each<[string, Change]>([
    ['a calm call', {}],
    ['reconnecting', { ctx: call('reconnecting') }],
    ['reconnecting, the other person not back yet', { ctx: call('reconnecting'), model: { mode: 'connecting', message: null } }],
    ['a round of two others', { game: game({ openRound: { speakerId: 'a', listenerId: 'b' } }) }],
  ])('stays: %s', (_, change) => { expect(mayStayHidden(now(change))).toBe(true); });

  it.each<[string, Change]>([
    ['not a phone', { onPhone: false }],
    ['a request to you', { game: game({ openRound: { speakerId: 'a', listenerId: 'me' } }) }],
    ['your own round', { game: game({ openRound: { speakerId: 'me', listenerId: 'b' } }) }],
    ['the choice before a request', { choiceShown: true }],
    ['a finished round still on screen', { game: game({}, { over: { round: {}, close: () => undefined } }) }],
    ['someone waits to be let in', { waiting: true }],
    ['another call rings', { ctx: { ...CALM.ctx, direct: { incoming: {} } } }],
    ['a panel', { panelOpen: true }],
    ['leaving', { ctx: call('leaving') }],
    ['the call failed', { ctx: call('failed') }],
  ])('ends: %s', (_, change) => { expect(mayStayHidden(now(change))).toBe(false); });
});
