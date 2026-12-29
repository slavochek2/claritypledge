/**
 * P1979: what a person set on the topic votes stays on screen until the server has it, and stars tapped while signed out
 * never replace a rating the account already has, on /topics and in the evening close alike.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const db = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, user: { id: 'user-id-1234' } as null | { id: string } }));
vi.mock('@/app/data/topic-voting', async (orig) => ({
  ...(await orig<typeof import('@/app/data/topic-voting')>()),
  getOpenTopics: vi.fn(async () => db.rows.map((r) => ({ ...r }))),
  rateTopic: vi.fn(async () => true),
  setMyVotesPublic: vi.fn(),
  getMyPhotoChoice: vi.fn(),
}));
vi.mock('@/app/data/api', () => ({ getUpcomingEvents: vi.fn(async () => []) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: db.user, isLoading: false }) }));
vi.mock('@/app/components/seo', () => ({ SEO: () => null }));

import { TopicsPage } from '@/app/pages/topics-page';
import { TopicVotingList } from '@/app/components/topics/topic-parts';
import { getMyPhotoChoice, rateTopic, setMyVotesPublic } from '@/app/data/topic-voting';

const topic = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: `Topic ${id}`, why: null, track: 'room', source: 'host', myRating: null, myIsPublic: null, ratingAvg: null, ratingCount: null, voters: null, author: null, ...over,
});
function answers<T>() {
  const waiting: Array<(v: T) => void> = [];
  return { next: () => new Promise<T>((r) => { waiting.push(r); }), give: (i: number, v: T) => act(async () => { waiting[i](v); await Promise.resolve(); }), count: () => waiting.length };
}
const box = () => screen.getByLabelText('Hide my photo on my votes');

describe.each([
  ['/topics', () => <MemoryRouter><TopicsPage /></MemoryRouter>],
  ['the evening close', () => <MemoryRouter><TopicVotingList /></MemoryRouter>],
])('P1979 on %s', (_name, ui) => {
  let saves: ReturnType<typeof answers<boolean>>;
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    db.user = { id: 'user-id-1234' };
    db.rows = [topic('a', { myRating: 4, myIsPublic: true, ratingAvg: 4, ratingCount: 1, voters: [] }), topic('b')];
    saves = answers<boolean>();
    vi.mocked(setMyVotesPublic).mockImplementation(() => saves.next());
    vi.mocked(getMyPhotoChoice).mockResolvedValue(null);
  });

  it('a first read that answers during the save does not undo the press', async () => {
    const reads = answers<boolean | null>();
    vi.mocked(getMyPhotoChoice).mockImplementation(() => reads.next());
    render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(box());
    await waitFor(() => expect(saves.count()).toBe(1));
    expect(box()).toBeChecked();
    await reads.give(0, true); // sent before the press: "show my photo"
    expect(box()).toBeChecked();
    await saves.give(0, true);
    expect(box()).toBeChecked();
  });

  it('a save that fails puts back what the server has', async () => {
    vi.mocked(getMyPhotoChoice).mockResolvedValue(true);
    render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(box());
    await waitFor(() => expect(saves.count()).toBe(1));
    await saves.give(0, false);
    await waitFor(() => expect(box()).not.toBeChecked());
  });

  it('a save that breaks off does too, and the next press is still saved', async () => {
    vi.mocked(getMyPhotoChoice).mockResolvedValue(true);
    vi.mocked(setMyVotesPublic).mockRejectedValueOnce(new Error('offline'));
    render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(box());
    await waitFor(() => expect(box()).not.toBeChecked());
    fireEvent.click(box());
    await waitFor(() => expect(saves.count()).toBe(1));
    await saves.give(0, true);
    expect(box()).toBeChecked();
  });

  it('a press still waiting when the person signs out is not saved, and is gone when they come back', async () => {
    const { rerender } = render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(box()); // being saved
    fireEvent.click(box()); // waiting
    fireEvent.click(box()); // waiting: hide
    await waitFor(() => expect(saves.count()).toBe(1));
    db.user = null;
    rerender(ui());
    await saves.give(0, false);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    db.user = { id: 'user-id-1234' };
    rerender(ui());
    await waitFor(() => expect(box()).not.toBeChecked());
    expect(saves.count()).toBe(1);
  });

  it('two quick presses are saved one after the other, and the last one stays', async () => {
    render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(box());
    fireEvent.click(box());
    expect(box()).not.toBeChecked();
    await waitFor(() => expect(saves.count()).toBe(1));
    await saves.give(0, true);
    expect(box()).not.toBeChecked(); // the first save's answer does not show through
    await waitFor(() => expect(saves.count()).toBe(2));
    await saves.give(1, true);
    expect(vi.mocked(setMyVotesPublic).mock.calls).toEqual([[false], [true]]);
    expect(box()).not.toBeChecked();
  });

  it('nor do they when the person signs in with the page open', async () => {
    const mine = db.rows;
    db.user = null;
    db.rows = [topic('a'), topic('b')]; // signed out, the list carries nobody's ratings
    const { rerender } = render(ui());
    await screen.findByTestId('topic-list');
    fireEvent.click(screen.getAllByRole('radio', { name: '1 star' })[0]);
    fireEvent.click(screen.getAllByRole('radio', { name: '5 stars' })[1]);
    db.user = { id: 'user-id-1234' };
    db.rows = mine;
    rerender(ui());
    await waitFor(() => expect(rateTopic).toHaveBeenCalledWith('b', 5, true));
    expect(vi.mocked(rateTopic).mock.calls.map(([id]) => id)).toEqual(['b']);
  });

  it('stars tapped while signed out never replace a rating the account has', async () => {
    const kept = { a: 1, b: 5 };
    localStorage.setItem('p1347-guest-ratings', JSON.stringify({ at: Date.now(), r: kept })); // /topics
    sessionStorage.setItem('p1347-guest-ratings', JSON.stringify(kept)); // the close
    render(ui());
    await waitFor(() => expect(rateTopic).toHaveBeenCalledWith('b', 5, true));
    expect(vi.mocked(rateTopic).mock.calls.map(([id]) => id)).toEqual(['b']);
    await waitFor(() => expect(screen.getAllByRole('radio', { name: '4 stars' })[0]).toHaveAttribute('aria-checked', 'true'));
  });
});
