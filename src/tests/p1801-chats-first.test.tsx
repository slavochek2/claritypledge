/**
 * @file p1801-chats-first.test.tsx
 * @description P1801: signed in, Chats is the first tab and where "/" lands; Home becomes Feed, second.
 * Pins the tab order on both surfaces, the "/" redirect for every readiness state (query and hash ride
 * along, invite links still reach the landing), the signed-out guard on /chats (P1946: log in and come back), the /home legacy
 * redirect, and the empty Chats screen's actions (one primary, P955).
 *
 * The rendered bar and sidebar labels are pinned in p1512-shell.test.tsx; the empty state inside the
 * real chat list (first load, folders) in p1512-chat-ui.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, parsePath, useLocation } from 'react-router-dom';
import { assertOnePrimary } from './p955-assertions';

const readiness = vi.hoisted(() => ({ state: 'signed-in' as 'pending' | 'signed-in' | 'signed-out' | 'profile-error' }));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: readiness.state, retry: () => {} }) }));

import { HomeLegacyRedirect, HomeRedirect, HomeRoute } from '@/app/routes/home-redirect';
import {
  CHATS_PATH,
  FEED_PATH,
  PHONE_TAB_IDS,
  SIDEBAR_ENTRY_IDS,
  isShellEntryActive,
} from '@/app/components/layout/app-shell/shell-nav';
import { ChatsEmptyState } from '@/app/pages/chat/ChatsEmptyState';

/** Prints where the router ended up, so a redirect is asserted by its destination, not its markup. */
function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}${l.hash}`}</p>;
}

let visits = 0;
/** `key`: the history entry; a new one per visit unless given. */
function renderAt(url: string, key = `visit-${++visits}`) {
  // Rebuilt on each call: a rerender with the same element object is skipped by React.
  const tree = () => (
    <MemoryRouter initialEntries={[{ ...parsePath(url), key }]}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/chats/*" element={<HomeRoute><Where /></HomeRoute>} />
        <Route path="/home/*" element={<HomeLegacyRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  return { ...render(tree()), tree };
}
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  readiness.state = 'signed-in';
});

describe('P1801 order and names', () => {
  it('the phone bar is Chats · Feed · Events · Artifacts', () => {
    expect(PHONE_TAB_IDS).toEqual(['chats', 'feed', 'events', 'artifacts']);
  });

  it('the desktop sidebar is Chats · Feed · Events · Artifacts · My Profile; Help is in the avatar menu (founder 2026-12-18)', () => {
    expect(SIDEBAR_ENTRY_IDS).toEqual(['chats', 'feed', 'events', 'artifacts', 'profile']);
  });

  it('Feed is /feed and lights only on the feed', () => {
    expect(FEED_PATH).toBe('/feed');
    expect(CHATS_PATH).toBe('/chats');
    expect(isShellEntryActive('feed', '/feed', null)).toBe(true);
    expect(isShellEntryActive('feed', '/chats', null)).toBe(false);
    expect(isShellEntryActive('chats', '/feed', null)).toBe(false);
  });
});

describe('P1801 landing on "/"', () => {
  it('signed in, "/" lands on Chats with the query and hash', () => {
    renderAt('/?utm=x#top');
    expect(where()).toBe('/chats?utm=x#top');
  });

  it('signed out, "/" lands on the feed with the query and hash, as before', () => {
    readiness.state = 'signed-out';
    renderAt('/?utm=x#top');
    expect(where()).toBe('/feed?utm=x#top');
  });

  it('signed in, an invite (?referrer=) or ?login= link still goes through the landing', () => {
    const first = renderAt('/?referrer=abc');
    expect(where()).toBe('/builders?referrer=abc');
    first.unmount();
    renderAt('/?login=1');
    expect(where()).toBe('/builders?login=1');
  });

  it('while the session restores it shows the loader and goes nowhere', () => {
    readiness.state = 'pending';
    renderAt('/');
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('if the profile cannot be read it shows the error with Try again', () => {
    readiness.state = 'profile-error';
    renderAt('/');
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load your account');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByTestId('where')).toBeNull();
  });
});

describe('P1801 other links are unchanged', () => {
  it('P1946: arriving signed out at /chats or a chat link goes to log in, with the way back', () => {
    readiness.state = 'signed-out';
    const first = renderAt('/chats');
    expect(where()).toBe('/login?redirect=%2Fchats');
    first.unmount();
    renderAt('/chats/c/abc?m=1');
    expect(where()).toBe('/login?redirect=%2Fchats%2Fc%2Fabc%3Fm%3D1');
  });

  it('P1946: a sign-in that ends inside Chats (Log out) goes to the feed, not to the login page', () => {
    const view = renderAt('/chats/c/abc');
    expect(where()).toBe('/chats/c/abc');
    readiness.state = 'signed-out';
    view.rerender(view.tree());
    expect(where()).toBe('/feed');
    // The layout is swapped when a session ends, so the guard itself can be a new one on the same page.
    readiness.state = 'signed-in';
    const before = renderAt('/chats', 'same-entry');
    before.unmount();
    view.unmount();
    readiness.state = 'signed-out';
    renderAt('/chats', 'same-entry');
    expect(where()).toBe('/feed');
  });

  it('signed in, /chats is Chats and /chats/c/:id stays on that chat', () => {
    const first = renderAt('/chats');
    expect(where()).toBe('/chats');
    first.unmount();
    renderAt('/chats/c/abc?m=1');
    expect(where()).toBe('/chats/c/abc?m=1');
  });

  it('/home links still go to /chats, keeping the rest of the path', () => {
    renderAt('/home/c/abc?m=1#x');
    expect(where()).toBe('/chats/c/abc?m=1#x');
  });
});

describe('P1801/P1852 empty Chats', () => {
  it('says where chats will show and offers one action, New meeting: filled, full width, at least 44px tall', () => {
    const onNewMeeting = vi.fn();
    const view = render(
      <MemoryRouter>
        <ChatsEmptyState onNewMeeting={onNewMeeting} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('chats-empty')).toHaveTextContent('Your chats will show here');
    // Founder: no Find people and no See the feed; "+" and the menu already have them.
    const actions = Array.from(view.container.querySelectorAll('button, a'));
    expect(actions.map((el) => el.textContent?.trim())).toEqual(['New meeting']);
    const meeting = screen.getByRole('button', { name: 'New meeting' });
    expect(meeting).toHaveAttribute('data-variant', 'primary');
    expect(meeting).toHaveClass('w-full', 'min-h-11');
    assertOnePrimary(view.container);
    fireEvent.click(meeting);
    expect(onNewMeeting).toHaveBeenCalledTimes(1);
  });
});
