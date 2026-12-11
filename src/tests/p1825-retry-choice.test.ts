/**
 * @file p1825-retry-choice.test.ts
 * @description P1825: a failed join is retried with the mic and camera choices it joined with, only right after a failure in the
 * same chat; any other start uses what it was given.
 */
import { describe, expect, it } from 'vitest';
import { withLastChoice, type LastJoinChoice } from '@/lib/calls/call-config';

const joined = (): { current: LastJoinChoice | null } => {
  const last: { current: LastJoinChoice | null } = { current: null };
  withLastChoice(last, 'c1', { muted: true, camera: true }, 'idle'); // the guest's first start
  return last;
};

describe('P1825 withLastChoice', () => {
  it('a start with no options right after a failure reuses the choices of the last start', () => {
    expect(withLastChoice(joined(), 'c1', undefined, 'failed')).toEqual({ muted: true, camera: true });
  });

  it('a start with no options when nothing failed uses none', () => {
    expect(withLastChoice(joined(), 'c1', undefined, 'idle')).toBeUndefined();
  });

  it('a failure in another chat never lends its choices', () => {
    expect(withLastChoice(joined(), 'c2', undefined, 'failed')).toBeUndefined();
  });

  it('explicit options always win, failed or not', () => {
    const own = { muted: false, camera: false };
    expect(withLastChoice(joined(), 'c1', own, 'failed')).toBe(own);
    expect(withLastChoice(joined(), 'c1', own, 'idle')).toBe(own);
  });

  it('records what each start joined with, so a second retry keeps the same choices', () => {
    const last = joined();
    expect(withLastChoice(last, 'c1', undefined, 'failed')).toEqual({ muted: true, camera: true });
    expect(withLastChoice(last, 'c1', undefined, 'failed')).toEqual({ muted: true, camera: true });
  });
});
