// @vitest-environment jsdom
/**
 * P1778: /sessions lists the user's listening rounds among the sessions, newest first. A round links to its thread (or its
 * chat), shows its final number or "no numbers", and a failed read is the page's error state, never "no sessions".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RoundHistoryItem } from '@/app/data/round-history';

const svc = vi.hoisted(() => ({ getUserSessions: vi.fn(), fetchRoundHistory: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1' }, isLoading: false, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/app/data/sessions-service', () => ({ getUserSessions: svc.getUserSessions }));
vi.mock('@/app/data/room-transcription-state', () => ({ getMyRoomStates: vi.fn(async () => new Map()) }));
vi.mock('@/app/data/api', () => ({ fetchRoomTranscript: vi.fn(), fetchSessionTranscript: vi.fn(), retryTranscription: vi.fn() }));
vi.mock('@/app/data/round-history', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/round-history')>()),
  fetchRoundHistory: svc.fetchRoundHistory,
}));

import { MySessionsPage } from '@/app/pages/my-sessions-page';

const session = (id: string, partnerName: string, date: string) => ({
  id, partnerName, roundCount: 1, date, sessionHistory: [{ title: 'Round one' }], isPrivate: false,
  transcriptStatus: 'completed', roomId: null, transcriptionState: 'none', chatName: null,
});

const round = (overrides: Partial<RoundHistoryItem> = {}): RoundHistoryItem => ({
  roundId: 'round-1', conversationId: 'conv-1', threadRootId: 'root-1', date: '2026-11-02T10:00:00Z', role: 'speaker',
  otherName: 'Tessa', chatName: null, topicText: null, finalNumber: 8,
  ...overrides,
});

/** The round row at a position, asserted present. */
function rowAt(i: number): HTMLElement {
  const row = screen.getAllByTestId('round-history-row')[i];
  if (!row) throw new Error(`no round row at position ${i}`);
  return row;
}

function open() {
  render(<MemoryRouter><MySessionsPage /></MemoryRouter>);
}

afterEach(() => { cleanup(); });
beforeEach(() => {
  vi.clearAllMocks();
  svc.getUserSessions.mockResolvedValue([]);
  svc.fetchRoundHistory.mockResolvedValue({ items: [], hasMore: false });
});

describe('P1778: rounds in Session History', () => {
  it('merges sessions and rounds into one list, newest first', async () => {
    svc.getUserSessions.mockResolvedValue([
      session('s1', 'Pat', '2026-11-03T10:00:00Z'),
      session('s2', 'Ada', '2026-11-01T10:00:00Z'),
    ]);
    svc.fetchRoundHistory.mockResolvedValue({
      items: [
        round({ roundId: 'r-new', otherName: 'Newest', date: '2026-11-04T10:00:00Z' }),
        round({ roundId: 'r-mid', otherName: 'Middle', date: '2026-11-02T10:00:00Z' }),
      ],
      hasMore: false,
    });
    open();
    await screen.findByText('Newest');
    const rows = Array.from(document.querySelectorAll('[aria-label^="Session with"], [data-testid="round-history-row"]'));
    const names = rows.map((el) => /with (\w+) on/.exec(el.getAttribute('aria-label') ?? '')?.[1]);
    expect(names).toEqual(['Newest', 'Pat', 'Middle', 'Ada']);
  });

  it('a round links to its thread, or to its chat when it has no thread', async () => {
    svc.fetchRoundHistory.mockResolvedValue({
      items: [
        round({ roundId: 'r1', otherName: 'Threaded', conversationId: 'conv-9', threadRootId: 'root-9', date: '2026-11-04T10:00:00Z' }),
        round({ roundId: 'r2', otherName: 'Bare', conversationId: 'conv-8', threadRootId: null, date: '2026-11-03T10:00:00Z' }),
      ],
      hasMore: false,
    });
    open();
    await screen.findByText('Threaded');
    const threaded = rowAt(0);
    const bare = rowAt(1);
    expect(threaded.getAttribute('href')).toBe('/chats/c/conv-9/t/root-9');
    expect(bare.getAttribute('href')).toBe('/chats/c/conv-8');
  });

  it('shows the final number as N/10; a round with no numbers says so and is de-emphasized', async () => {
    svc.fetchRoundHistory.mockResolvedValue({
      items: [
        round({ roundId: 'r1', otherName: 'Scored', finalNumber: 8, date: '2026-11-04T10:00:00Z' }),
        round({ roundId: 'r2', otherName: 'Unscored', finalNumber: null, date: '2026-11-03T10:00:00Z' }),
      ],
      hasMore: false,
    });
    open();
    await screen.findByText('Scored');
    const scored = rowAt(0);
    const unscored = rowAt(1);
    expect(within(scored).getByText('8/10')).toBeInTheDocument();
    expect(scored.className).not.toMatch(/opacity-60/);
    expect(scored.getAttribute('aria-label')).toMatch(/Listening round with Scored on November 4, 2026 — 8\/10$/);
    expect(within(unscored).getByText('no numbers')).toBeInTheDocument();
    expect(unscored.className).toMatch(/opacity-60/);
    expect(unscored.getAttribute('aria-label')).toMatch(/Listening round with Unscored on .* — no numbers$/);
  });

  it('shows the chat name and the topic when there are some, and neither when there are none', async () => {
    svc.fetchRoundHistory.mockResolvedValue({
      items: [
        round({ roundId: 'r1', otherName: 'Rich', chatName: 'Ben', topicText: 'Clarity is a habit', date: '2026-11-04T10:00:00Z' }),
        round({ roundId: 'r2', otherName: 'Plain', chatName: null, topicText: null, date: '2026-11-03T10:00:00Z' }),
      ],
      hasMore: false,
    });
    open();
    await screen.findByText('Rich');
    const rich = rowAt(0);
    const plain = rowAt(1);
    expect(rich.textContent).toContain('Ben');
    expect(rich.textContent).toContain('Clarity is a habit');
    const detail = (el: HTMLElement) => el.querySelectorAll('p')[1]?.textContent ?? '';
    expect(detail(plain)).not.toMatch(/·/);
    expect(detail(plain)).toMatch(/^\d{1,2}:\d{2}\s?(AM|PM)$/);
  });

  it('a failed round read is the error state, not the empty state', async () => {
    svc.fetchRoundHistory.mockRejectedValue(new Error('boom'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't load your sessions/i);
    expect(screen.queryByText('No sessions yet')).toBeNull();
    errors.mockRestore();
  });

  it('a failed session read is the error state too', async () => {
    svc.getUserSessions.mockRejectedValue(new Error('boom'));
    svc.fetchRoundHistory.mockResolvedValue({ items: [round()], hasMore: false });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't load your sessions/i);
    expect(screen.queryByTestId('round-history-row')).toBeNull();
    errors.mockRestore();
  });

  it('the empty state shows only when there are no sessions and no rounds', async () => {
    open();
    expect(await screen.findByText('No sessions yet')).toBeInTheDocument();
    cleanup();
    svc.fetchRoundHistory.mockResolvedValue({ items: [round({ otherName: 'Only' })], hasMore: false });
    open();
    await screen.findByText('Only');
    expect(screen.queryByText('No sessions yet')).toBeNull();
  });

  it('Show more rounds appears only when there are more, and loads the next page from the last row', async () => {
    svc.fetchRoundHistory
      .mockResolvedValueOnce({ items: [round({ roundId: 'r1', otherName: 'First', date: '2026-11-04T10:00:00Z' })], hasMore: true })
      .mockResolvedValueOnce({ items: [round({ roundId: 'r2', otherName: 'Second', date: '2026-11-03T10:00:00Z' })], hasMore: false });
    open();
    await screen.findByText('First');
    const more = screen.getByRole('button', { name: 'Show more rounds' });
    expect(more.className).toMatch(/border-blue-600/);
    expect(more.className).toMatch(/min-h-10/);
    fireEvent.click(more);
    await screen.findByText('Second');
    expect(svc.fetchRoundHistory).toHaveBeenLastCalledWith({ at: '2026-11-04T10:00:00Z', id: 'r1' });
    expect(screen.getAllByTestId('round-history-row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Show more rounds' })).toBeNull();
  });

  it('no Show more rounds control when the first page is the last', async () => {
    svc.fetchRoundHistory.mockResolvedValue({ items: [round({ otherName: 'Solo' })], hasMore: false });
    open();
    await screen.findByText('Solo');
    expect(screen.queryByRole('button', { name: 'Show more rounds' })).toBeNull();
  });

  it('a failed load-more keeps the list and offers an inline retry, not the page error', async () => {
    svc.fetchRoundHistory
      .mockResolvedValueOnce({ items: [round({ roundId: 'r1', otherName: 'First', date: '2026-11-04T10:00:00Z' })], hasMore: true })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [round({ roundId: 'r2', otherName: 'Second', date: '2026-11-03T10:00:00Z' })], hasMore: false });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open();
    await screen.findByText('First');
    fireEvent.click(screen.getByRole('button', { name: 'Show more rounds' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn't load more rounds/i);
    expect(screen.queryByText(/couldn't load your sessions/i)).toBeNull();
    expect(screen.getByText('First')).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByText('Second');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    errors.mockRestore();
  });
});
