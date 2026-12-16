/**
 * P1632 round 13: Publish to chat when the chat card is gone (server refusal `card_gone`: the story stays linked to the point, visibility unlocked).
 * The owner is told in one line and the thread is read again, so the badge and the button read Private / Publish. And while Publish is out,
 * the button wears the busy look, as the point's Publish does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke: vi.fn() }, auth: { getSession: vi.fn() } } }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { StoryPublishRow } from '@/app/pages/chat/ClarifyStoryTurns';
import * as copy from '@/app/pages/chat/clarify-copy';

const story = (over: Record<string, unknown> = {}) =>
  mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words', story_tags: [], visibility: 'private', is_latest_story: true, link_point_id: 'p1', ...over })!;
const draw = (onChanged = vi.fn()) => {
  render(<MemoryRouter><StoryPublishRow draft={story({ to_chat: true })} all={[]} userId="user-id-1" onChanged={onChanged} /></MemoryRouter>);
  return onChanged;
};
const press = async () => {
  await act(async () => { fireEvent.click(screen.getByTestId('clarify-publish-s')); await new Promise((r) => setTimeout(r, 10)); });
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Publish to chat when the card is gone', () => {
  it('says the card is gone and the story will be private, in one line, and reads the thread again', async () => {
    rpc.mockResolvedValue({ data: { status: 'refused', code: 'card_gone' }, error: null });
    const changed = draw();
    await press();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(copy.CARD_GONE_TEXT);
    expect(toast.error).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it('after the reread (to_chat false, no partner) the button reads Publish and the badge Private', () => {
    render(<MemoryRouter><StoryPublishRow draft={story({ to_chat: false })} all={[]} userId="user-id-1" onChanged={() => undefined} /></MemoryRouter>);
    expect(screen.getByTestId('clarify-publish-s').textContent).toBe(copy.PUBLISH_MIRROR_LABEL);
  });
  it('CONTROL: an unknown refusal still says the general failure', async () => {
    rpc.mockResolvedValue({ data: { status: 'refused', code: 'something_new' }, error: null });
    draw();
    await press();
    expect(toast).toHaveBeenCalledWith(copy.CLARIFY_FAILED_TOAST);
  });
});

describe('Publish while it is out', () => {
  it('wears the busy look (dimmed, aria-disabled) like the point\'s Publish, and drops it when the answer comes', async () => {
    let answer: (v: unknown) => void = () => undefined;
    rpc.mockImplementation(() => new Promise((r) => { answer = r; }));
    draw();
    const button = screen.getByTestId('clarify-publish-s');
    const dimmed = () => button.className.split(/\s+/).includes('opacity-50'); // the bare class, not the variant's disabled: one
    expect(dimmed()).toBe(false);
    await act(async () => { fireEvent.click(button); });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(dimmed()).toBe(true);
    await act(async () => { answer({ data: { status: 'refused', code: 'changed' }, error: null }); await new Promise((r) => setTimeout(r, 10)); });
    expect(dimmed()).toBe(false);
  });
});
