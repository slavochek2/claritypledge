/** P1555: the rule that hides Help, on its own: every menu asks useHelpVisible, whatever the width. */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ visible: true, session: null as string | null }));
vi.mock('@/app/hooks/use-support-access', () => ({ useSupportAccess: () => ({ visible: h.visible, aiEnabled: true, loaded: true }) }));
vi.mock('@/app/contexts/live-session-context', () => ({ useLiveSession: () => ({ activeSessionCode: h.session }) }));

import { useHelpVisible } from '@/app/components/layout/app-shell/help-entry';

const helpOn = (path: string) => renderHook(() => useHelpVisible(), {
  wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
}).result.current;

beforeEach(() => { h.visible = true; h.session = null; });

it.each(['/chats', '/feed', '/live', '/events/x', '/letter/abc?done=1'])('Help shows on %s', (p) => expect(helpOn(p)).toBe(true));
it.each(['/letter/abc', '/letters/drafts/1', '/live/AB12', '/events/x/room', '/events/x/ready', '/events/x/meet', '/events/x/host', '/events/x/close'])(
  'no Help on %s', (p) => expect(helpOn(p)).toBe(false));
it('no Help anywhere while a live session runs', () => {
  h.session = 'AB12';
  for (const p of ['/chats', '/live', '/feed']) expect(helpOn(p)).toBe(false);
});
it('no Help for someone who cannot see Support, signed-out visitors included', () => {
  h.visible = false;
  expect(helpOn('/chats')).toBe(false);
});
