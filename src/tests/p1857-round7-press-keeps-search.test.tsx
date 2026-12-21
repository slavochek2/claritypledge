/**
 * @file p1857-round7-press-keeps-search.test.tsx
 * @description P1857 round 7 (found by the walk): on a phone, the search having the focus hides the Send bar. Pressing a
 * result used to move the focus out of the search first, so the bar came back, the list moved under the pointer and the
 * press missed. A press on a button in the list now leaves the focus where it is; the click still picks.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import type { EligibleRoundTopic } from '@/app/data/call-listening-types';

const topics: EligibleRoundTopic[] = [{ kind: 'story', id: 's1', label: 'A walk along the river', text: 'A walk along the river', tags: [], from: 'own' }];

describe('round 7: pressing a result keeps the search focused', () => {
  it('a press on a row does not take the focus, a press in the search does, and the click picks', () => {
    const onSelect = vi.fn();
    render(<MemoryRouter><ListeningTopicPicker topics={topics} loading={false} failed={false} onRetry={() => undefined} selected={null} viewerId="u1" partnerId="u2" onSelect={onSelect} /></MemoryRouter>);
    const row = screen.getByTestId('listening-topic-story-s1');
    expect(fireEvent.mouseDown(row), 'the row press is kept from moving the focus').toBe(false);
    expect(fireEvent.mouseDown(screen.getByTestId('listening-topic-search')), 'the search still takes a press').toBe(true);
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });
});
