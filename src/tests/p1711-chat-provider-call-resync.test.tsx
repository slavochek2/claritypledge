/**
 * @file p1711-chat-provider-call-resync.test.tsx
 * @description P1711 D20 (review round 1, Codex 5): a return to the tab re-reads the person's calls, since an answer or a
 * hang-up can be missed while the tab is hidden without the chat channel reconnecting. Through the real ChatProvider:
 * the tab shown again sends the call resync; the tab hidden sends none (the control, so a provider that resyncs on every
 * visibility change cannot pass).
 */
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const svc = vi.hoisted(() => ({ getMyChats: vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }) }));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: 'signed-in', retry: () => undefined }) }));
vi.mock('@/app/data/mirror-service', () => ({
  askMirror: vi.fn(), getMirrorAvailability: vi.fn().mockResolvedValue(false), getMirrorProfile: vi.fn().mockResolvedValue(null),
  listMirrorJobs: vi.fn().mockResolvedValue(new Map()), newMirrorFace: vi.fn(), requestMirrorReply: vi.fn(), setMirrorGender: vi.fn(),
}));
vi.mock('@/app/data/chat-service', () => ({
  getMyChats: svc.getMyChats, listBody: (m: { body: string | null }) => m.body, setChatState: vi.fn(), markRead: vi.fn(), sendMessage: vi.fn(), blockUser: vi.fn(), unblockUser: vi.fn(),
  getUnseenMentions: vi.fn(async () => new Map()), subscribeToChat: vi.fn(() => () => undefined),
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: vi.fn().mockResolvedValue([]) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { ChatProvider } from '@/app/pages/chat/chat-provider';
import { onChatResync } from '@/app/data/chat-calls';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

let off: () => void = () => undefined;
const resyncs = vi.fn();

beforeEach(async () => {
  svc.getMyChats.mockReset().mockResolvedValue([]);
  resyncs.mockReset();
  off = onChatResync(resyncs);
  render(<MemoryRouter initialEntries={['/feed']}><ChatProvider><div /></ChatProvider></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
});
afterEach(() => {
  off();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

describe('P1711 ChatProvider: the call resync on return to the tab', () => {
  it('the tab shown again re-reads the calls once', async () => {
    const before = resyncs.mock.calls.length;
    await act(async () => { setVisibility('visible'); });
    expect(resyncs.mock.calls.length).toBe(before + 1);
  });

  it('control: the tab hidden sends no call resync', async () => {
    const before = resyncs.mock.calls.length;
    await act(async () => { setVisibility('hidden'); });
    expect(resyncs.mock.calls.length).toBe(before);
  });
});
