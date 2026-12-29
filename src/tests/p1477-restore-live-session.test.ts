/** P1477: where a reload puts somebody, by who they are and what is left of the session. */
import { describe, expect, it, vi } from 'vitest';
import { restoreLiveSession, storage, STORAGE_KEYS } from '@/lib/live-session-storage';

const getClaritySession = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/api', () => ({ getClaritySession }));

async function restore(row: object, isCreator: boolean) {
  storage!.setItem(STORAGE_KEYS.SESSION_CODE, 'ABCD12');
  storage!.setItem(STORAGE_KEYS.USER_NAME, 'Hana');
  storage!.setItem(STORAGE_KEYS.IS_CREATOR, String(isCreator));
  getClaritySession.mockResolvedValue(row);
  const set = { session: vi.fn(), goLive: vi.fn(), view: vi.fn(), restoring: vi.fn(), ended: vi.fn(), name: vi.fn(), isCreator: vi.fn(), rounds: vi.fn() };
  await restoreLiveSession(false, undefined, set.session, set.name, set.isCreator, set.rounds, set.goLive, set.view, set.restoring, set.ended);
  expect(set.restoring).toHaveBeenCalledWith(false);
  expect(set.name).toHaveBeenCalledWith('Hana');
  // the role and the rounds come back with the session, or not at all
  expect(set.isCreator).toHaveBeenCalledTimes(set.session.mock.calls.length);
  if (set.session.mock.calls.length === 0) expect(set.rounds).not.toHaveBeenCalled();
  return {
    held: set.session.mock.calls.length > 0,
    goesLive: set.goLive.mock.calls.length > 0,
    view: set.view.mock.calls[0]?.[0],
    ended: set.ended.mock.calls.length > 0,
    kept: storage!.getItem(STORAGE_KEYS.SESSION_CODE) !== null,
  };
}

describe('restoreLiveSession', () => {
  it('somebody else is in the session: both go live, through the microphone gate', async () => {
    for (const isCreator of [true, false]) {
      expect(await restore({ joinerName: 'Bob', liveState: {} }, isCreator)).toEqual({ held: true, goesLive: true, view: undefined, ended: false, kept: true });
    }
  });
  it('a host nobody has joined yet: the waiting room', async () => {
    expect(await restore({ joinerName: null, liveState: null }, true)).toEqual({ held: true, goesLive: false, view: 'waiting', ended: false, kept: true });
  });
  it('an ended session: the ended screen, nothing held, also for a host whose guest has left', async () => {
    for (const liveState of [{ sessionEnded: true }, { joinerEnded: true }]) {
      for (const joinerName of ['Bob', null]) {
        expect(await restore({ joinerName, liveState }, true)).toEqual({ held: false, goesLive: false, view: undefined, ended: true, kept: false });
      }
    }
  });
  it('a guest without the seat holds no session', async () => {
    expect(await restore({ joinerName: null, liveState: {} }, false)).toEqual({ held: false, goesLive: false, view: undefined, ended: false, kept: false });
  });
});
