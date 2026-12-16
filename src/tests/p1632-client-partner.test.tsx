/** P1632 founder testing: a Mirror thread opened with a fixed partner ("+ Add a story" on a point, "+ Add a point" on a story) shows that card at its top. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
const cardOf = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/chat-ui-helpers', async () => ({ ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')), loadAttachment: async (...a: unknown[]) => { cardOf(...a); return null; } }));

import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { useClarifyParts } from '@/app/pages/chat/use-clarify-parts';
import * as copy from '@/app/pages/chat/clarify-copy';

const ME = 'user-id-1';
const MIRROR = { kind: 'mirror', title: 'Mira', other: null } as unknown as ChatSummary;
const root = (startKind: string) => ({ id: 'r', kind: 'clarify', threadRootId: null, isDeleted: false, createdAt: '2026-01-01T08:00:00.000Z', authorId: ME, forwardSnapshot: { scope: 'chat', newPoint: true, startKind } }) as unknown as ChatMessage;

function Thread({ startKind }: { startKind: string }) {
  const r = root(startKind);
  const parts = useClarifyParts(MIRROR, r, ME, [r]);
  return <>{Object.entries(parts.after ?? {}).map(([id, node]) => <div key={id}>{node as ReactNode}</div>)}{parts.footer}</>;
}

const open = async (start: Record<string, unknown>, mode = 'story_new') => {
  rpc.mockImplementation(async (n: string) => ({ data: n === 'get_clarify_thread' ? { drafts: [], mode, message_limit: 10000, start } : [], error: null }));
  render(<MemoryRouter><Thread startKind={String(start.kind)} /></MemoryRouter>);
  await waitFor(() => expect(rpc.mock.calls.some((c) => c[0] === 'get_clarify_thread')).toBe(true));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  localStorage.clear();
});
afterEach(cleanup);

describe('the fixed partner at the top of the thread', () => {
  it('"+ Add a story" on a point: the point card, above the question', async () => {
    await open({ kind: 'for_point', point_id: 'pt-1' });
    const partner = screen.getByTestId('clarify-partner');
    expect(cardOf).toHaveBeenCalledWith('point', 'pt-1', ME);
    expect(partner.compareDocumentPosition(screen.getByText(copy.STORY_QUESTION)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('"+ Add a point" on a story: the story card', async () => {
    await open({ kind: 'for_story', story_id: 'st-1' });
    expect(screen.getByTestId('clarify-partner')).toBeTruthy();
    expect(cardOf).toHaveBeenCalledWith('story', 'st-1', ME);
  });
  it('a thread with no fixed partner (a new story) shows no partner card', async () => {
    await open({ kind: 'story' });
    expect(screen.queryByTestId('clarify-partner')).toBeNull();
    expect(cardOf).not.toHaveBeenCalled();
  });
});
