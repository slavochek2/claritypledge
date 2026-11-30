/**
 * @file p1711-call-clarify-keeps-page.test.tsx
 * @description P1711 (founder UAT, 2026-11-28, two screenshots: "sometimes when I click on clarify in the top transcript
 * banner ... I leave the video call"). The banner's Clarify always opened the call's chat page, and any page change shrinks
 * the call. Pressed in the open call screen on a wide window, it now keeps the page the screen is over, so the call stays up
 * and its side panel shows the Mirror. On a phone, or with the screen minimised, it opens the chat's page as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const h = vi.hoisted(() => ({ screenOpen: true, desktop: true }));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({
    phase: 'capturing', roomId: 'r1', conversationId: 'c1', open: vi.fn(), endMyCapture: vi.fn(),
    manualPaused: false, pauseMine: vi.fn(), resumeMine: vi.fn(), subscribeLevel: () => () => {}, inputSilent: false,
    micLost: false, micSwitched: false, stopping: false, pausedByLiveRecord: false, reconnectMic: vi.fn(),
  }),
}));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: false }) }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => ({ screenOpen: h.screenOpen }),
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop,
}));
vi.mock('@/app/data/clarify-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/clarify-service')>()),
  startRecordingClarify: () => Promise.resolve({ status: 'started', threadRootId: 't1' }),
  startClarifyChat: () => Promise.resolve({ status: 'started', threadRootId: 't2' }),
  getClarifyAvailability: () => Promise.resolve(null),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { RoomCaptureBar } from '@/app/components/session/room-capture-bar';
import { seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useClarifyChat } from '@/app/pages/chat/use-clarify-chat';
import { pressClarify } from '@/app/pages/chat/clarify-press';
import type { Location, NavigateFunction } from 'react-router-dom';

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}
const pressAt = async (at: string) => {
  render(<MemoryRouter initialEntries={[at]}><Where /><RoomCaptureBar /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Clarify' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('clarify=t1'));
  return screen.getByTestId('where').textContent;
};

beforeEach(() => {
  h.screenOpen = true;
  h.desktop = true;
  seedClarifyAvailability(true);
});

describe('P1711: Clarify on the banner in the call keeps the call up', () => {
  it('desktop, call screen open over the chats list: the page stays the chats list', async () => {
    expect(await pressAt('/chats')).toBe('/chats?clarify=t1');
  });

  it('desktop, call screen open over the call\'s chat page: that page stays', async () => {
    expect(await pressAt(chatPath('c1'))).toBe(`${chatPath('c1')}?clarify=t1`);
  });

  // Review round 2 (Gemini 4, Opus 1): a page that does not show ?clarify= would leave the Mirror nowhere once the call is
  // minimised, so over it Clarify still opens the chat's page.
  it('control (desktop, call screen over a page that is not a chats page): the chat\'s page opens', async () => {
    expect(await pressAt('/events')).toBe(`${chatPath('c1')}?clarify=t1`);
  });

  it('control (phone): the chat\'s page opens, so the call shrinks to its strip and the chat page\'s Mirror shows', async () => {
    h.desktop = false;
    expect(await pressAt('/chats')).toBe(`${chatPath('c1')}?clarify=t1`);
  });

  it('control (desktop, call minimised): the chat\'s page opens, as before', async () => {
    h.screenOpen = false;
    expect(await pressAt('/chats')).toBe(`${chatPath('c1')}?clarify=t1`);
  });

  // New (review: Gemini 5): New point in the call panel's message box shared the old behaviour.
  it('desktop, call screen open: New point keeps the page too', async () => {
    function NewPoint() {
      const clarifyChat = useClarifyChat();
      return <button type="button" onClick={() => clarifyChat('c1', { draft: false })}>New point</button>;
    }
    render(<MemoryRouter initialEntries={['/chats']}><Where /><NewPoint /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'New point' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/chats?clarify=t2'));
  });
});

// New (review: Gemini 1, GLM 1 and 2): the call panel's "new ask" is counted only once a started press is in the address,
// never for an empty, busy or failed one, which would otherwise open the panel on an older Clarify.
describe('P1711: a press is counted for the call panel only once it opened a thread', () => {
  const press = async (answer: Promise<never> | Promise<{ status: string; threadRootId?: string }>) => {
    const onOpened = vi.fn();
    const navigate = vi.fn() as unknown as NavigateFunction;
    pressClarify({
      start: () => answer as never, navigate, here: () => ({ pathname: '/chats', search: '', state: null } as Location),
      alive: () => true, startedAt: '/chats', openOn: '/chats', run: false, onOpened,
    });
    await new Promise((r) => setTimeout(r, 0));
    return { onOpened, navigate };
  };
  it('started: counted after the address changed', async () => {
    const { onOpened, navigate } = await press(Promise.resolve({ status: 'started', threadRootId: 't1' }));
    expect(navigate).toHaveBeenCalled();
    expect(onOpened).toHaveBeenCalledTimes(1);
  });
  it.each(['empty', 'busy'])('%s: not counted', async (status) => {
    const { onOpened } = await press(Promise.resolve({ status }));
    expect(onOpened).not.toHaveBeenCalled();
  });
  it('failed: not counted', async () => {
    const { onOpened } = await press(Promise.reject(new Error('x')));
    expect(onOpened).not.toHaveBeenCalled();
  });
});
