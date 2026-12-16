/**
 * P1632 section 7: the Clarify events fire once each and carry no text, name or file name.
 * The events no other test asserted: clarify_draft_shown, clarify_question_shown, clarify_ticks_shown, clarify_stopped (once per draft, also after a reload),
 * clarify_lines_ticked, clarify_file_uploaded, the press's found values, and the mirror_drafted mark on story_created / story_saved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

import {
  notePress, trackFileFailed, trackFileUploaded, trackOnce, trackPressEnded, trackStoryCreated, trackTicked,
} from '@/app/pages/chat/clarify-analytics';

const SECRET_TEXT = 'My private reason about my sister';
const SECRET_FILE = 'divorce-notes-anna.pdf';
const calls = () => track.mock.calls.map((c) => c[0] as string);
const noText = () => {
  const all = JSON.stringify(track.mock.calls);
  expect(all).not.toContain('sister');
  expect(all).not.toContain('divorce');
  expect(all).not.toContain('anna');
};

beforeEach(() => {
  track.mockReset();
  localStorage.clear();
});

describe('once per draft and event, in this browser', () => {
  it.each(['clarify_draft_shown', 'clarify_question_shown', 'clarify_ticks_shown', 'clarify_stopped'] as const)('%s fires once for the same draft, also after a reload', async (event) => {
    trackOnce('draft-1', event, { half: 'story' });
    trackOnce('draft-1', event, { half: 'story' });
    vi.resetModules(); // a reload: the module is evaluated again, the browser's storage is not
    const reloaded = await import('@/app/pages/chat/clarify-analytics');
    expect(reloaded.trackOnce).not.toBe(trackOnce);
    reloaded.trackOnce('draft-1', event, { half: 'story' });
    expect(calls().filter((e) => e === event)).toHaveLength(1);
  });
  it('CONTROL: another draft counts again', () => {
    trackOnce('draft-1', 'clarify_draft_shown', { half: 'point' });
    trackOnce('draft-2', 'clarify_draft_shown', { half: 'point' });
    expect(calls()).toEqual(['clarify_draft_shown', 'clarify_draft_shown']);
  });
  it('the same draft counts each event once, separately', () => {
    trackOnce('draft-1', 'clarify_draft_shown', { half: 'point' });
    trackOnce('draft-1', 'clarify_ticks_shown', { count: 3 });
    expect(calls()).toEqual(['clarify_draft_shown', 'clarify_ticks_shown']);
  });
});

describe('no text in any event', () => {
  it('a file upload says its type and size band, never its name', () => {
    trackFileUploaded(new File(['x'.repeat(2048)], SECRET_FILE, { type: 'application/pdf' }));
    expect(track).toHaveBeenCalledWith('clarify_file_uploaded', { type: 'pdf', size: 'under_100kb' });
    noText();
  });
  it('a file of an unknown type is "other"; a big one says its band', () => {
    trackFileUploaded(new File([new Uint8Array(2 * 1024 * 1024)], 'x.weird'));
    expect(track).toHaveBeenCalledWith('clarify_file_uploaded', { type: 'other', size: 'under_8mb' });
  });
  it('a failed file says its code', () => {
    trackFileFailed('too_large');
    expect(track).toHaveBeenCalledWith('clarify_stopped', { kind: 'file', code: 'too_large' });
  });
  it('ticks are a count', () => {
    trackTicked(2);
    expect(track).toHaveBeenCalledWith('clarify_lines_ticked', { count: 2 });
  });
  it('story_created and story_saved carry mirror_drafted and counts, never the story text', () => {
    trackStoryCreated({ storyId: 's1', text: SECRET_TEXT, visibility: 'private', linked: true, pointId: 'p1' });
    expect(calls()).toEqual(['story_created', 'story_saved']);
    expect(track.mock.calls[0][1]).toMatchObject({ story_id: 's1', mirror_drafted: true, word_count: 6, has_points: true, linked_point_id: 'p1' });
    expect(track.mock.calls[1][1]).toMatchObject({ story_id: 's1', mirror_drafted: true, char_count: SECRET_TEXT.length });
    noText();
  });
});

describe('a press is counted once, with what it found', () => {
  it.each([
    [{ point: true, story: true }, 'both'], [{ point: true, story: false }, 'point'], [{ point: false, story: true }, 'story'],
    [{ point: false, story: false }, 'neither'], [undefined, 'not_read'],
  ] as const)('found %j is "%s"', (found, word) => {
    notePress('press-1', 'message');
    trackPressEnded('press-1', found);
    trackPressEnded('press-1', found); // the run answers again (a poll): nothing more
    expect(track.mock.calls).toEqual([['clarify_press', { place: 'message', found: word }]]);
  });
  it('a draft that is not a press counts nothing', () => {
    trackPressEnded('not-a-press', { point: true, story: false });
    expect(track).not.toHaveBeenCalled();
  });
});
