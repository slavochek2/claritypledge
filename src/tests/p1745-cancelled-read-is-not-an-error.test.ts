/** P1745: a canvas read its caller cancelled throws, and is not logged as a database error; a real error still is. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as unknown }, signals: [] as AbortSignal[], log: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const ask: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(h.answer).then(ok) };
  for (const step of ['select', 'eq', 'in', 'order', 'limit', 'maybeSingle']) ask[step] = () => ask;
  ask.abortSignal = (s: AbortSignal) => { h.signals.push(s); return ask; };
  return { supabase: { from: () => ask } };
});
vi.mock('@/app/data/db-error-logger', async (orig) => ({
  ...(await orig<object>()),
  throwDbError: (context: string) => { h.log(context); throw new Error(context); },
}));

import { getCanvasDraftByThread, getLastDoneCanvasDraftRunAt, getLatestCanvasRun } from '@/app/data/canvas-draft-service';

beforeEach(() => { h.signals = []; h.log.mockClear(); });

describe.each([['getCanvasDraftByThread', getCanvasDraftByThread], ['getLatestCanvasRun', getLatestCanvasRun], ['getLastDoneCanvasDraftRunAt', getLastDoneCanvasDraftRunAt]] as const)('%s', (name, read) => {
  it('cancelled: throws, logs nothing, and the request carried the signal', async () => {
    const cancel = new AbortController();
    cancel.abort();
    h.answer = { data: null, error: { message: 'AbortError: signal is aborted without reason', code: '' } };
    await expect(read('x', cancel.signal)).rejects.toThrow('cancelled');
    expect(h.log).not.toHaveBeenCalled();
    expect(h.signals).toEqual([cancel.signal]);
  });
  it('a real error is logged, with or without a signal', async () => {
    h.answer = { data: null, error: { message: 'boom', code: '42501' } };
    await expect(read('x', new AbortController().signal)).rejects.toThrow(name);
    await expect(read('x')).rejects.toThrow(name);
    expect(h.log).toHaveBeenCalledTimes(2);
  });
});
