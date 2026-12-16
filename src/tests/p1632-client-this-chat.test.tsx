/**
 * P1632 decision 33: a story that goes to (or sits under) a chat card reads "This chat" where the visibility says "Private", with the same icon. Elsewhere "Private" stays.
 * The Mirror's draft card and its published card are drawn here through the thread's own view.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }), functions: { invoke: vi.fn() }, auth: { getSession: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/app/data/chat-ui-helpers', async () => ({ ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')), loadAttachment: async () => null }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import { VisibilityBadge } from '@/app/components/shared/visibility-badge';
import * as copy from '@/app/pages/chat/clarify-copy';

const story = (over: Record<string, unknown> = {}): ClarifyDraft => mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words', story_tags: [], visibility: 'private', is_latest_story: true, link_point_id: 'pt', ...over })!;
const view = (drafts: ClarifyDraft[]) => render(
  <MemoryRouter>
    <ClarifyDraftsView drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1" mentionedId={null} onMention={() => undefined} onReload={() => undefined} first last
      actions={{ onRetry: vi.fn(), onAnother: vi.fn(), onPick: vi.fn(), onChanged: vi.fn() } as never} />
  </MemoryRouter>,
);
const header = () => screen.getByTestId('clarify-story-header-s');

afterEach(cleanup);

describe('the story card in the Mirror', () => {
  it.each([
    ['a draft locked to its private point', { visibility_locked: true }],
    ['a draft whose visibility can still change', {}],
  ])('%s, started from a chat card: "This chat", not "Private"', (_, over) => {
    view([story({ to_chat: true, ...over })]);
    expect(header().textContent).toContain(copy.VISIBILITY_CHAT_LABEL);
    expect(header().textContent).not.toContain(copy.VISIBILITY_PRIVATE_LABEL);
  });
  it('a published story from a chat card: its badge is named "This chat"', () => {
    view([story({ to_chat: true, story_published: true, published_story_id: 'x' })]);
    const badge = header().querySelector('[role="img"]');
    expect(badge?.getAttribute('aria-label')).toMatch(new RegExp(`^${copy.VISIBILITY_CHAT_LABEL}:`));
  });
  it('a story for a point that was published to a chat (Publish to chat) also reads "This chat"', () => {
    const point = mapDraft({ id: 'p', state: 'done', kind: 'point', point: { id: 'pt', statement: 'S', owner_position: null }, source_kind: 'dm', published: [{ conversation_id: 'c', message_id: 'm' }] })!;
    view([point, story({ visibility_locked: true })]);
    expect(header().textContent).toContain(copy.VISIBILITY_CHAT_LABEL);
  });
  it('CONTROL: a story that goes nowhere but the Mirror says "Private"', () => {
    view([story({ visibility_locked: true })]);
    expect(header().textContent).toContain(copy.VISIBILITY_PRIVATE_LABEL);
    expect(header().textContent).not.toContain(copy.VISIBILITY_CHAT_LABEL);
  });
  it('CONTROL: a public story says "Public" even from a chat card', () => {
    view([story({ to_chat: true, visibility: 'public', visibility_locked: true })]);
    expect(header().textContent).toContain(copy.VISIBILITY_PUBLIC_LABEL);
  });
});

describe('the shared badge', () => {
  it('"Private" stays everywhere that does not say otherwise', () => {
    render(<VisibilityBadge visibility="private" showLabel />);
    expect(screen.getByText('Private')).toBeTruthy();
  });
  it('a chat story: "This chat", the same lock icon slot', () => {
    render(<VisibilityBadge visibility="private" showLabel chat />);
    expect(screen.getByText(copy.VISIBILITY_CHAT_LABEL)).toBeTruthy();
    expect(screen.queryByText('Private')).toBeNull();
  });
});
