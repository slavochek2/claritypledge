/**
 * P1857 round 7, D94 (founder, on the choice's list: "hard to find? boxes in canvas?"): the list has headings, "In this chat",
 * "Your stories", "Your points", each only when it has something, then each canvas by its name, folded until pressed
 * (`aria-expanded`); a search opens every canvas that holds a hit. The arrow that opens a picked point says "Show all" /
 * "Show less".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { EligibleRoundTopic } from '@/app/data/call-listening-types';
import { TopicChoiceList } from '@/app/pages/chat/call/TopicChoiceList';
import type { CanvasPicker } from '@/app/pages/chat/call/canvas-topic-filter';
import { TopicOpenMark } from '@/app/pages/chat/call/TopicOpenMark';

afterEach(cleanup);

const chatPoint: EligibleRoundTopic = { kind: 'point', id: 'p-chat', label: 'Shared in the chat', from: 'chat' };
const ownStory: EligibleRoundTopic = { kind: 'story', id: 's-own', label: 'My story', from: 'own' };
const ownPoint: EligibleRoundTopic = { kind: 'point', id: 'p-own', label: 'My point', from: 'own' };
const canvasPoint = (id: string, canvasId: string, label: string, title: string): EligibleRoundTopic => ({
  kind: 'point', id, label, canvas: { id: canvasId, name: `n_${canvasId}`, title, ownerId: 'me', ownerName: 'Me', box: 'canvas:solution' } as never,
});
const picker = (topics: EligibleRoundTopic[]): CanvasPicker => ({ topics, searchHits: null, hasMore: false, loading: false, onLoadMore: vi.fn(), onQueryChange: vi.fn() });

const draw = (topics: EligibleRoundTopic[], canvas?: CanvasPicker) => render(
  <TopicChoiceList topics={topics} loading={false} canvas={canvas} viewerId="me" changing={false} onPick={vi.fn()} onClose={vi.fn()} />,
);
const headings = () => screen.queryAllByTestId(/^listening-topic-group-/).map((g) => g.querySelector('p')!.textContent);

describe('P1857 round 7, D94: the choice list', () => {
  it('has the three headings in order, each with its own rows', () => {
    draw([ownPoint, chatPoint, ownStory]);
    expect(headings()).toEqual(['In this chat', 'Your stories', 'Your points']);
    expect(within(screen.getByTestId('listening-topic-group-chat')).getByTestId('listening-topic-point-p-chat')).toBeTruthy();
    expect(within(screen.getByTestId('listening-topic-group-stories')).getByTestId('listening-topic-story-s-own')).toBeTruthy();
    expect(within(screen.getByTestId('listening-topic-group-points')).getByTestId('listening-topic-point-p-own')).toBeTruthy();
  });

  it('draws a heading only when it has something', () => {
    draw([ownStory]);
    expect(headings()).toEqual(['Your stories']);
  });

  it('a canvas is folded until its name is pressed, and folds again', () => {
    draw([chatPoint], picker([canvasPoint('p-c1', 'c1', 'Clinics first', 'Zebra plan')]));
    const heading = screen.getByTestId('listening-canvas-heading-c1');
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('listening-topic-point-p-c1')).not.toBeVisible();
    fireEvent.click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('listening-topic-point-p-c1')).toBeVisible();
    fireEvent.click(heading);
    expect(screen.getByTestId('listening-topic-point-p-c1')).not.toBeVisible();
  });

  it('a search opens every canvas that holds a hit, and lists only hits', () => {
    draw([chatPoint], picker([canvasPoint('p-c1', 'c1', 'Clinics first', 'Zebra plan'), canvasPoint('p-c2', 'c2', 'Report nobody reads', 'Other plan')]));
    fireEvent.change(screen.getByTestId('listening-topic-search'), { target: { value: 'clinics' } });
    expect(screen.getByTestId('listening-canvas-heading-c1')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('listening-topic-point-p-c1')).toBeVisible();
    expect(screen.queryByTestId('listening-canvas-group-c2')).toBeNull();
    expect(screen.queryByTestId('listening-topic-group-chat')).toBeNull();
  });
});

describe('P1857 round 7, D94: the arrow that opens a point says what it does', () => {
  it('"Show all" while closed, "Show less" while open', () => {
    const { rerender } = render(<TopicOpenMark open={false} />);
    expect(screen.getByTestId('topic-open-mark')).toHaveTextContent('Show all');
    rerender(<TopicOpenMark open />);
    expect(screen.getByTestId('topic-open-mark')).toHaveTextContent('Show less');
  });
});
