/**
 * P1909 on the real CallScreen: the browser tests run the call's column alone (the gate fixture), without the dialog around
 * it. Here a tap must count although the whole screen is a dialog, Escape must bring the controls back before it minimises,
 * and a reopened screen must have its controls. The call context is a fake (helpers/p1711-call-fakes); no engine, no layout.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown }, touch: { value: true } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: (query: string) => query === '(pointer: coarse)' && h.touch.value,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => null }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const video = { attach: (el: HTMLElement) => el, detach: () => [] };
const person = (over: object) => ({ identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video, ...over });
const setScreenOpen = vi.fn();
const inCall = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, setScreenOpen, call: fakeCall({ status: 'in-call', tiles: [person({})] as never }), ...over });

const tree = () => (
  <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={['/feed']}><CallScreen /></MemoryRouter>
  </ChatContext.Provider>
);
const show = (ctx = inCall()) => { h.ctx.value = ctx; return render(tree()); };
const state = () => screen.getByTestId('call-column').getAttribute('data-controls');
const tap = (el: Element) => {
  const at = { clientX: 100, clientY: 200, pointerId: 1, isPrimary: true, pointerType: 'touch' };
  fireEvent.pointerDown(el, at);
  fireEvent.pointerUp(el, at);
  fireEvent.click(el, at);
};
const picture = () => screen.getByRole('main').querySelector('video')!;

beforeEach(() => { setScreenOpen.mockReset(); h.touch.value = true; });

describe('P1909 on the real call screen', () => {
  it('a tap on the picture hides the controls and the next brings them back', () => {
    show();
    expect(screen.getByTestId('call-screen').getAttribute('role')).toBe('dialog');
    tap(picture());
    expect(state()).toBe('hidden');
    tap(picture());
    expect(state()).toBe('shown');
  });

  it('without touch the same tap does nothing and there is no button for it', () => {
    h.touch.value = false;
    show();
    tap(picture());
    expect(state()).toBe('shown');
    expect(screen.queryByTestId('call-hide-controls')).toBeNull();
  });

  it('Escape brings the controls back and does not minimise; the next Escape minimises', () => {
    show();
    tap(picture());
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(state()).toBe('shown');
    expect(setScreenOpen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId('call-hide-controls'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(setScreenOpen.mock.calls).toEqual([[false]]);
  });

  it('minimised with hidden controls and opened again, the controls are there', () => {
    const view = show();
    tap(picture());
    expect(state()).toBe('hidden');
    h.ctx.value = inCall({ screenOpen: false });
    view.rerender(tree());
    expect(screen.queryByTestId('call-column')).toBeNull();
    h.ctx.value = inCall();
    view.rerender(tree());
    expect(state()).toBe('shown');
  });

  it('when the button goes while it holds the focus, the focus stays in the call', async () => {
    const view = show();
    act(() => screen.getByTestId('call-hide-controls').focus());
    h.ctx.value = inCall({ call: fakeCall({ status: 'in-call', tiles: [person({ video: null })] as never }) } as Partial<CallContextValue>);
    view.rerender(tree());
    expect(screen.queryByTestId('call-hide-controls')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('call-screen')));
  });
});
