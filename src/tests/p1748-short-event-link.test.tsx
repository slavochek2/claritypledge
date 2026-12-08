/**
 * @file p1748-short-event-link.test.tsx
 * @description P1748 put meeting links on `/m/:code`, where the short event link (`/m/<first 8 hex of the event id>`)
 * already lived. Both share one route: 8 hex digits still go to the event room, anything else is a meeting.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const db = vi.hoisted(() => ({ from: vi.fn(), result: { data: null as unknown, error: null as unknown } }));
vi.mock('@/lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'gte', 'lte', 'limit']) chain[m] = () => chain;
  chain.maybeSingle = () => Promise.resolve(db.result);
  return { supabase: { from: (t: string) => { db.from(t); return chain; } } };
});
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div data-testid="focus-header" /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
function renderAt(code: string) {
  return render(
    <MemoryRouter initialEntries={[`/m/${code}`]}>
      <Routes>
        <Route path="/m/:code" element={<MeetingLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.value = { user: null, isLoading: false, sessionChecked: true };
  db.result = { data: null, error: null };
});

describe('/m/:code shared by the short event link and meeting links', () => {
  it('8 hex digits: looks the event up and goes to its room, signed out, with no meeting call', async () => {
    db.result = { data: { slug: 'tuesday-talk' }, error: null };
    renderAt('0F8E9A1B');
    expect((await screen.findByTestId('where')).textContent).toBe('/events/tuesday-talk/room');
    expect(db.from).toHaveBeenCalledWith('events');
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('8 hex digits with no such event: the event "not found" page, not a meeting state', async () => {
    renderAt('0f8e9a1b');
    expect(await screen.findByText('Meeting not found')).toBeTruthy();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('a 22-character code is a meeting link and never queries events', () => {
    renderAt('Ab3_x-9QzLm2Pq7Rs0TuVw');
    expect(db.from).not.toHaveBeenCalled();
    expect(screen.queryByText('Meeting not found')).toBeNull();
  });
});
