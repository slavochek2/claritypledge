/**
 * P1965, P1587: the question's own code is not part of the app's first download. It loads once the page is quiet; when that
 * failed for good, the start of a call asks for it again, so nobody waits alone in a meeting without the question.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { CallStatus } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';
import { fakeCall } from './helpers/p1711-call-fakes';

let works = true;
const downloads = vi.fn();
/** The clock is a stand-in, the import is not: after each step it gets the time it needs. */
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); await vi.dynamicImportSettled(); await vi.advanceTimersByTimeAsync(0); });
const minutes = async (n: number) => { for (let i = 0; i < n * 6; i++) await advance(10_000); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules(); // a module that loaded once stays loaded
  downloads.mockClear();
  vi.doMock('@/app/components/calls/AloneCheckDialog', async () => {
    downloads();
    if (!works) throw new Error('no connection');
    return { AloneCheckDialog: ({ conversationId }: { conversationId: string }) => <p>watching {conversationId}</p> };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function open(status: CallStatus) {
  const { DeferredAloneCheck } = await import('@/app/components/calls/DeferredAloneCheck');
  const el = (s: CallStatus) => <DeferredAloneCheck call={fakeCall({ status: s } as Partial<UseCall>)} conversationId="c1" onLeave={async () => {}} />;
  const view = render(el(status));
  return (s: CallStatus) => view.rerender(el(s));
}
const watching = () => screen.queryByText('watching c1') !== null;

it('loads by itself soon after the app opens, before any call', async () => {
  works = true;
  await open('idle');
  expect(downloads).not.toHaveBeenCalled(); // not with the opening itself
  await advance(3000);
  expect(watching()).toBe(true);
});

it('every try after the opening failed: being in a call later asks for it again at once', async () => {
  works = false;
  const see = await open('idle');
  await minutes(5);
  const before = downloads.mock.calls.length;
  expect(before).toBeGreaterThan(1);
  await minutes(5);
  expect(downloads.mock.calls.length).toBe(before); // it gave up
  see('joining'); // may last long, in a waiting room
  await minutes(2);
  works = true;
  see('in-call');
  await advance(0);
  expect(watching()).toBe(true);
});
