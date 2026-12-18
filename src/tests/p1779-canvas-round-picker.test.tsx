/**
 * P1779: canvas points in the round picker. Grouping and search (point, canvas, owner, box), a chat topic listed once,
 * the listing waits for a listener and follows it, a picked point the new listener cannot open is dropped, the start
 * waits for your position (D3), and the round's words come only from the server's per-viewer answer.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EligibleRoundTopic } from '@/app/data/call-listening-types';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';

const h = vi.hoisted(() => ({ list: vi.fn(), setPosition: vi.fn(), removePosition: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/app/data/call-listening-game', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/data/call-listening-game')>()),
  listCanvasRoundPoints: h.list,
}));
vi.mock('@/app/data/canvas-service', () => ({ canvasService: { setPosition: h.setPosition, removePosition: h.removePosition } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'me' } }, user: { id: 'me' }, sessionChecked: true, isLoading: false }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc, from: h.from } }));

import { filterCanvasTopics, canvasTopicGroups, type CanvasPicker } from '@/app/pages/chat/call/canvas-topic-filter';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { RoundTopic } from '@/app/pages/chat/call/RoundTopic';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { useCanvasDraftTopics } from '@/app/pages/chat/call/use-canvas-draft-topics';
import { getRoundTopicPreview } from '@/app/data/call-listening-topics';
import { boxTagsMatching } from '@/app/data/call-listening-canvas';

const ME = 'user-id-me';
const THEM = 'user-id-them';

function cp(id: string, canvasId: string, box: string, label: string, opts: Partial<EligibleRoundTopic> & { title?: string; ownerId?: string; ownerName?: string } = {}): EligibleRoundTopic {
  return {
    kind: 'point', id, label, visibility: 'private', hasPosition: opts.hasPosition ?? true,
    canvas: { id: canvasId, name: `name_${canvasId}`, title: opts.title ?? `Canvas ${canvasId}`, ownerId: opts.ownerId ?? ME, ownerName: opts.ownerName ?? 'Me Person', box },
  };
}

function picker(topics: EligibleRoundTopic[], extra: Partial<CanvasPicker> = {}): CanvasPicker {
  return { topics, searchHits: null, hasMore: false, loading: false, onLoadMore: vi.fn(), onQueryChange: vi.fn(), ...extra };
}

beforeEach(() => {
  h.list.mockReset();
  h.setPosition.mockReset();
  h.rpc.mockReset();
  h.from.mockReset();
});
afterEach(cleanup);

describe('canvas topic search and grouping', () => {
  const a1 = cp('p-a1', 'c-a', 'canvas:solution', 'We sell to clinics', { title: 'Zebra plan' });
  const a2 = cp('p-a2', 'c-a', 'canvas:segments', 'Small clinics first', { title: 'Zebra plan' });
  const b1 = cp('p-b1', 'c-b', 'canvas:problem', 'Nobody reads the report', { title: 'Their plan', ownerId: THEM, ownerName: 'Them Person' });

  it('searches the point, the canvas title, the owner and the box', () => {
    const p = picker([a1, a2, b1]);
    expect(filterCanvasTopics(p, 'report', new Set()).map((t) => t.id)).toEqual(['p-b1']);
    expect(filterCanvasTopics(p, 'zebra', new Set()).map((t) => t.id)).toEqual(['p-a1', 'p-a2']);
    expect(filterCanvasTopics(p, 'them person', new Set()).map((t) => t.id)).toEqual(['p-b1']);
    expect(filterCanvasTopics(p, 'customer seg', new Set()).map((t) => t.id)).toEqual(['p-a2']);
    expect(boxTagsMatching('customer seg')).toEqual(['canvas:segments']);
  });

  it('a point already among the chat topics is listed once, there', () => {
    expect(filterCanvasTopics(picker([a1, b1]), '', new Set(['p-a1'])).map((t) => t.id)).toEqual(['p-b1']);
  });

  it('a server search answer is added to the loaded points', () => {
    const far = cp('p-far', 'c-a', 'canvas:metrics', 'Far away point');
    expect(filterCanvasTopics(picker([a1], { searchHits: [far] }), 'far', new Set()).map((t) => t.id)).toEqual(['p-far']);
  });

  it('groups by canvas in the order given, and orders points box by box as the canvas does', () => {
    const groups = canvasTopicGroups([b1, a1, a2]);
    expect(groups.map((g) => g.canvasId)).toEqual(['c-b', 'c-a']);
    expect(groups[1].topics.map((t) => t.id)).toEqual(['p-a2', 'p-a1']);
  });

  it('renders a heading per canvas (with the owner when not yours) and the box under each point', () => {
    render(
      <ListeningTopicPicker topics={[]} loading={false} selected={null} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} canvas={picker([a1, b1])} />,
    );
    // P1857 D55: the topic list is always open; there is no button to open it.
    expect(screen.getByTestId('listening-canvas-group-c-a').textContent).toContain('Zebra plan');
    expect(screen.getByTestId('listening-canvas-group-c-a').textContent).not.toContain('Me Person');
    expect(screen.getByTestId('listening-canvas-group-c-b').textContent).toContain('Their plan · Them Person');
    expect(screen.getByTestId('listening-topic-point-p-a1').textContent).toContain('Solution');
  });

  it('a picked point with no position asks for it, with the position buttons, and reports it saved', async () => {
    const noPos = cp('p-np', 'c-a', 'canvas:problem', 'No position yet', { hasPosition: false });
    const onPositionSet = vi.fn();
    h.setPosition.mockResolvedValue(undefined);
    render(
      <MemoryRouter><ListeningTopicPicker topics={[]} loading={false} selected={noPos} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} onPositionSet={onPositionSet} /></MemoryRouter>,
    );
    // Founder UAT: the ask is the standard point card, not a box of its own.
    const ask = screen.getByTestId('listening-canvas-position-ask');
    expect(ask.textContent).toContain('No position yet');
    // Founder UAT: the instruction moved to where the number goes (the draft panel's bottom strip), not above the card.
    expect(ask.textContent).not.toContain('Take your position on this point first');
    expect(screen.getByTestId('feed-point-card-p-np')).toBeTruthy();
    expect(screen.queryByTestId('listening-round-point-card')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^agree$/i }));
    await waitFor(() => expect(onPositionSet).toHaveBeenCalledWith('p-np', expect.any(String)));
    expect(h.setPosition).toHaveBeenCalledWith(ME, 'name_c-a', 'p-np', expect.any(String));
  });
});

describe('useCanvasDraftTopics', () => {
  function game(over: Partial<{ draftPartnerId: string | null; draftPointId: string | null; draftCanvasId: string | null }> = {}) {
    return { draftPartnerId: THEM, draftPointId: null, draftCanvasId: null, selectDraftTopic: vi.fn(), ...over };
  }

  it('reads nothing before a listener is picked', () => {
    const { result } = renderHook(() => useCanvasDraftTopics('conv-1', game({ draftPartnerId: null })));
    expect(h.list).not.toHaveBeenCalled();
    expect(result.current.picker).toBeUndefined();
  });

  it('reads for the picked listener, and holds the start until you have a position', async () => {
    const t = cp('p-1', 'c-1', 'canvas:problem', 'Point one', { hasPosition: false });
    h.list.mockResolvedValue({ topics: [t], hasMore: false });
    const g = game({ draftPointId: 'p-1', draftCanvasId: 'c-1' });
    const { result } = renderHook(() => useCanvasDraftTopics('conv-1', g));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    expect(h.list).toHaveBeenCalledWith({ conversationId: 'conv-1', listenerId: THEM });
    expect(result.current.needsPosition).toBe(true);
    act(() => result.current.notePositionSet('p-1', 'agree'));
    expect(result.current.needsPosition).toBe(false);
    expect(result.current.selected?.myPosition).toBe('agree');
    // Review round 2: clearing it again asks again, so the round can never start without one.
    act(() => result.current.notePositionSet('p-1', null));
    expect(result.current.needsPosition).toBe(true);
  });

  it('drops a picked canvas point the new listener cannot open', async () => {
    const t = cp('p-1', 'c-1', 'canvas:problem', 'Point one');
    h.list.mockImplementation(({ listenerId }: { listenerId: string }) =>
      Promise.resolve({ topics: listenerId === THEM ? [t] : [], hasMore: false }));
    const select = vi.fn();
    let g = { ...game({ draftPointId: 'p-1', draftCanvasId: 'c-1' }), selectDraftTopic: select };
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', g));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    expect(select).not.toHaveBeenCalled();
    g = { ...g, draftPartnerId: 'user-id-other' };
    rerender();
    await waitFor(() => expect(select).toHaveBeenCalledWith(null, null, null));
  });
});

describe('review fixes', () => {
  const t1 = cp('p-1', 'c-1', 'canvas:problem', 'Point one');
  function g(over: Record<string, unknown>) {
    return { draftPartnerId: THEM, draftPointId: 'p-1', draftCanvasId: 'c-1', selectDraftTopic: vi.fn(), ...over };
  }

  it('a failed read after a listener change drops nothing', async () => {
    h.list.mockImplementation(({ listenerId }: { listenerId: string }) =>
      listenerId === THEM ? Promise.resolve({ topics: [t1], hasMore: false }) : Promise.reject(new Error('network')));
    const select = vi.fn();
    let game = g({ selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    game = { ...game, draftPartnerId: 'user-id-other' };
    rerender();
    await waitFor(() => expect(h.list).toHaveBeenCalledWith({ conversationId: 'conv-1', listenerId: 'user-id-other' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(select).not.toHaveBeenCalled();
  });

  it('with more than one page, the new listener is asked for the point by its words before it is dropped', async () => {
    const filler = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    h.list.mockImplementation((args: { listenerId: string; query?: string }) => {
      if (args.listenerId === THEM) return Promise.resolve({ topics: [t1], hasMore: false });
      if (args.query) return Promise.resolve({ topics: [], hasMore: false });
      return Promise.resolve({ topics: filler, hasMore: true });
    });
    const select = vi.fn();
    let game = g({ selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    game = { ...game, draftPartnerId: 'user-id-other' };
    rerender();
    await waitFor(() => expect(select).toHaveBeenCalledWith(null, null, null));
    expect(h.list).toHaveBeenCalledWith({ conversationId: 'conv-1', listenerId: 'user-id-other', query: 'Point one' });
  });

  it('with more than one page, a point the new listener can open (found by search) is kept', async () => {
    const filler = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    h.list.mockImplementation((args: { listenerId: string; query?: string }) => {
      if (args.listenerId === THEM) return Promise.resolve({ topics: [t1], hasMore: false });
      if (args.query) return Promise.resolve({ topics: [t1], hasMore: false });
      return Promise.resolve({ topics: filler, hasMore: true });
    });
    const select = vi.fn();
    let game = g({ selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    game = { ...game, draftPartnerId: 'user-id-other' };
    rerender();
    await waitFor(() => expect(h.list).toHaveBeenCalledWith(expect.objectContaining({ listenerId: 'user-id-other', query: 'Point one' })));
    await new Promise((r) => setTimeout(r, 20));
    expect(select).not.toHaveBeenCalled();
  });

  it('two quick presses of Show more ask for the next page once', async () => {
    const page = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    let resolveMore: (v: unknown) => void = () => {};
    h.list.mockImplementation((args: { offset?: number }) =>
      args.offset ? new Promise((r) => { resolveMore = r; }) : Promise.resolve({ topics: page, hasMore: true }));
    const { result } = renderHook(() => useCanvasDraftTopics('conv-1', g({ draftPointId: null, draftCanvasId: null })));
    await waitFor(() => expect(result.current.picker?.topics).toHaveLength(50));
    act(() => { result.current.picker!.onLoadMore(); result.current.picker!.onLoadMore(); });
    expect(h.list.mock.calls.filter((c) => (c[0] as { offset?: number }).offset === 50)).toHaveLength(1);
    await act(async () => { resolveMore({ topics: [cp('p-51', 'c-9', 'canvas:metrics', 'Fifty one')], hasMore: false }); });
    expect(result.current.picker?.topics).toHaveLength(51);
  });

  it('while a server search runs, the list reads as loading, not as nothing found', async () => {
    const page = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    h.list.mockImplementation((args: { query?: string }) => (args.query ? new Promise(() => {}) : Promise.resolve({ topics: page, hasMore: true })));
    const { result } = renderHook(() => useCanvasDraftTopics('conv-1', g({ draftPointId: null, draftCanvasId: null })));
    await waitFor(() => expect(result.current.picker?.topics).toHaveLength(50));
    act(() => result.current.picker!.onQueryChange('zzz'));
    expect(result.current.picker?.loading).toBe(true);
  });

  it('review 2: a verification search with more than one page of matches keeps the pick', async () => {
    const filler = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    h.list.mockImplementation((args: { listenerId: string; query?: string }) => {
      if (args.listenerId === THEM) return Promise.resolve({ topics: [t1], hasMore: false });
      if (args.query) return Promise.resolve({ topics: filler, hasMore: true });
      return Promise.resolve({ topics: filler, hasMore: true });
    });
    const select = vi.fn();
    let game = g({ selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    game = { ...game, draftPartnerId: 'user-id-other' };
    rerender();
    await waitFor(() => expect(h.list).toHaveBeenCalledWith(expect.objectContaining({ listenerId: 'user-id-other', query: 'Point one' })));
    await new Promise((r) => setTimeout(r, 20));
    expect(select).not.toHaveBeenCalled();
  });

  it('review 2: a listener picked while the tab is hidden reads nothing, drops nothing, and reads when shown', async () => {
    h.list.mockImplementation(({ listenerId }: { listenerId: string }) => Promise.resolve({ topics: listenerId === THEM ? [t1] : [], hasMore: false }));
    const select = vi.fn();
    let game = g({ selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.selected?.id).toBe('p-1'));
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    game = { ...game, draftPartnerId: 'user-id-other' };
    rerender();
    await new Promise((r) => setTimeout(r, 20));
    expect(h.list).not.toHaveBeenCalledWith({ conversationId: 'conv-1', listenerId: 'user-id-other' });
    expect(select).not.toHaveBeenCalled();
    expect(result.current.picker?.failed).toBe(true);
    vis.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(h.list).toHaveBeenCalledWith({ conversationId: 'conv-1', listenerId: 'user-id-other' }));
    vis.mockRestore();
  });

  it('review 2: the picker says when canvas points could not be read', () => {
    render(<ListeningTopicPicker topics={[]} loading={false} selected={null} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} canvas={picker([], { failed: true })} />);
    // P1857 D55: the topic list is always open; there is no button to open it.
    expect(screen.getByTestId('listening-canvas-failed').textContent).toMatch(/Could not load canvas points/);
  });

  it('review 2: a failed position save says so and keeps the ask', async () => {
    h.setPosition.mockRejectedValue(new Error('not authorized'));
    const noPos = cp('p-np', 'c-a', 'canvas:problem', 'No position yet', { hasPosition: false });
    const onPositionSet = vi.fn();
    render(<MemoryRouter><ListeningTopicPicker topics={[]} loading={false} selected={noPos} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} onPositionSet={onPositionSet} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /^agree$/i }));
    // The standard card reports a failed save the way it does everywhere: its own error toast.
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByTestId('listening-canvas-position-ask')).toBeTruthy();
    expect(onPositionSet).not.toHaveBeenCalled();
  });

  it('review 2: Show more appears only without a search, and asks for the next page', () => {
    const onLoadMore = vi.fn();
    render(<ListeningTopicPicker topics={[]} loading={false} selected={null} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} canvas={picker([t1], { hasMore: true, onLoadMore })} />);
    // P1857 D55: the topic list is always open; there is no button to open it.
    fireEvent.click(screen.getByTestId('listening-canvas-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'point' } });
    expect(screen.queryByTestId('listening-canvas-more')).toBeNull();
  });

  it('review 3: a server search hit past page 1, picked and then the search cleared, stays picked', async () => {
    const filler = Array.from({ length: 50 }, (_, i) => cp(`f-${i}`, 'c-9', 'canvas:metrics', `Filler ${i}`));
    const far = cp('p-far', 'c-9', 'canvas:metrics', 'Far point');
    h.list.mockImplementation((args: { query?: string }) => Promise.resolve(args.query ? { topics: [far], hasMore: false } : { topics: filler, hasMore: true }));
    const select = vi.fn();
    let game = g({ draftPointId: null, draftCanvasId: null, selectDraftTopic: select });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.picker?.topics).toHaveLength(50));
    act(() => result.current.picker!.onQueryChange('far'));
    await waitFor(() => expect(result.current.picker?.searchHits).toEqual([far]));
    act(() => { result.current.pick(far); result.current.picker!.onQueryChange(''); });
    game = { ...game, draftPointId: 'p-far', draftCanvasId: 'c-9' };
    rerender();
    await new Promise((r) => setTimeout(r, 30));
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith('p-far', null, 'c-9');
    expect(result.current.selected?.id).toBe('p-far');
  });

  it('review 4: picking a chat point that is also a listed canvas point starts it as the canvas point', async () => {
    const onCanvas = cp('p-1', 'c-1', 'canvas:problem', 'Point one', { hasPosition: false });
    h.list.mockResolvedValue({ topics: [onCanvas], hasMore: false });
    const select = vi.fn();
    const { result } = renderHook(() => useCanvasDraftTopics('conv-1', g({ draftPointId: null, draftCanvasId: null, selectDraftTopic: select })));
    await waitFor(() => expect(result.current.picker?.topics).toHaveLength(1));
    act(() => result.current.pick({ kind: 'point', id: 'p-1', label: 'Point one', visibility: 'private' }));
    expect(select).toHaveBeenCalledWith('p-1', null, 'c-1');
  });

  it('review 6: a promoted chat point does not ask for a position the canvas list thought was missing', async () => {
    h.list.mockResolvedValue({ topics: [cp('p-1', 'c-1', 'canvas:problem', 'Point one', { hasPosition: false })], hasMore: false });
    let game = g({ draftPointId: null, draftCanvasId: null });
    const { result, rerender } = renderHook(() => useCanvasDraftTopics('conv-1', game));
    await waitFor(() => expect(result.current.picker?.topics).toHaveLength(1));
    act(() => result.current.pick({ kind: 'point', id: 'p-1', label: 'Point one', visibility: 'private' }));
    game = { ...game, draftPointId: 'p-1', draftCanvasId: 'c-1' };
    rerender();
    expect(result.current.selected?.id).toBe('p-1');
    expect(result.current.needsPosition).toBe(false);
  });

  it('review 6: a failed canvas read shows a retry and no Nothing matches', () => {
    const onRetry = vi.fn();
    render(<ListeningTopicPicker topics={[]} loading={false} selected={null} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} canvas={picker([], { failed: true, onRetry })} />);
    // P1857 D55: the topic list is always open; there is no button to open it.
    expect(screen.queryByText(/Nothing matches/i)).toBeNull();
    fireEvent.click(screen.getByTestId('listening-canvas-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('the client search also matches the canvas address name', () => {
    expect(filterCanvasTopics(picker([t1]), 'name c', new Set()).map((t) => t.id)).toEqual(['p-1']);
  });
});

describe('getRoundTopicPreview (P1779: the server answer stands)', () => {
  it('an empty answer from the server is not read again from the points table', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    expect(await getRoundTopicPreview('round-1', 'p-1', null)).toBeNull();
    expect(h.from).not.toHaveBeenCalled();
  });

  it('a failed call still falls back', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: { id: 'p-1', statement: 'Words' }, error: null }) };
    h.from.mockReturnValue(chain);
    expect(await getRoundTopicPreview('round-1', 'p-1', null)).toEqual({ kind: 'point', id: 'p-1', text: 'Words' });
  });
});

describe('the round card for a canvas point (founder UAT: the listener can take a position)', () => {
  const round = { id: 'round-1', pointId: 'p-c', storyId: null, speakerId: ME, listenerId: THEM } as unknown as ListeningRound;
  const canvasInfo = { ownerId: ME, name: 'canvas_4', ownerName: 'Me Person', position: null };

  it('the server tells the player the canvas: the preview carries it', async () => {
    h.rpc.mockResolvedValue({ data: { kind: 'point', id: 'p-c', text: 'Words', canvas: { owner_id: ME, name: 'canvas_4', owner_name: 'Me Person', position: 'agree', box: 'canvas:problem', version_name: 'canvas_4_abc', version_seq: 1, owner_slug: 'me', title: null } }, error: null });
    expect(await getRoundTopicPreview('round-1', 'p-c', null)).toEqual({
      kind: 'point', id: 'p-c', text: 'Words',
      canvas: { ownerId: ME, name: 'canvas_4', ownerName: 'Me Person', position: 'agree', box: 'canvas:problem', versionName: 'canvas_4_abc', versionSeq: 1, ownerSlug: 'me', title: null, visibility: 'private' },
    });
  });

  it('the listener gets the standard card and their position goes through the canvas', async () => {
    h.setPosition.mockResolvedValue(undefined);
    render(<MemoryRouter><RoundTopic round={round} viewerId={THEM} topicPreview={{ kind: 'point', id: 'p-c', text: 'Words', canvas: canvasInfo }} /></MemoryRouter>);
    expect(screen.getByTestId('listening-canvas-round-point-card')).toBeTruthy();
    expect(screen.queryByTestId('listening-round-point-card')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /^agree$/i })[0]);
    await waitFor(() => expect(h.setPosition).toHaveBeenCalledWith(ME, 'canvas_4', 'p-c', expect.any(String)));
  });

  it('without a canvas in the preview (a chat point) the round keeps its ordinary card', () => {
    render(<MemoryRouter><RoundTopic round={round} viewerId={THEM} topicPreview={{ kind: 'point', id: 'p-c', text: 'Words' }} /></MemoryRouter>);
    expect(screen.queryByTestId('listening-canvas-round-point-card')).toBeNull();
  });
});

describe('the source line (founder UAT: which canvas, version and box; a tap opens the canvas)', () => {
  const round = { id: 'round-1', pointId: 'p-c', storyId: null, speakerId: ME, listenerId: THEM } as unknown as ListeningRound;

  it('in the round it names the canvas, version and box, and links to that version', () => {
    const canvas = { ownerId: ME, name: 'canvas_4', ownerName: 'Me Person', position: null, title: null, box: 'canvas:problem', versionName: 'canvas_4_abc', versionSeq: 1, ownerSlug: 'me' };
    render(<MemoryRouter><RoundTopic round={round} viewerId={THEM} topicPreview={{ kind: 'point', id: 'p-c', text: 'Words', canvas }} /></MemoryRouter>);
    const line = screen.getByTestId('listening-canvas-source');
    expect(line.textContent).toBe('Canvas 4 · v1 · Problem');
    expect(line.getAttribute('href')).toBe('/p/me/canvas/canvas_4?v=canvas_4_abc');
  });

  it('a picked canvas point shows the same line', () => {
    const t = cp('p-1', 'c-a', 'canvas:problem', 'Words', { hasPosition: false });
    const withSource = { ...t, canvas: { ...t.canvas!, ownerSlug: 'me', versionName: 'v_a', versionSeq: 2 } };
    render(<MemoryRouter><ListeningTopicPicker topics={[]} loading={false} selected={withSource} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId('listening-canvas-source').textContent).toContain('v2 · Problem');
  });

  it('a chat point has no source line', () => {
    render(<MemoryRouter><RoundTopic round={round} viewerId={THEM} topicPreview={{ kind: 'point', id: 'p-c', text: 'Words' }} /></MemoryRouter>);
    expect(screen.queryByTestId('listening-canvas-source')).toBeNull();
  });
});

describe('review fix: removing a position never counts as taking one', () => {
  it('a removal reports "cleared" (null), never a position', async () => {
    const { CanvasRoundPointCard } = await import('@/app/pages/chat/call/CanvasRoundPointCard');
    h.setPosition.mockResolvedValue(undefined); h.removePosition.mockResolvedValue(undefined);
    const onSaved = vi.fn();
    render(<MemoryRouter><CanvasRoundPointCard point={{ id: 'p-r', text: 'Words', visibility: 'private', canvas: { ownerId: ME, name: 'canvas_4', ownerName: 'Me' }, position: 'agree' }} viewerId={THEM} onChange={onSaved} /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: /^agree$/i })[0]);
    fireEvent.click(await screen.findByText('Clear position'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(onSaved).not.toHaveBeenCalledWith(expect.any(String));
  });
});

describe('review round 1 fixes', () => {
  it('a picked canvas point you hold a position on is the canvas card with your position lit', () => {
    const t = cp('p-1', 'c-a', 'canvas:problem', 'Words', { hasPosition: true });
    render(<MemoryRouter><ListeningTopicPicker topics={[]} loading={false} selected={{ ...t, myPosition: 'agree' }} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId('listening-canvas-round-point-card')).toBeTruthy();
    expect(screen.queryByTestId('listening-round-point-card')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^agree$/i })[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('the listing carries your own position', async () => {
    const real = await vi.importActual<typeof import('@/app/data/call-listening-canvas')>('@/app/data/call-listening-canvas');
    h.rpc.mockResolvedValue({ data: { items: [{ point_id: 'p', statement: 's', canvas_id: 'c', canvas_name: 'n', owner_id: ME, box: 'canvas:problem', has_position: true, my_position: 'disagree' }], has_more: false }, error: null });
    const out = await real.listCanvasRoundPoints({ conversationId: 'conv', listenerId: THEM });
    expect(out.topics[0].myPosition).toBe('disagree');
  });

  it('a public canvas point in the round is not shown as private', async () => {
    h.rpc.mockResolvedValue({ data: { kind: 'point', id: 'p-c', text: 'W', canvas: { owner_id: ME, name: 'canvas_4', visibility: 'public' } }, error: null });
    expect((await getRoundTopicPreview('round-1', 'p-c', null))?.canvas?.visibility).toBe('public');
  });
});

describe('review round 2 fixes', () => {
  it('clearing your position on the picked canvas card tells the draft it is cleared', async () => {
    h.removePosition.mockResolvedValue(undefined);
    const t = cp('p-1', 'c-a', 'canvas:problem', 'Words', { hasPosition: true });
    const onPositionSet = vi.fn();
    render(<MemoryRouter><ListeningTopicPicker topics={[]} loading={false} selected={{ ...t, myPosition: 'agree' }} viewerId={ME} partnerId={THEM} onSelect={vi.fn()} onPositionSet={onPositionSet} /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: /^agree$/i })[0]);
    fireEvent.click(await screen.findByText('Clear position'));
    await waitFor(() => expect(onPositionSet).toHaveBeenCalledWith('p-1', null));
  });
});

describe('review round 4 fixes', () => {
  it('a built-in object key is not a position', async () => {
    h.rpc.mockResolvedValue({ data: { kind: 'point', id: 'p-c', text: 'W', canvas: { owner_id: ME, name: 'canvas_4', position: 'toString' } }, error: null });
    expect((await getRoundTopicPreview('round-1', 'p-c', null))?.canvas?.position).toBeNull();
  });
});
