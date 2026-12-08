/**
 * @file p1801-chats-first.test.tsx
 * @description P1801: signed in, Chats is the first tab and where "/" lands; Home becomes Feed, second.
 * Pins the tab order on both surfaces, the "/" redirect for every readiness state (query and hash ride
 * along, invite links still reach the landing), the signed-out guard on /chats, the /home legacy
 * redirect, and the empty Chats screen's actions (one primary, P955).
 *
 * The rendered bar and sidebar labels are pinned in p1512-shell.test.tsx; the empty state inside the
 * real chat list (first load, folders) in p1512-chat-ui.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/chats/*" element={<HomeRoute><Where /></HomeRoute>} />
        <Route path="/home/*" element={<HomeLegacyRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  readiness.state = 'signed-in';
});

describe('P1801 order and names', () => {
  it('the phone bar is Chats · Feed · Events · Artifacts', () => {
    expect(PHONE_TAB_IDS).toEqual(['chats', 'feed', 'events', 'artifacts']);
  });

  it('the desktop sidebar is Chats · Feed · Events · Artifacts · My Profile', () => {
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
  it('signed out, /chats goes to the feed', () => {
    readiness.state = 'signed-out';
    renderAt('/chats');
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

describe('P1801 empty Chats actions', () => {
  const renderEmpty = (props: Partial<Parameters<typeof ChatsEmptyState>[0]> = {}) => {
    const onFindPeople = vi.fn();
    const view = render(
      <MemoryRouter>
        <ChatsEmptyState onFindPeople={onFindPeople} {...props} />
      </MemoryRouter>,
    );
    return { onFindPeople, view };
  };

  it('says where chats will show, offers Find people and See the feed', () => {
    const { onFindPeople } = renderEmpty();
    expect(screen.getByTestId('chats-empty')).toHaveTextContent('Your chats will show here');
    fireEvent.click(screen.getByRole('button', { name: 'Find people' }));
    expect(onFindPeople).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'See the feed' })).toHaveAttribute('href', '/feed');
  });

  it('without a New meeting action there is no New meeting button, and Find people is the one primary', () => {
    const { view } = renderEmpty();
    expect(screen.queryByRole('button', { name: 'New meeting' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Find people' })).toHaveAttribute('data-variant', 'primary');
    assertOnePrimary(view.container);
  });

  it('with a New meeting action, New meeting is the one primary and Find people steps down', () => {
    const onNewMeeting = vi.fn();
    const { view } = renderEmpty({ onNewMeeting });
    const meeting = screen.getByRole('button', { name: 'New meeting' });
    expect(meeting).toHaveAttribute('data-variant', 'primary');
    expect(screen.getByRole('button', { name: 'Find people' })).not.toHaveAttribute('data-variant', 'primary');
    // New meeting comes first.
    const order = Array.from(view.container.querySelectorAll('button, a')).map((el) => el.textContent?.trim());
    expect(order).toEqual(['New meeting', 'Find people', 'See the feed']);
    assertOnePrimary(view.container);
    fireEvent.click(meeting);
    expect(onNewMeeting).toHaveBeenCalledTimes(1);
  });

  it('the primary is the only full-width action (Solution 4), with or without New meeting', () => {
    for (const props of [{}, { onNewMeeting: vi.fn() }]) {
      const { view } = renderEmpty(props);
      const actions = [...screen.getAllByRole('button'), screen.getByRole('link', { name: 'See the feed' })];
      const full = actions.filter((el) => el.className.split(/\s+/).includes('w-full'));
      expect(full).toHaveLength(1);
      expect(full[0]).toHaveAttribute('data-variant', 'primary');
      view.unmount();
    }
  });

  it('no action is a white or grey button: the secondaries are the blue-bordered outline', () => {
    renderEmpty({ onNewMeeting: vi.fn() });
    for (const el of [screen.getByRole('button', { name: 'Find people' }), screen.getByRole('link', { name: 'See the feed' })]) {
      expect(el.className).toContain('border-blue-600');
    }
  });

  it('every action is at least 44px tall', () => {
    renderEmpty({ onNewMeeting: vi.fn() });
    for (const el of [...screen.getAllByRole('button'), screen.getByRole('link', { name: 'See the feed' })]) {
      expect(el.className).toContain('min-h-11');
    }
  });
});
