/**
 * P1779 founder UAT: while the picked canvas point still needs the Speaker's position, the hint sits in the score's own
 * place (the bottom strip), and the score replaces it there once a position is held.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';

const h = vi.hoisted(() => ({ needsPosition: true }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listEligibleRoundTopics: vi.fn().mockResolvedValue({ topics: [], failed: false }),
}));
vi.mock('@/app/pages/chat/call/use-canvas-draft-topics', () => ({
  useCanvasDraftTopics: () => ({ picker: undefined, pick: vi.fn(), selected: null, notePositionSet: vi.fn(), needsPosition: h.needsPosition }),
}));

afterEach(() => { cleanup(); });

const tile = (id: string, name: string, isLocal = false): CallTile =>
  ({ identity: id, name, isLocal, isSpeaking: false, micMuted: false, video: null }) as CallTile;

function game(): ListeningGameState {
  return {
    enabled: true, optedInIds: new Set(['u1', 'u2']), drafting: true, draftPartnerId: 'u2', draftPointId: 'p-1', draftStoryId: null,
    busyAction: null, cancelDraft: vi.fn(), selectDraftPartner: vi.fn(), selectDraftTopic: vi.fn(), submitDraftStart: vi.fn(),
  } as unknown as ListeningGameState;
}

const onAsk = vi.fn();
const panel = () => render(
  <MemoryRouter><ListeningDraftPanel conversationId="conv1" userId="u1" game={game()} tiles={[tile('u1', 'Elif', true), tile('u2', 'Tessa')]} authorNames={{}} onAsk={onAsk} /></MemoryRouter>,
);

describe('the number waits in its own place', () => {
  it('no position yet: the hint stands where the score goes, and there is no score', () => {
    h.needsPosition = true;
    panel();
    expect(screen.getByTestId('listening-draft-number-waits').textContent).toBe(LISTENING_GAME_UI.canvasNumberWaits);
    expect(screen.queryByTestId('listening-draft-rating')).toBeNull();
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
  });

  // P1857 D5, D7: asking carries no number; Send request stands where the score used to, and sends the ask.
  it('a position held: Send request stands there, the hint is gone, and the ask carries no number', () => {
    h.needsPosition = false;
    onAsk.mockClear();
    panel();
    const ask = screen.getByTestId('listening-draft-ask');
    expect(ask.textContent).toBe(LISTENING_GAME_UI.sendRequest); // P1857 D55: the panel's one filled button
    expect(screen.queryByTestId('listening-draft-rating')).toBeNull();
    expect(screen.queryByTestId('listening-draft-number-waits')).toBeNull();
    fireEvent.click(ask);
    expect(onAsk).toHaveBeenCalledOnce();
    expect(onAsk).toHaveBeenCalledWith('u2', { pointId: 'p-1', storyId: null, canvasId: undefined });
  });
});
