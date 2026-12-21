/**
 * P1857 D63, D64: the topic list says what happened. Both sources loaded and empty: one sentence and no search. A read
 * that failed says so with Try again, and what the other reads found stays usable. The search reads a whole story.
 * Each of the six reads of listEligibleRoundTopics, and the canvas one, is made to fail in turn.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

type Read = 'own_stories' | 'own_points' | 'chat_messages' | 'point_positions' | 'points' | 'chat_stories';
const db = vi.hoisted(() => ({ fail: new Set<string>(), empty: false }));

vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let read: string = table;
    const q: Record<string, unknown> = {};
    let currentOnly = false;
    for (const m of ['in', 'order', 'limit', 'select']) q[m] = () => q;
    q.is = (col: string, v: unknown) => { currentOnly ||= col === 'points.superseded_by' && v === null; return q; };
    q.eq = (col: string) => {
      if (table === 'stories' && col === 'author_id') read = 'own_stories';
      if (table === 'point_positions' && col === 'points.visibility') read = 'own_points';
      return q;
    };
    q.then = (res: (v: unknown) => unknown) => {
      if (table === 'stories' && read === 'stories') read = 'chat_stories';
      if (db.fail.has(read)) return Promise.resolve({ data: null, error: { message: 'boom' } }).then(res);
      const long = `${'word '.repeat(30)}zebra at the end`;
      const rows: Record<string, unknown[]> = db.empty
        ? {}
        : {
            own_stories: [{ id: 's-own', content: long, tags: [], system_tags: [] }],
            chat_stories: [{ id: 's-chat', content: 'A story from the chat', tags: [], system_tags: [] }],
            chat_messages: [{ attachment_kind: 'point', attachment_id: 'p-chat' }, { attachment_kind: 'story', attachment_id: 's-chat' }],
            point_positions: [{ point_id: 'p-chat' }],
            // D76: your own public points; the one that is in the chat too is listed once.
            // A point that was reworded since (p-old) comes back only when the read does not ask for current ones.
            own_points: ['p-own', 'p-chat', ...(currentOnly ? [] : ['p-old'])].map((id) => ({ point_id: id, points: { id, statement: `Own ${id}`, visibility: 'public', tags: [], system_tags: id === 'p-own' ? ['st1'] : [] } })),
            points: [{ id: 'p-chat', statement: 'A point from the chat', visibility: 'public', tags: [], system_tags: [] }],
          };
      return Promise.resolve({ data: rows[read] ?? [], error: null }).then(res);
    };
    return q;
  };
  return { supabase: { from: chain, rpc: vi.fn() } };
});

import { forgetRoundTopics, useRoundTopics } from '@/app/pages/chat/call/round-topics';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { CanvasPicker } from '@/app/pages/chat/call/canvas-topic-filter';

function Host({ canvas, onSelect = () => undefined }: { canvas?: CanvasPicker; onSelect?: (t: unknown) => void }) {
  const t = useRoundTopics('conv', 'u1');
  return (
    <MemoryRouter>
      <ListeningTopicPicker topics={t.topics} loading={t.loading} failed={t.failed} onRetry={t.retry} selected={null} viewerId="u1" partnerId="u2" onSelect={onSelect} canvas={canvas} />
    </MemoryRouter>
  );
}
const canvasPicker = (over: Partial<CanvasPicker> = {}): CanvasPicker => ({ topics: [], searchHits: null, hasMore: false, loading: false, onLoadMore: () => undefined, onQueryChange: () => undefined, ...over });

beforeEach(() => { forgetRoundTopics(); db.fail.clear(); db.empty = false; });

describe('D64: the topic list when nothing is there', () => {
  it('both sources loaded and empty: the sentence, and no search field', async () => {
    db.empty = true;
    render(<Host canvas={canvasPicker()} />);
    expect(await screen.findByText(LISTENING_GAME_UI.noTopicsYet)).toBeInTheDocument();
    expect(screen.queryByTestId('listening-topic-search')).toBeNull();
    expect(screen.queryByText(LISTENING_GAME_UI.noTopicsFound)).toBeNull();
    expect(screen.queryByTestId('listening-topic-none')).toBeNull(); // D63
    expect(screen.getByText('What about? (optional)')).toBeInTheDocument();
  });

  it('while the canvas points still load, the sentence waits', async () => {
    db.empty = true;
    render(<Host canvas={canvasPicker({ loading: true })} />);
    await waitFor(() => expect(screen.getByTestId('listening-topic-loading')).toBeInTheDocument());
    expect(screen.queryByText(LISTENING_GAME_UI.noTopicsYet)).toBeNull();
  });

  it('with a list and no hit: "Nothing matches"', async () => {
    render(<Host />);
    fireEvent.change(await screen.findByTestId('listening-topic-search'), { target: { value: 'qqq' } });
    expect(screen.getByText('Nothing matches')).toBeInTheDocument();
  });

  it('a word after a story\'s 120th character finds it, and the row shows only 120', async () => {
    render(<Host />);
    const row = await screen.findByTestId('listening-topic-story-s-own');
    expect(row.textContent).not.toContain('zebra');
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'zebra' } });
    expect(screen.getByTestId('listening-topic-story-s-own')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-topic-story-s-chat')).toBeNull();
  });
});

describe('D64: a read that failed says so, and a press loads the list', () => {
  const reads: Read[] = ['own_stories', 'own_points', 'chat_messages', 'point_positions', 'points', 'chat_stories'];
  it.each(reads)('%s fails: Try again, what the others found stays usable, and a press loads everything', async (read) => {
    db.fail.add(read);
    render(<Host canvas={canvasPicker()} />);
    const failed = await screen.findByTestId('listening-topics-failed');
    expect(failed).toHaveTextContent(LISTENING_GAME_UI.topicsFailed);
    expect(screen.queryByText(LISTENING_GAME_UI.noTopicsYet)).toBeNull();
    // What the other reads found is listed (the own story needs nothing from the chat; the chat's story only the chat).
    if (read !== 'own_stories') expect(screen.getByTestId('listening-topic-story-s-own')).toBeInTheDocument();
    if (read !== 'own_points') expect(screen.getByTestId('listening-topic-point-p-own')).toBeInTheDocument();
    if (read === 'chat_messages') expect(screen.queryByTestId('listening-topic-story-s-chat')).toBeNull();
    db.fail.clear();
    fireEvent.click(screen.getByTestId('listening-topics-retry'));
    // Round 7, D94: while the chat could not be read, its point you hold a position on is listed under "Your points"; once
    // the chat is read it moves under "In this chat".
    await waitFor(() => expect(within(screen.getByTestId('listening-topic-group-chat')).getByTestId('listening-topic-point-p-chat')).toBeInTheDocument());
    expect(screen.getByTestId('listening-topic-story-s-chat')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-story-s-own')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-point-p-own')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-topics-failed')).toBeNull();
  });

  it('the canvas read fails: its line and Try again, and a press calls its retry; the chat list stays', async () => {
    const onRetry = vi.fn();
    render(<Host canvas={canvasPicker({ failed: true, onRetry })} />);
    expect(await screen.findByTestId('listening-canvas-failed')).toBeInTheDocument();
    expect(await screen.findByTestId('listening-topic-point-p-chat')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-canvas-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('one read fails and the others found something: a search without a hit says "Nothing matches"', async () => {
    db.fail.add('chat_messages');
    render(<Host canvas={canvasPicker()} />);
    expect(await screen.findByTestId('listening-topics-failed')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'qqqq' } });
    expect(screen.getByText(LISTENING_GAME_UI.noTopicsFound)).toBeInTheDocument();
    expect(screen.getByTestId('listening-topics-failed')).toBeInTheDocument();
  });

  it('a failed read with nothing found does not say "Nothing matches" and not the empty sentence', async () => {
    db.empty = true;
    db.fail.add('own_stories');
    render(<Host canvas={canvasPicker()} />);
    expect(await screen.findByTestId('listening-topics-failed')).toBeInTheDocument();
    expect(screen.queryByText(LISTENING_GAME_UI.noTopicsFound)).toBeNull();
    expect(screen.queryByText(LISTENING_GAME_UI.noTopicsYet)).toBeNull();
  });
});

describe('D76: the public points you took a position on', () => {
  // Round 7, D94 set the headings' order: "In this chat", "Your stories", "Your points" (D76 had your points before your stories).
  it('are listed under "Your points", after what the chat holds and your own stories, each once, with no word about the position', async () => {
    render(<Host />);
    await screen.findByTestId('listening-topic-point-p-own');
    const rows = screen.getAllByTestId(/^listening-topic-(point|story)-/);
    expect(rows.map((r) => r.getAttribute('data-testid')!.replace('listening-topic-', ''))).toEqual(['point-p-chat', 'story-s-chat', 'story-s-own', 'point-p-own']);
    expect(rows[3]!.textContent).toBe('pointOwn p-own');
    expect(within(screen.getByTestId('listening-topic-group-points')).getByTestId('listening-topic-point-p-own')).toBeInTheDocument();
  });

  it('are found by their station, and a press picks the point', async () => {
    const onSelect = vi.fn();
    render(<Host onSelect={onSelect} />);
    await screen.findByTestId('listening-topic-point-p-own');
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'st1' } });
    expect(screen.getAllByTestId(/^listening-topic-(point|story)-/)).toHaveLength(1);
    fireEvent.click(screen.getByTestId('listening-topic-point-p-own'));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ kind: 'point', id: 'p-own', visibility: 'public' }));
  });
});
