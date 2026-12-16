/**
 * P1632 (e2e smoke, 2026-12-08): a Publish tapped right after Agree reached the server before the Agree was saved, and the server refused it
 * ("Set your position first"), about half the e2e runs. Publish now waits for that point's position save before it sends.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(toast, { error: toast }) }));

import { ClarifyPublishButton } from '@/app/pages/chat/ClarifyPublishButton';
import { setHasPosition } from '@/app/pages/chat/clarify-position-store';
import { positionWritesSettled, trackPositionWrite } from '@/app/pages/chat/clarify-position-writes';

const PUBLISHED = { data: { status: 'published', message_id: 'm', conversation_id: 'c', thread_root_id: null }, error: null };
beforeEach(() => { rpc.mockReset(); toast.mockReset(); rpc.mockResolvedValue(PUBLISHED); });
afterEach(cleanup);

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const mount = (pointId: string) => render(<ClarifyPublishButton id="d1" pointId={pointId} serverHasPosition={false} visibility="private" publicWarning={false} />);
const press = () => fireEvent.click(screen.getByTestId('clarify-publish-d1'));

describe('Publish waits for the position save', () => {
  it('a Publish tapped while the Agree is still saving is sent only after the save answers', async () => {
    const write = deferred();
    act(() => { setHasPosition('pa', true); });
    trackPositionWrite('pa', write.promise);
    mount('pa');
    press();
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    await act(async () => { write.resolve(); await write.promise; });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(toast).not.toHaveBeenCalled();
  });
  // round 53 (Gemini): a check after the wait cannot see a failed save (the card reports it only after React renders), so it was removed:
  // the server answers, as before
  it('a save that fails still lets Publish ask the server (the server says what is missing)', async () => {
    const write = deferred();
    act(() => { setHasPosition('pb', true); });
    trackPositionWrite('pb', write.promise);
    mount('pb');
    press();
    await act(async () => { write.reject(new Error('net')); await write.promise.catch(() => undefined); });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });
  // round 52 (Gemini, GLM HIGH): Agree, Publish, then Disagree while Publish waits: the later save is waited for too
  it('a save started while Publish waits is waited for as well', async () => {
    const first = deferred();
    const second = deferred();
    act(() => { setHasPosition('pe', true); });
    trackPositionWrite('pe', first.promise);
    mount('pe');
    press();
    trackPositionWrite('pe', second.promise);
    await act(async () => { first.resolve(); await first.promise; });
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    await act(async () => { second.resolve(); await second.promise; });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });
  // round 52 (GLM): a save that never answers cannot hold Publish forever; after the cap the server decides
  it('the wait ends at its cap even if a save never answers', async () => {
    trackPositionWrite('pf', new Promise(() => undefined));
    const wait = positionWritesSettled('pf', 30);
    expect(wait).not.toBeNull();
    await expect(wait).resolves.toBeUndefined();
  });
  it('CONTROL: with no save in flight, Publish is sent at once', async () => {
    act(() => { setHasPosition('pc', true); });
    mount('pc');
    press();
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });
  it('a save for another point does not hold this Publish', async () => {
    trackPositionWrite('other', deferred().promise);
    act(() => { setHasPosition('pd', true); });
    mount('pd');
    press();
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });
});
