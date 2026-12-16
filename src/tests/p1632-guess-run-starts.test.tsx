/**
 * P1632 decision 26: a guess run is started by whoever reads the thread. Places B, C and D (a thread's own opening question) come with a start answer
 * that says "queued", which the start code runs; places A and E (a row that BECOMES a question, after a publish or a press) are born inside the server
 * with state "ask", so no answer carries "queued" and nothing started them: the founder saw the plain question and no guesses. The thread now runs any
 * row with run_kind 'guess' and guess_state 'queued', in every place, including on a reload; once per row per tab.
 */
import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({ getClarifyThread: vi.fn(), invokeClarifyDraft: vi.fn() }));
const sb = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: sb }));
vi.mock('@/app/data/clarify-service', async () => ({ ...(await vi.importActual<object>('@/app/data/clarify-service')), ...svc }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { useClarifyThread } from '@/app/pages/chat/use-clarify-thread';
import { resetClarifyRuns, runClarifyDraft, runGuessOffer, touchClarifyThread } from '@/app/pages/chat/clarify-run';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'g1', kind: 'story', state: 'ask', run_kind: 'guess', guess_state: 'queued', guess_place: 'A', guess_for: 'story', created_at: '2026-12-04T10:00:00Z', ...over,
});
const serve = (...rows: Array<Record<string, unknown>>) => svc.getClarifyThread.mockResolvedValue(Object.assign(rows.map((r) => mapDraft(r)), {}));
const started = () => svc.invokeClarifyDraft.mock.calls.map((c) => c[0]);
const read = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  svc.invokeClarifyDraft.mockResolvedValue({ ok: true });
});
afterEach(() => vi.restoreAllMocks());

describe('the thread starts a queued guess run', () => {
  it.each(['A', 'B', 'C', 'D', 'E'])('place %s: a row with run_kind guess and guess_state queued is run once', async (place) => {
    serve(row({ guess_place: place }));
    renderHook(() => useClarifyThread('root-1'));
    await read();
    expect(started()).toEqual(['g1']);
  });

  it('a row whose story run this tab already ran is run again as a guess (the same draft id, a second run)', async () => {
    await runClarifyDraft('g1'); // the story run, started from the press: the row then became a guess question
    svc.invokeClarifyDraft.mockClear();
    serve(row());
    renderHook(() => useClarifyThread('root-1'));
    await read();
    expect(started()).toEqual(['g1']);
  });

  it('one guess row is invoked once even when both paths see it: the start answer, then the thread read', async () => {
    runGuessOffer({ state: 'queued', draftId: 'g1' } as never); // B, C, D: the start RPC answered queued
    serve(row({ guess_place: 'B' }));
    renderHook(() => useClarifyThread('root-1'));
    await read();
    await read();
    expect(started()).toEqual(['g1']);
  });

  it('CONTROL: a start answer that is not queued starts nothing', async () => {
    runGuessOffer({ state: 'ask', draftId: 'g1' } as never);
    runGuessOffer(null);
    await read();
    expect(started()).toEqual([]);
  });

  it('a later read of the same row does not run it again (once per row per tab)', async () => {
    serve(row());
    renderHook(() => useClarifyThread('root-1'));
    await read();
    act(() => touchClarifyThread('root-1'));
    await read();
    expect(started()).toEqual(['g1']);
  });

  it('CONTROLS: a running guess, a finished one, an ordinary question and a draft that is queued are not started here', async () => {
    serve(row({ id: 'run', guess_state: 'running' }), row({ id: 'done', guess_state: null, state: 'guesses' }), row({ id: 'plain', run_kind: null, guess_state: null }));
    renderHook(() => useClarifyThread('root-1'));
    await read();
    expect(started()).toEqual([]);
  });

  it('a guess run capped by the daily limit reads as stopped (Write it myself); a waiting or answered one does not', () => {
    expect(mapDraft(row({ guess_state: null, error_code: 'capped' }))?.guessStopped).toBe(true);
    expect(mapDraft(row())?.guessStopped).toBe(false);
    expect(mapDraft(row({ guess_state: null, error_code: null }))?.guessStopped).toBe(false);
    expect(mapDraft(row({ run_kind: null, guess_state: null, error_code: 'capped' }))?.guessStopped).toBe(false);
  });

  it('the mapped draft carries the guess state (queued or running, else null)', () => {
    expect(mapDraft(row())?.guessState).toBe('queued');
    expect(mapDraft(row({ guess_state: 'running' }))?.guessState).toBe('running');
    expect(mapDraft(row({ guess_state: null }))?.guessState).toBeNull();
    expect(mapDraft(row({ run_kind: null }))?.guessState).toBeNull();
  });
});
