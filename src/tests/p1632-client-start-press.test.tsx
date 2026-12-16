/**
 * P1632 round 12: a story button's press (useStartStory), driven for real; only the database, the session and the browser's tab are answered here.
 * - A press that REOPENS the owner's thread (the server answers started + reopened, no draft) opens that thread, counts no new press, starts no run.
 * - Where links leave in a new tab and the fallback is a form on this page, the press never flashes a blank tab open and shut.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const h = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn(), invoke: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc, functions: { invoke: h.invoke }, auth: { getSession: h.session } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { analytics } from '@/lib/mixpanel';
import { LinksInNewTabContext } from '@/app/components/shared/links-in-new-tab';
import { useStartStory } from '@/app/pages/chat/use-start-story';
import { resetClarifyAvailability, seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';

const formOpened = vi.fn();
function Press() {
  const start = useStartStory();
  return <button onClick={() => start({ kind: 'for_story', storyId: 's1' }, formOpened, 'story_page')}>+ Add a point</button>;
}
function Path() {
  const l = useLocation();
  return <p data-testid="path">{l.pathname}{l.search}</p>;
}
const mount = (newTab = false) => render(
  <MemoryRouter initialEntries={['/story/s1']}>
    <LinksInNewTabContext.Provider value={newTab}><Press /></LinksInNewTabContext.Provider>
    <Path />
  </MemoryRouter>,
);
const press = async () => {
  fireEvent.click(screen.getByText('+ Add a point'));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const answer = (data: object) => h.rpc.mockImplementation(async (name: string) => (name === 'clarify_start_story' ? { data, error: null } : { data: null, error: null }));
const presses = () => vi.mocked(analytics.track).mock.calls.filter((c) => c[0] === 'clarify_press');

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  resetClarifyAvailability();
  seedClarifyAvailability(true);
  h.session.mockResolvedValue({ data: { session: { user: { id: 'user-id-1' } } } });
  h.invoke.mockResolvedValue({ data: null, error: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a press that reopens the owner\'s thread', () => {
  it('opens that thread, counts no press and starts no run', async () => {
    answer({ status: 'started', thread_root_id: 'root-1', mirror_conversation_id: 'conv-m', draft_id: null, state: null, reopened: true });
    mount();
    await press();
    expect(screen.getByTestId('path').textContent).toContain('conv-m');
    expect(presses()).toEqual([]);
    expect(h.invoke).not.toHaveBeenCalled();
    expect(formOpened).not.toHaveBeenCalled();
  });
  it('CONTROL: a new start counts one press', async () => {
    answer({ status: 'started', thread_root_id: 'root-1', mirror_conversation_id: 'conv-m', draft_id: null, state: null });
    mount();
    await press();
    expect(presses()).toEqual([['clarify_press', { place: 'story_page', found: 'not_read' }]]);
  });
});

describe('links leave in a new tab and the fallback is the form on this page', () => {
  it('no blank tab opens (and none is closed again) when the Mirror cannot draft: the form opens here', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => ({ close: vi.fn(), location: { href: '' }, opener: {} }) as unknown as Window);
    answer({ status: 'unverified' });
    mount(true);
    await press();
    expect(open).not.toHaveBeenCalled();
    expect(formOpened).toHaveBeenCalledTimes(1);
  });
  it('CONTROL: where links stay in this tab, the Mirror still opens here', async () => {
    answer({ status: 'started', thread_root_id: 'root-1', mirror_conversation_id: 'conv-m', draft_id: null, state: null });
    mount(false);
    await press();
    expect(screen.getByTestId('path').textContent).toContain('conv-m');
  });
});
