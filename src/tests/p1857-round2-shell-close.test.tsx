/**
 * P1857 round 2, D27 (review round 1, Opus): beside a call, × on the round's panel closes the panel and Chat goes back to
 * the chat. That holds while the round loads, after it failed to load and when it is no longer open, not only on the
 * round itself.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchRound = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getListeningRoundByRoot: fetchRound,
  onListeningRound: () => () => {},
  onListeningCheck: () => () => {},
}));

import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';

afterEach(() => { cleanup(); fetchRound.mockReset(); });

function renderShell(closePanel?: () => void) {
  const onBackToChat = vi.fn();
  render(<ListeningRoundThreadView conversationId="c1" rootId="m1" viewerId="user-id-1234" authors={{}} onBackToChat={onBackToChat} closePanel={closePanel} />);
  return { onBackToChat };
}

describe('the round panel beside a call while the round is not on screen (D27)', () => {
  const states = [
    ['loading', 'listening-round-loading', () => new Promise(() => {})],
    ['failed to load', 'listening-round-error', () => Promise.reject(new Error('offline'))],
    ['no longer open', 'listening-round-empty', () => Promise.resolve({ round: null, checks: [] })],
  ] as const;

  for (const [name, testid, answer] of states) {
    it(`D65, ${name}: × closes the panel, and the header has no Back`, async () => {
      fetchRound.mockImplementation(answer);
      const closePanel = vi.fn();
      const { onBackToChat } = renderShell(closePanel);
      await waitFor(() => expect(screen.getByTestId(testid)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
      expect(closePanel).toHaveBeenCalledTimes(1);
      expect(onBackToChat).not.toHaveBeenCalled();
      // D65: there is no Back in the header any more; the Chat button in the tray leads to the chat.
      expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
    });
  }

  it('in a chat, not beside a call, × still goes back to the chat and there is no Chat button', async () => {
    fetchRound.mockImplementation(() => new Promise(() => {}));
    const { onBackToChat } = renderShell();
    await waitFor(() => expect(screen.getByTestId('listening-round-loading')).toBeTruthy());
    expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(onBackToChat).toHaveBeenCalledTimes(1);
  });
});
