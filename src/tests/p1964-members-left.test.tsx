/**
 * @file p1964-members-left.test.tsx
 * @description P1964: the Members list of a group or meeting has a second part, "Left": who was in and is not now.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ members: vi.fn(), rpc: vi.fn(), authors: vi.fn(), remove: vi.fn(), info: vi.fn() }));
// The real service, over a stand-in for the server: circle_members and circle_left are the only two reads.
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/app/data/db-error-logger', () => ({ throwDbError: (_c: string, _e: unknown, message: string) => { throw new Error(message); } }));
vi.mock('@/app/data/meeting-service', () => ({ getMeetingInfo: h.info }));
vi.mock('@/app/data/group-service', () => ({ removeFromGroup: h.remove, getGroupCreator: vi.fn(async () => null), addGroupPeople: vi.fn(), GroupLimitError: class extends Error {} }));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: h.authors }));
vi.mock('@/app/pages/chat/group/AddGroupPeopleDialog', () => ({ AddGroupPeopleDialog: ({ onClose }: { onClose: () => void }) => <button onClick={onClose}>close add</button> }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'p-me' } } }) }));

import { MembersDialog } from '@/app/pages/chat/group/MembersDialog';

type Left = { profile_id: string; is_guest: boolean };
const NAMES: Record<string, string> = { 'p-me': 'Me Test', 'p-ben': 'Ben Test', 'p-gia': 'Gia Guest', 'p-rob': 'Rob Test' };
const LONG = 'Maximiliana Alexandrina Featherstonehaugh-Montgomery of the Long Name';
const gia = { profile_id: 'p-gia', is_guest: true };
const rob = { profile_id: 'p-rob', is_guest: false };

let members: string[];
let left: Left[] | Error;
beforeEach(() => {
  vi.clearAllMocks();
  members = ['p-me', 'p-ben'];
  left = [gia, rob];
  h.info.mockResolvedValue({ code: 'C', isHost: true, members: 2, cap: 30 });
  h.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'circle_members') return { data: members, error: null };
    if (fn === 'circle_left') return left instanceof Error ? { data: null, error: { message: left.message } } : { data: left, error: null };
    throw new Error(`unexpected ${fn}`);
  });
  // Rows come back in the database's own order, never the asked one. Everyone has a slug, guests too.
  h.authors.mockImplementation(async (ids: string[]) => [...ids].sort().reverse().filter((id) => NAMES[id]).map((id) => ({ id, name: NAMES[id], slug: `s-${id}`, avatarUrl: null, avatarColor: null, hasPledged: false })));
  h.remove.mockResolvedValue(undefined);
});

const open = async () => {
  render(<MemoryRouter><MembersDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
  await screen.findByText('Ben Test');
};
const part = () => screen.findByRole('region', { name: 'Left' });
const leftNames = () => screen.queryAllByTestId('group-left').map((r) => r.textContent);
const memberNames = () => screen.getAllByTestId('group-member').map((r) => r.textContent);

describe('P1964: who left', () => {
  it('is listed under the members, most recent first; the title counts the members only', async () => {
    await open();
    const region = await part();
    // Named once, by its heading: a screen reader does not hear "Left" three times.
    expect(region).toHaveAttribute('aria-labelledby', within(region).getByRole('heading', { name: 'Left' }).id);
    expect(region).not.toHaveAttribute('aria-label');
    expect(within(region).getByRole('list')).not.toHaveAccessibleName();
    expect(within(region).getAllByRole('listitem').map((r) => within(r).getByTitle(/./).textContent)).toEqual(['Gia Guest', 'Rob Test']);
    expect(screen.getByText('Members · 2')).toBeInTheDocument();
    const last = screen.getAllByTestId('group-member').at(-1) as HTMLElement;
    expect(last.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a guest is marked and is plain text though the profile has an address; a registered person is a link', async () => {
    await open();
    await part();
    const [g, r] = screen.getAllByTestId('group-left') as [HTMLElement, HTMLElement];
    expect(within(g).getByText('guest')).toBeInTheDocument();
    expect(within(g).queryByRole('link')).toBeNull();
    expect(within(r).queryByText('guest')).toBeNull();
    expect(within(r).getByRole('link')).toHaveAttribute('href', expect.stringContaining('s-p-rob'));
  });

  it('has no buttons, also for the host', async () => {
    await open();
    expect(within(await part()).queryAllByRole('button')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Remove Ben Test' })).toBeInTheDocument(); // control
  });

  it('a long name is cut and "guest" stays whole', async () => {
    NAMES['p-gia'] = LONG;
    try {
      await open();
      await part();
      expect(screen.getByTitle(LONG)).toHaveClass('truncate');
      expect(screen.getByText('guest')).toHaveClass('shrink-0');
    } finally {
      NAMES['p-gia'] = 'Gia Guest';
    }
  });

  it('is not there when nobody left', async () => {
    left = [];
    await open();
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith('circle_left', { p_conversation: 'g1' }));
    expect(screen.queryByRole('region', { name: 'Left' })).toBeNull();
    expect(screen.queryByText('Left')).toBeNull();
  });

  it('a read that fails leaves the members as they are and says nothing about who left', async () => {
    left = new Error('no');
    await open();
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith('circle_left', { p_conversation: 'g1' }));
    expect(memberNames()).toHaveLength(2);
    expect(screen.getByText('Members · 2')).toBeInTheDocument();
    expect(screen.queryByText('Left')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('someone who is a member again shows only there, even if the two reads disagree', async () => {
    members = ['p-me', 'p-ben', 'p-rob'];
    await open();
    await part();
    expect(leftNames()).toEqual([expect.stringContaining('Gia Guest')]);
    expect(memberNames().filter((n) => n?.includes('Rob Test'))).toHaveLength(1);
  });
});

describe('P1964: both parts stay right in the open box', () => {
  it('the host removes someone: they move to Left', async () => {
    left = [];
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Ben Test' }));
    left = [{ profile_id: 'p-ben', is_guest: false }];
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(within(await part()).getByText('Ben Test')).toBeInTheDocument();
    expect(memberNames()).toEqual([expect.stringContaining('Me Test')]);
    expect(screen.getByText('Members · 1')).toBeInTheDocument();
  });

  it('a slow first read of who left never undoes the newer one', async () => {
    let first: (v: unknown) => void = () => undefined;
    const usual = h.rpc.getMockImplementation() as (fn: string) => Promise<unknown>;
    let asked = 0;
    h.rpc.mockImplementation((fn: string) => (fn === 'circle_left' && ++asked === 1 ? new Promise((r) => { first = r; }) : usual(fn)));
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Ben Test' }));
    left = [{ profile_id: 'p-ben', is_guest: false }];
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await part();
    first({ data: [], error: null });
    await new Promise((r) => setTimeout(r, 30));
    expect(within(await part()).getByText('Ben Test')).toBeInTheDocument();
  });

  it('someone is added back: they move up to the members', async () => {
    await open();
    await part();
    await userEvent.click(await screen.findByRole('button', { name: 'Add people' }));
    members = ['p-me', 'p-ben', 'p-rob'];
    left = [gia];
    await userEvent.click(screen.getByRole('button', { name: 'close add' }));
    expect(await screen.findByText('Members · 3')).toBeInTheDocument();
    await waitFor(() => expect(leftNames()).toEqual([expect.stringContaining('Gia Guest')]));
    expect(memberNames().some((n) => n?.includes('Rob Test'))).toBe(true);
  });
});
