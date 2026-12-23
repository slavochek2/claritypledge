/**
 * @file p1892-call-screen.test.tsx
 * @description P1892 on the call screen: the host out of hours (with renewal date and Usage), a full call, and the notice of
 * hours left among the call's notices. The call context is a fake (helpers/p1711-call-fakes).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => true,
}));
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: vi.fn(async () => null), getWaiting: vi.fn(async () => []), getGuestIds: vi.fn(async () => []),
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: async () => [] }));
vi.mock('@/app/data/plan-service', () => ({
  fetchMyPlan: async () => ({ plan: 'free', meeting_minutes_limit: 300, meeting_unlimited: false, mirror_unlimited: false }),
  fetchCallPlanState: async () => ({}),
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div /> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { screenModel } from '@/app/components/calls/call-screen-model';
import { clearCallNotices } from '@/app/components/calls/room/call-notices';
import { __resetHoursToldForTests } from '@/app/components/calls/room/use-host-hours-notice';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' }, unreadCount: 0 } as unknown as ChatSummary;
const failed = (failure: string, over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'failed', failure: failure as never }), ...over });
const model = (ctx: CallContextValue, chats: ChatSummary[] = [group]) => screenModel(ctx, chats, Date.now())!;

async function show(ctx: CallContextValue) {
  h.ctx.value = ctx;
  await act(async () => {
    render(
      <ChatContext.Provider value={{ chats: [group], goToChat: vi.fn(), refresh: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={['/feed']}><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
  });
}

beforeEach(() => {
  localStorage.clear();
  __resetHoursToldForTests();
  clearCallNotices();
  h.ctx.value = null;
});
afterEach(() => { cleanup(); clearCallNotices(); });

describe('screenModel', () => {
  it('a join refused for the hours is marked as the person\'s own hours', () => {
    const m = model(failed('share_used'));
    expect(m.ownHoursUsed).toBe(true);
    expect(m.message).toBe("You've used this month's meeting hours.");
  });
  it("any other failure is not, the host's hours included", () => {
    expect(model(failed('busy')).ownHoursUsed).toBe(false);
    const host = model(failed('host_hours_used'));
    expect(host.ownHoursUsed).toBe(false);
    expect(host.message).toBe("The host has used this month's meeting hours.");
  });
  it('a ring refused for the hours is marked too', () => {
    const ring = (refusal: string) => model(fakeCtx({ direct: fakeDirect({ outgoing: { phase: 'refused', conversationId: 'c1', refusal } as never }) }));
    expect(ring('share_used').ownHoursUsed).toBe(true);
    expect(ring('busy').ownHoursUsed).toBe(false);
  });
  it('a full call names the chat only to someone who can write there', () => {
    expect(model(failed('call_full')).message).toBe('This call is full. You can still write in the chat.');
    expect(model(failed('call_full'), []).message).toBe('This call is full.');
    expect(model(failed('call_full', { held: true })).message).toBe('This call is full.');
  });
});

describe('the screen of a host out of hours', () => {
  it('after a join: the limit and renewal date once, and See usage closes the screen', async () => {
    const ctx = failed('share_used');
    await show(ctx);
    expect(screen.getByTestId('call-screen-message').textContent).toContain("You've used this month's 5 hours of meetings. They renew on ");
    expect(screen.queryByText("You've used this month's meeting hours.")).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'See usage' }));
    expect(ctx.dismiss).toHaveBeenCalledTimes(1);
  });
  it('after a ring: See usage closes the refused call', async () => {
    const direct = fakeDirect({ outgoing: { phase: 'refused', conversationId: 'c1', refusal: 'share_used' } as never });
    const ctx = fakeCtx({ screenOpen: true, direct });
    await show(ctx);
    expect(screen.getByTestId('meeting-hours-own')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'See usage' }));
    expect(direct.closeOutgoing).toHaveBeenCalledTimes(1);
    expect(ctx.dismiss).not.toHaveBeenCalled();
  });
});

describe('hours left, in the call', () => {
  const inCall = (hostHoursLeft: { callId: string; minutes: number } | null) =>
    fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', hostHoursLeft }) });

  it('is among the call\'s notices for the host', async () => {
    await show(inCall({ callId: 'call-a', minutes: 30 }));
    expect(screen.getByTestId('call-hours-notice').textContent).toContain('About 30 minutes left this month.');
  });
  it('following its link to Usage minimises the call', async () => {
    const ctx = inCall({ callId: 'call-a', minutes: 30 });
    await show(ctx);
    expect(ctx.setScreenOpen).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'See usage' })); });
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(false);
  });
  it('a guest, whose pass says nothing, sees none', async () => {
    await show(inCall(null));
    expect(screen.queryByTestId('call-hours-notice')).toBeNull();
  });
});
