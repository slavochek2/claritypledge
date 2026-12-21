/**
 * P1857 (D4, D8, D13): on a desktop your own round is always on screen or one press away, whatever else is open, and
 * opening something else never loses it. The real CallScreen, with the round's thread and the chat as stand-ins.
 */
import { act, useEffect } from 'react';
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
  finished: { value: null as unknown },
  input: { value: null as { onOpenDraftPanel?: () => void } | null },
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
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: ({ onBackToChat }: { onBackToChat: () => void }) => <div data-testid="thread-stand-in"><button type="button" data-testid="thread-back" onClick={onBackToChat}>Back</button></div> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: ({ onAction }: { onAction: (a: unknown) => void }) => { useEffect(() => { onAction(() => undefined); return () => onAction(undefined); }, [onAction]); return null; } }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/hooks/use-listening-game', () => ({ useListeningGame: (input: { onOpenDraftPanel?: () => void }) => { h.input.value = input; return h.game.value; } }));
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
import { fakeCall, fakeCtx } from '@/tests/helpers/p1711-call-fakes';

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
    drafting: false, draftPartnerId: null, draftPointId: null, draftStoryId: null, declineFormOpen: false, ringingUserId: null,
    busyAction: null, endAskedFor: null, roundsLoaded: true, openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(),
    selectDraftTopic: vi.fn(), submitDraftStart: noop(), startFromPoint: vi.fn(), accept: noop(), decline: noop(),
    cancelRound: noop(), ring: noop(), submitRating: noop(), queueSliderValue: vi.fn(), commitSliderValue: noop(),
    endRound: noop(), endOnLeave: noop(), askEndRound: vi.fn(), dismissEndAsk: vi.fn(), refresh: noop(),
    optInFromCall: vi.fn(), setOptInChoice: vi.fn(),
  } as unknown as ListeningGameState;
}

function openScreen(game: ListeningGameState = makeDraftGame(), people = tiles) {
  h.game.value = game;
  h.ctx.value = fakeCtx({ conversationId: 'conv-ev', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: people as never }) });
  const chat = { chats: [eventChat], goToChat: vi.fn(), userId: 'u1', authors: AUTHORS } as unknown as ChatContextValue;
  return render(
    <ChatContext.Provider value={chat}>
      <MemoryRouter><CallScreen /></MemoryRouter>
    </ChatContext.Provider>,
  );
}

let drafting = false;
beforeEach(() => {
  h.listTopics.mockResolvedValue({ topics: [{ kind: 'point', id: 'p1', label: 'Remote work is better' }], failed: false });
  h.capture.value = { ...h.capture.value, phase: 'idle', barVisible: false };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  h.ctx.value = null;
  h.game.value = null;
  h.finished.value = null;
  drafting = false;
});

const ROUND = { id: 'r1', conversationId: 'conv-ev', status: 'pending', starterId: 'u2', partnerId: 'u1', speakerId: 'u2', listenerId: 'u1', speakerSlider: null, listenerSlider: null, threadRootId: 'root-1', createdAt: new Date().toISOString(), ringSeq: 0 };
let n = 0;
/** A fresh round each time: what a page has already opened by itself is remembered per round. */
const round = (over: Partial<typeof ROUND> = {}) => { n += 1; return { ...ROUND, id: `r${n}`, threadRootId: `root-${n}`, ...over }; };
const gameWith = (r: typeof ROUND | null) =>
  ({ ...makeDraftGame(), drafting, openRound: r, activeRound: r?.status === 'active' ? r : null, rounds: [r, h.finished.value].filter(Boolean),
    checksByRound: h.finished.value ? new Map([[(h.finished.value as typeof ROUND).id, [{ checkIndex: 1, revealedAt: '2020-01-01T00:00:00Z' }]]]) : new Map() }) as unknown as ListeningGameState;
const shown = (id: string) => screen.queryAllByTestId(id).filter((e) => !e.closest('.hidden'));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const press = async (id: string) => { fireEvent.click(shown(id)[0]!); await settle(); };
const RECORDING = { canRecord: true, onPhone: false, snapshot: { live: null, mine: { kind: 'idle' } }, stop: vi.fn() };

async function open(people = tiles, desktop = true) {
  h.desktop.value = desktop;
  const view = openScreen(undefined, people);
  h.ctx.value = { ...(h.ctx.value as object), recording: RECORDING };
  await settle();
  return async (r: typeof ROUND | null) => {
    h.game.value = gameWith(r);
    h.ctx.value = { ...(h.ctx.value as object) };
    const chat = { chats: [eventChat], goToChat: vi.fn(), userId: 'u1', authors: AUTHORS } as unknown as ChatContextValue;
    view.rerender(<ChatContext.Provider value={chat}><MemoryRouter><CallScreen /></MemoryRouter></ChatContext.Provider>);
    await settle();
  };
}

describe('P1857: your own round on a desktop', () => {
  // Round 5, D72 replaces D22: a request to you is one small notice at the top of the call (RequestNotice), whatever is open;
  // it never opens the panel, and only Accept opens the round. The running round opens the panel by itself.
  const requestNotice = () => shown('listening-request-notice');

  it('D72: a request stands at the top as a notice and opens no panel; the running round opens it by itself, with no second way to it (control)', async () => {
    const show = await open();
    const r = round();
    await show(r);
    expect(requestNotice()).toHaveLength(1);
    expect(shown('listening-accept')).toHaveLength(1);
    expect(shown('listening-not-now')).toHaveLength(1);
    expect(shown('thread-stand-in')).toHaveLength(0);
    expect(shown('call-round-return')).toHaveLength(0);
    await show({ ...r, status: 'active' });
    expect(requestNotice()).toHaveLength(0);
    expect(shown('thread-stand-in')).toHaveLength(1);
    expect(shown('call-round-return')).toHaveLength(0);
  });

  it.each([['People', 'call-people'], ['More', 'call-more']])('D72, D69: %s open: the request is a notice at the top; once it runs, the way back is above the call buttons and one press shows it', async (_name, opener) => {
    const show = await open();
    await press(opener);
    const r = round();
    await show(r);
    expect(requestNotice()).toHaveLength(1);
    expect(shown('call-round-return')).toHaveLength(0); // the request is on screen itself
    await show({ ...r, status: 'active' });
    expect(shown('call-round-return')[0]).toHaveTextContent('Back to round · your rating is needed'); // D69, D73
    await press('call-round-return');
    expect(shown('thread-stand-in')).toHaveLength(1);
    expect(shown('call-round-return')).toHaveLength(0);
  });

  // Round 2, D26 and D27: the bar back to the round stands above the tabs on Your Mirror too, and × closes the panel.
  it('D72, D69, D73: Your Mirror open: the request is a notice at the top; a running round has the bar above the tabs; × closes the panel and the way back moves above the call buttons', async () => {
    const show = await open();
    await press('call-chat');
    await press('call-tab-mirror');
    const r = round();
    await show(r);
    expect(requestNotice()).toHaveLength(1);
    expect(shown('call-return-to-round')).toHaveLength(0);
    expect(shown('call-round-return')).toHaveLength(0);
    await show({ ...r, status: 'active' });
    expect(shown('call-return-to-round')[0]).toHaveTextContent('Listening round · your rating is needed');
    expect(shown('call-round-return')).toHaveLength(0); // one way back is enough
    await press('call-return-to-round');
    expect(shown('thread-stand-in')).toHaveLength(1);
    await press('call-chat'); // the chat, with its own way back
    await press('call-chat-close');
    expect(shown('call-chat-panel')).toHaveLength(0);
    expect(shown('call-round-return')[0]).toHaveTextContent('Back to round · your rating is needed');
  });

  it('D72: a request arriving in the open chat is the notice only: no bar in the chat, no second way to it', async () => {
    const show = await open();
    await press('call-chat');
    await show(round());
    expect(requestNotice()).toHaveLength(1);
    expect(shown('call-return-to-round')).toHaveLength(0);
    expect(shown('call-round-return')).toHaveLength(0);
    expect(shown('conversation-stand-in')).toHaveLength(1);
  });

  it('Record stands over the round: it stays mounted, and is there again when Record closes', async () => {
    const show = await open();
    await show(round({ status: 'active' }));
    const thread = shown('thread-stand-in')[0]!;
    await press('call-more');
    await press('call-more-record');
    expect(shown('record-panel')).toHaveLength(1);
    expect(thread.isConnected).toBe(true);
    expect(shown('call-round-return')).toHaveLength(1);
    await press('record-panel-close');
    expect(shown('thread-stand-in')[0]).toBe(thread);
  });

  it('Escape closes the people list wherever focus is, and leaves the call up', async () => {
    await open();
    await press('call-people');
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await settle();
    expect(shown('call-people-panel')).toHaveLength(0);
    expect((h.ctx.value as CallContextValue).setScreenOpen).not.toHaveBeenCalled();
  });
});

describe('P1857: a round you choose to open is shown, whatever stands in its place', () => {
  const others = () => round({ status: 'active', starterId: 'u2', partnerId: 'u3', speakerId: 'u2', listenerId: 'u3' });

  it.each([
    ['Your Mirror', async () => { await press('call-chat'); await press('call-tab-mirror'); }],
    ['People', () => press('call-people')],
    ['More', () => press('call-more')],
  // P1857 round 7, D99: "See the round" on the line under the top bar replaced the watcher's card and its "Watch the round".
  ])('See the round, with %s open', async (_name, before) => {
    const show = await open([...tiles, tile('u3', 'Noor')]);
    await show(others());
    await before();
    await press('call-see-round');
    expect(shown('thread-stand-in')).toHaveLength(1);
  });

  it('a finished round from More, with Your Mirror open', async () => {
    const show = await open();
    await press('call-chat');
    await press('call-tab-mirror');
    const r = round({ status: 'ended' });
    h.finished.value = r;
    await show(null);
    await press('call-more');
    await press('more-rounds');
    await press('my-round');
    expect(shown('thread-stand-in')).toHaveLength(1);
  });
});

describe('P1857: focus goes with the person', () => {
  const pressFocused = async (id: string) => { shown(id)[0]!.focus(); await press(id); };
  const focused = () => (document.activeElement as HTMLElement | null)?.dataset.testid;

  it('the round and the chat swapping places keeps focus in the panel, both ways', async () => {
    const show = await open();
    await show(round({ status: 'active' }));
    // D69: your own round stays mounted (hidden) while the chat shows, so its Back button no longer unmounts with its side.
    // A browser drops the focus of an element that becomes display:none; jsdom does not, so that is done by hand here.
    const back = shown('thread-back')[0]!;
    back.focus();
    back.blur();
    fireEvent.click(back);
    await settle();
    expect(shown('conversation-stand-in')).toHaveLength(1);
    expect(focused()).toBe('call-chat-panel');
    await pressFocused('call-return-to-round');
    expect(shown('thread-stand-in')).toHaveLength(1);
    expect(focused()).toBe('call-chat-panel');
  });

  it('the way back above the call buttons leads focus into the round', async () => {
    const show = await open();
    await show(round({ status: 'active' }));
    await press('call-people');
    await pressFocused('call-round-return');
    expect(focused()).toBe('call-chat-panel');
  });

  // D82 replaces the phone's "Who should listen?" sheet: the ask opens the same choice as on a desktop.
  it('D82: phone, a group: the ask opens the choice with nobody picked, and no "Who should listen?" sheet', async () => {
    await open([...tiles, tile('u3', 'Noor')], false);
    const game = h.game.value as ListeningGameState;
    await pressFocused('call-request-to-listen');
    expect(game.openDraft).toHaveBeenCalledWith({ partnerId: null });
    expect(shown('call-who-listens')).toHaveLength(0);
  });

  it('D82: phone: closing the choice gives focus back to the ask', async () => {
    const show = await open(undefined, false);
    (h.game.value as ListeningGameState).openDraft = vi.fn(() => { drafting = true; h.input.value?.onOpenDraftPanel?.(); });
    await pressFocused('call-request-to-listen');
    await show(null);
    expect(shown('listening-draft-panel')).toHaveLength(1);
    await pressFocused('listening-panel-close');
    await show(null);
    expect(shown('listening-draft-panel')).toHaveLength(0);
    expect(focused()).toBe('call-request-to-listen');
  });
});

describe('P1857: Escape and the question inside More', () => {
  it('Escape answers the Stop question only; More stays open behind it', async () => {
    const show = await open();
    h.ctx.value = { ...(h.ctx.value as object), recording: { ...RECORDING, snapshot: { live: { recordingId: 'rec1', startedBy: 'u1' }, mine: { kind: 'recording' } } } };
    await show(null);
    await press('call-more');
    await press('call-more-record');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(shown('call-sheet-more')).toHaveLength(1);
  });
});
