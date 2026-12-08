/**
 * P1798: the calibration breakdown lists listening rounds among /live rows.
 * A round row labels itself with its topic and links to its chat only when the chat is still readable.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CalibrationDiffRow } from '@/app/data/use-listener-calibration-diffs';

const { hookState } = vi.hoisted(() => ({
  hookState: { rows: [] as unknown[] },
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false, sessionChecked: true }),
}));
vi.mock('@/app/data/use-listener-calibration-diffs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/data/use-listener-calibration-diffs')>();
  return {
    ...actual,
    useListenerCalibrationDiffs: () => ({
      rows: hookState.rows,
      state: 'pre-unlock',
      footer: null,
      isLoading: false,
      error: null,
    }),
  };
});

import { CalibrationBreakdownPage } from '@/app/pages/calibration-breakdown-page';

function row(over: Partial<CalibrationDiffRow>): CalibrationDiffRow {
  return {
    id: 'r1',
    story_id: null,
    listener_rating: 8,
    speaker_rating: 6,
    speaker_name: 'Ada',
    speaker_slug: 'ada',
    story_title: null,
    created_at: '2026-01-02T00:00:00Z',
    sort_order: null,
    kind: 'round',
    round_id: 'round-1',
    conversation_id: 'conv-1',
    thread_root_id: 'thread-1',
    topic_text: 'Our launch plan',
    ...over,
  };
}

function renderPage(rows: CalibrationDiffRow[]) {
  hookState.rows = rows;
  return render(
    <MemoryRouter>
      <CalibrationBreakdownPage />
    </MemoryRouter>
  );
}

const hrefs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));

describe('P1798: breakdown round rows', () => {
  beforeEach(() => {
    hookState.rows = [];
  });

  it('round with a point topic and readable chat links to the thread', () => {
    renderPage([row({})]);
    const link = screen.getByText('Our launch plan').closest('a');
    expect(link?.getAttribute('href')).toBe('/chats/c/conv-1/t/thread-1');
    // The cell truncates; the full topic stays reachable on hover.
    expect(link?.getAttribute('title')).toBe('Our launch plan');
  });

  it('round with a story topic (no thread) links to the chat', () => {
    renderPage([row({ thread_root_id: null, topic_text: 'A story topic' })]);
    const link = screen.getByText('A story topic').closest('a');
    expect(link?.getAttribute('href')).toBe('/chats/c/conv-1');
  });

  it('round with no topic renders no label', () => {
    const { container } = renderPage([row({ topic_text: '' })]);
    expect(hrefs(container).filter((h) => h?.startsWith('/chats/'))).toEqual([]);
    expect(container.querySelector('span.truncate')).toBeNull();
  });

  it('round whose topic is unreadable (null) renders no label', () => {
    const { container } = renderPage([row({ topic_text: null })]);
    expect(hrefs(container).filter((h) => h?.startsWith('/chats/'))).toEqual([]);
    expect(container.querySelector('span.truncate')).toBeNull();
  });

  it('round in a chat no longer readable shows the topic as text with no link', () => {
    const { container } = renderPage([row({ conversation_id: null, thread_root_id: null })]);
    const el = screen.getByText('Our launch plan');
    expect(el.closest('a')).toBeNull();
    expect(el.getAttribute('title')).toBe('Our launch plan');
    expect(hrefs(container).filter((h) => h?.startsWith('/chats/'))).toEqual([]);
  });

  it('a deployed-client round row (null story_id and story_title) renders no /story/ link', () => {
    const { container } = renderPage([row({ topic_text: null })]);
    expect(hrefs(container).filter((h) => h?.startsWith('/story/'))).toEqual([]);
  });

  it('a /live row with a story title still links to /story/<id>', () => {
    const { container } = renderPage([
      row({
        id: 'l1',
        kind: 'live',
        round_id: null,
        conversation_id: null,
        thread_root_id: null,
        topic_text: null,
        story_id: 'story-9',
        story_title: 'My story',
      }),
    ]);
    expect(screen.getByText('My story').closest('a')?.getAttribute('href')).toBe('/story/story-9');
    expect(hrefs(container)).toContain('/story/story-9');
  });
});
