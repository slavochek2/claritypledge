/**
 * P1777: "With a round open, opening and closing the people list leaves the round as it was."
 * The call screen is rendered with a round draft open; local draft state (the topic search opened in place) is changed,
 * the people list is opened and closed, and the draft must still be as it was.
 */
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  game: { value: null as unknown },
  listTopics: vi.fn(),
  paneVisible: vi.fn(),
  capture: { value: { open: vi.fn(), stopping: false, phase: 'idle', roomId: 'r1', conversationId: 'c1', eventId: null as string | null, barVisible: false, endMyCapture: vi.fn() } },
}));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn(), playListeningBell: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture.value }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({ CaptureLevelMeter: () => <span data-testid="meter" /> }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({
  ConversationPane: (props: { paneVisible: boolean }) => { h.paneVisible(props.paneVisible); return <div data-testid="conversation-stand-in" />; },
}));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: () => <div data-testid="thread-stand-in" /> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/hooks/use-listening-game', () => ({ useListeningGame: () => h.game.value }));
vi.mock('@/app/data/chat-ui-helpers', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-ui-helpers')>()),
  getChatAuthors: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/supabase', () => {
  const channel: Record<string, unknown> = {};
  channel.on = () => channel;
  channel.subscribe = (cb: (s: string) => void) => { cb('SUBSCRIBED'); return channel; };
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.maybeSingle = () => Promise.resolve({ data: { host_id: 'u9' } });
  return { supabase: { channel: () => channel, removeChannel: vi.fn(), from: () => query, rpc: () => Promise.resolve({ data: null, error: null }) } };
});
vi.mock('@/app/data/event-room-service', () => ({
  getMyRoomStatus: vi.fn().mockResolvedValue({ id: 'm1' }),
  joinEventRoom: vi.fn().mockResolvedValue({ id: 'm1' }),
  setRoomOptIn: vi.fn().mockResolvedValue(undefined),
  setRoomRating: vi.fn().mockResolvedValue(undefined),
  tryRoomRoster: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  getEventOptedInUserIds: vi.fn().mockResolvedValue(new Set(['u1', 'u2'])),
  listEligibleRoundTopics: h.listTopics,
}));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { callPanelKey, clearCallPanelMemory, rememberCallPanel } from '@/app/components/calls/call-panel-memory';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
};
const tile = (id: string, name: string, over: Partial<CallTile> = {}): CallTile =>
  ({ identity: id, name, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over }) as CallTile;
const tiles = [tile('u1', 'Elif', { isLocal: true }), tile('u2', 'Tessa')];
const eventChat = { conversationId: 'conv-ev', kind: 'event', unreadCount: 0, event: { id: 'ev1', title: 'Fishbowl' } } as unknown as ChatSummary;

function makeDraftGame(): ListeningGameState {
  const noop = () => vi.fn().mockResolvedValue(undefined);
  return {
    enabled: true, eventId: 'ev1', hostId: 'u9', isHost: false, optedInIds: new Set(['u1', 'u2']), selfOptedIn: true,
    rosterLoaded: true, selfRoomMemberId: 'm1', openRound: null, activeRound: null, rounds: [], checksByRound: new Map(),
    drafting: true, draftPartnerId: 'u2', draftPointId: null, draftStoryId: null, declineFormOpen: false, ringingUserId: null,
    busyAction: null, endAskedFor: null, roundsLoaded: true, openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(), submitDraftStart: noop(), startFromPoint: vi.fn(), accept: noop(), decline: noop(),
    cancelRound: noop(), ring: noop(), submitRating: noop(), queueSliderValue: vi.fn(), commitSliderValue: noop(),
    endRound: noop(), endOnLeave: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    optInFromCall: vi.fn(), setOptInChoice: vi.fn(),
  } as unknown as ListeningGameState;
}

function openScreen(game: ListeningGameState = makeDraftGame()) {
  h.game.value = game;
  h.ctx.value = fakeCtx({ conversationId: 'conv-ev', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: tiles as never }) });
  const chat = { chats: [eventChat], goToChat: vi.fn(), userId: 'u1', authors: AUTHORS } as unknown as ChatContextValue;
  return render(
    <ChatContext.Provider value={chat}>
      <MemoryRouter><CallScreen /></MemoryRouter>
    </ChatContext.Provider>,
  );
}

beforeEach(() => {
  h.listTopics.mockResolvedValue({ topics: [{ kind: 'point', id: 'p1', label: 'Remote work is better' }], failed: false });
  h.capture.value = { ...h.capture.value, phase: 'idle', barVisible: false };
});
afterEach(() => {
  cleanup();
  clearCallPanelMemory();
  vi.clearAllMocks();
  h.ctx.value = null;
  h.game.value = null;
});

describe('P1777: people list over an open round', () => {
  // P1857 D65: Chat leads to the chat, so the choice is open from before, as after a minimise.
  const onTheChoice = () => rememberCallPanel(callPanelKey('conv-ev', null), { chatOpen: true, activeThreadId: null, beforeRound: null });
  const shownDraft = () => {
    const panel = screen.queryByTestId('listening-draft-panel');
    return panel !== null && panel.closest('.hidden') === null;
  };
  it.each([['desktop', true], ['phone', false]] as const)('%s: opening and closing the people list leaves the round draft as it was', async (_name, desktop) => {
    h.desktop.value = desktop;
    onTheChoice();
    openScreen();
    expect(shownDraft()).toBe(true);
    expect(await screen.findByTestId('listening-draft-panel')).toBeInTheDocument();

    // Local round UI state: the topic search is open in place (P1857 D55: the list is always open).
    expect(await screen.findByTestId('listening-topic-search')).toBeInTheDocument();

    // Open the people list: it shows.
    fireEvent.click(screen.getByTestId('call-people'));
    expect(await screen.findByTestId('call-people-panel')).toBeInTheDocument();
    // jsdom has no Tailwind: the round is hidden when its panel sits inside a .hidden wrapper.
    expect(screen.getByTestId('listening-draft-panel').closest('.hidden')).not.toBeNull();

    // Close it again.
    fireEvent.click(screen.getByTestId('call-people-close'));
    expect(screen.queryByTestId('call-people-panel')).not.toBeInTheDocument();

    // The round is as it was: draft still there, topic search still open.
    expect(screen.getByTestId('listening-draft-panel')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-search')).toBeInTheDocument();
    expect(screen.getByTestId('listening-draft-panel').closest('.hidden')).toBeNull();
  });

  it.each([['desktop', true], ['phone', false]] as const)('%s: Chat while the list is open returns to the round, keeps its search, and is not shown as "close chat"', async (_name, desktop) => {
    h.desktop.value = desktop;
    onTheChoice();
    openScreen();
    expect(shownDraft()).toBe(true);
    // P1857 D55: the topic list is always open, so there is nothing to open first.
    expect(await screen.findByTestId('listening-topic-search')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('call-people'));
    expect(await screen.findByTestId('call-people-panel')).toBeInTheDocument();
    // The list covers the chat, so the Chat control must offer to open it, not to close it.
    expect(screen.getByTestId('call-chat')).toHaveAttribute('aria-label', CALL_SCREEN_COPY.chat);
    expect(screen.getByTestId('call-chat')).not.toHaveAttribute('aria-label', CALL_SCREEN_COPY.closeChat);

    fireEvent.click(screen.getByTestId('call-chat'));
    expect(screen.queryByTestId('call-people-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('listening-draft-panel')).toBeInTheDocument();
    expect(screen.getByTestId('listening-draft-panel').closest('.hidden')).toBeNull();
    expect(screen.getByTestId('listening-topic-search')).toBeInTheDocument();
    // D65: pressed once more it leads from the kept choice to the chat, and only then offers to close it.
    expect(screen.getByTestId('call-chat')).toHaveAttribute('aria-label', CALL_SCREEN_COPY.chat);
    fireEvent.click(screen.getByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-draft-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('call-chat')).toHaveAttribute('aria-label', CALL_SCREEN_COPY.closeChat);
  });

  it.each([['desktop', true], ['phone', false]] as const)('%s: the plain chat under the list is not marked read (paneVisible false while covered, true again after)', async (_name, desktop) => {
    h.desktop.value = desktop;
    openScreen({ ...makeDraftGame(), drafting: false, draftPartnerId: null } as ListeningGameState);
    if (!screen.queryByTestId('conversation-stand-in')) fireEvent.click(await screen.findByTestId('call-chat'));
    expect(await screen.findByTestId('conversation-stand-in')).toBeInTheDocument();
    expect(h.paneVisible).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByTestId('call-people'));
    expect(await screen.findByTestId('call-people-panel')).toBeInTheDocument();
    expect(h.paneVisible).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByTestId('call-people-close'));
    expect(h.paneVisible).toHaveBeenLastCalledWith(true);
  });
});
