/**
 * @file p1892-usage-ui.test.tsx
 * @description P1892: why a meeting could not start (MeetingHoursUsed), and the Usage page.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  inApp: false,
  auth: { user: null as { id: string } | null, session: null as object | null, isLoading: false },
  fetchMyPlan: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock('@sentry/react', () => ({ captureException: h.captureException }));
vi.mock('@/auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => h.fetchMyPlan() }));
vi.mock('@/lib/store-app', async (orig) => ({ ...(await orig<typeof import('@/lib/store-app')>()), isStoreApp: () => h.inApp }));

import type { MyPlan } from '@/app/data/plan-service';
import { MeetingHoursUsed } from '@/app/components/plans/MeetingHoursUsed';
import { UsagePage } from '@/app/pages/usage-page';

const plan = (over: Partial<MyPlan> = {}): MyPlan => ({
  plan: 'free', enforced: true, mirror_used: 12, mirror_limit: 50, mirror_unlimited: false,
  meeting_minutes_used: 80, meeting_minutes_limit: 300, meeting_unlimited: false, renews_at: '2027-01-01T00:00:00Z',
  call_minutes_limit: 45, people_per_call_limit: 2, ...over,
});
const premium = (over: Partial<MyPlan> = {}) => plan({
  plan: 'premium', mirror_used: 250, mirror_limit: 500, meeting_minutes_used: 90, meeting_minutes_limit: 1800, ...over,
});
const UPGRADE = { name: 'Upgrade to Premium' };
const USAGE = { name: 'See usage' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T12:00:00Z') });
  h.inApp = false;
  h.auth = { user: { id: 'u1' }, session: { user: { id: 'u1' } }, isLoading: false };
  h.fetchMyPlan.mockReset();
  h.captureException.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('MeetingHoursUsed', () => {
  async function show(who: 'own' | 'host', onFollow?: () => void) {
    await act(async () => { render(<MemoryRouter><MeetingHoursUsed who={who} onFollow={onFollow} /></MemoryRouter>); });
  }

  it('own, on Free: the limit and renewal date, Usage and Upgrade', async () => {
    h.fetchMyPlan.mockResolvedValue(plan({ meeting_minutes_used: 300 }));
    const onFollow = vi.fn();
    await show('own', onFollow);
    expect(screen.getByRole('alert').textContent).toBe("You've used this month's 5 hours of meetings. They renew on January 1.");
    expect(screen.getByRole('link', USAGE).getAttribute('href')).toBe('/settings/usage');
    expect(screen.getByRole('link', UPGRADE).getAttribute('href')).toBe('/pricing');
    fireEvent.click(screen.getByRole('link', USAGE));
    expect(onFollow).toHaveBeenCalledTimes(1);
  });

  it('own, on Premium: Usage only', async () => {
    h.fetchMyPlan.mockResolvedValue(premium({ meeting_minutes_used: 1800 }));
    await show('own');
    expect(screen.getByRole('alert').textContent).toBe("You've used this month's 30 hours of meetings. They renew on January 1.");
    expect(screen.getByRole('link', USAGE)).toBeTruthy();
    expect(screen.queryByRole('link', UPGRADE)).toBeNull();
  });

  it('own, plan unreadable: no number and no Upgrade', async () => {
    h.fetchMyPlan.mockRejectedValue(new Error('down'));
    await show('own');
    expect(screen.getByRole('alert').textContent).toBe("You've used this month's meeting hours. They renew on January 1.");
    expect(screen.getByRole('link', USAGE)).toBeTruthy();
    expect(screen.queryByRole('link', UPGRADE)).toBeNull();
  });

  it('own, in the store app: Usage, no Upgrade', async () => {
    h.inApp = true;
    h.fetchMyPlan.mockResolvedValue(plan({ meeting_minutes_used: 300 }));
    await show('own');
    expect(screen.getByRole('link', USAGE)).toBeTruthy();
    expect(screen.queryByRole('link', UPGRADE)).toBeNull();
    expect(document.body.textContent).not.toMatch(/upgrad|premium/i);
  });

  it("the host's: says only that, with no link, and reads nobody's plan", async () => {
    h.fetchMyPlan.mockResolvedValue(plan());
    await show('host');
    expect(screen.getByRole('alert').textContent).toBe("The host has used this month's meeting hours.");
    expect(document.body.textContent).toBe("The host has used this month's meeting hours.");
    expect(screen.queryByRole('link')).toBeNull();
    expect(h.fetchMyPlan).not.toHaveBeenCalled();
  });
});

function Login() {
  const at = useLocation();
  return <div data-testid="login">{at.pathname}{at.search}</div>;
}

async function openUsage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/settings/usage']}>
        <Routes>
          <Route path="/settings/usage" element={<UsagePage />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

const meetings = () => within(screen.getByTestId('usage-meetings'));
const mirror = () => within(screen.getByTestId('usage-mirror'));
const bar = (row: ReturnType<typeof meetings>) => row.getByRole('progressbar').getAttribute('aria-valuenow');

describe('UsagePage', () => {
  it('Free: plan, both rows with their bars, the counting rule, the renewal date and Upgrade', async () => {
    h.fetchMyPlan.mockResolvedValue(plan());
    await openUsage();
    expect(screen.getByTestId('usage-plan').textContent).toBe('Free');
    expect(meetings().getByText('1 hour 20 minutes of 5 hours used')).toBeTruthy();
    expect(bar(meetings())).toBe('27');
    expect(mirror().getByText('12 of 50 used')).toBeTruthy();
    expect(bar(mirror())).toBe('24');
    expect(meetings().getByText("An hour is an hour, however many people join. Only the host's hours are used, and transcription is included.")).toBeTruthy();
    expect(screen.getByTestId('usage-renews').textContent).toBe('Renews on January 1.');
    expect(screen.getByTestId('usage-upgrade').getAttribute('href')).toBe('/pricing');
    expect(screen.queryByText('No monthly limit')).toBeNull();
    expect(h.fetchMyPlan).toHaveBeenCalledTimes(1);
  });

  it('Premium: its own limits and no Upgrade', async () => {
    h.fetchMyPlan.mockResolvedValue(premium());
    await openUsage();
    expect(screen.getByTestId('usage-plan').textContent).toBe('Premium');
    expect(meetings().getByText('1 hour 30 minutes of 30 hours used')).toBeTruthy();
    expect(bar(meetings())).toBe('5');
    expect(mirror().getByText('250 of 500 used')).toBeTruthy();
    expect(bar(mirror())).toBe('50');
    expect(screen.queryByTestId('usage-upgrade')).toBeNull();
  });

  it('past the limit: the bar stays full', async () => {
    h.fetchMyPlan.mockResolvedValue(plan({ meeting_minutes_used: 345 }));
    await openUsage();
    expect(meetings().getByText('5 hours 45 minutes of 5 hours used')).toBeTruthy();
    expect(bar(meetings())).toBe('100');
  });

  it('exempt from the hours only: that row has no limit, the Mirror keeps its bar', async () => {
    h.fetchMyPlan.mockResolvedValue(plan({ meeting_unlimited: true }));
    await openUsage();
    expect(meetings().getByText('No monthly limit')).toBeTruthy();
    expect(meetings().getByText('1 hour 20 minutes used')).toBeTruthy();
    expect(meetings().queryByRole('progressbar')).toBeNull();
    expect(mirror().queryByText('No monthly limit')).toBeNull();
    expect(bar(mirror())).toBe('24');
    expect(screen.getByTestId('usage-renews').textContent).toBe('Renews on January 1.');
    expect(screen.getByTestId('usage-upgrade')).toBeTruthy(); // Premium still raises the Mirror's limit
  });

  it('exempt from the Mirror limit only: that row has no limit, the hours keep their bar', async () => {
    h.fetchMyPlan.mockResolvedValue(plan({ mirror_unlimited: true }));
    await openUsage();
    expect(mirror().getByText('No monthly limit')).toBeTruthy();
    expect(mirror().getByText('12 used')).toBeTruthy();
    expect(mirror().queryByRole('progressbar')).toBeNull();
    expect(meetings().queryByText('No monthly limit')).toBeNull();
    expect(bar(meetings())).toBe('27');
    expect(screen.getByTestId('usage-upgrade')).toBeTruthy(); // Premium still raises the hours
  });

  it('exempt from everything: no limit on both rows, no Upgrade, and nothing "renews"', async () => {
    h.fetchMyPlan.mockResolvedValue(plan({ meeting_unlimited: true, mirror_unlimited: true }));
    await openUsage();
    expect(screen.getAllByText('No monthly limit')).toHaveLength(2);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('usage-upgrade')).toBeNull();
    expect(screen.getByTestId('usage-renews').textContent).toBe('Counting starts again on January 1.');
  });

  it('the store app: no Upgrade, the usage as anywhere', async () => {
    h.inApp = true;
    h.fetchMyPlan.mockResolvedValue(plan());
    await openUsage();
    expect(bar(meetings())).toBe('27');
    expect(screen.queryByTestId('usage-upgrade')).toBeNull();
    expect(screen.queryByRole('link', UPGRADE)).toBeNull();
  });

  it.each([
    ['throws', () => h.fetchMyPlan.mockRejectedValueOnce(new Error('down'))],
    ['answers nothing', () => h.fetchMyPlan.mockResolvedValueOnce(null)],
  ])('a read that %s offers Try again, which reads again', async (_name, fail) => {
    fail();
    h.fetchMyPlan.mockResolvedValueOnce(plan());
    await openUsage();
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load your usage.");
    expect(screen.queryByTestId('usage')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(screen.getByTestId('usage-plan').textContent).toBe('Free');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(h.fetchMyPlan).toHaveBeenCalledTimes(2);
  });

  it('signed in while the profile could not be read: the page still answers', async () => {
    h.auth = { user: null, session: { user: { id: 'u1' } }, isLoading: false };
    h.fetchMyPlan.mockResolvedValue(plan());
    await openUsage();
    expect(screen.getByTestId('usage-plan').textContent).toBe('Free');
  });

  it('signed out: goes to sign-in and comes back here', async () => {
    h.auth = { user: null, session: null, isLoading: false };
    await openUsage();
    expect(screen.getByTestId('login').textContent).toBe('/login?redirect=%2Fsettings%2Fusage');
    expect(h.fetchMyPlan).not.toHaveBeenCalled();
  });

  it('while the sign-in is still being read, it sends nobody away', async () => {
    h.auth = { user: null, session: null, isLoading: true };
    await openUsage();
    expect(screen.queryByTestId('login')).toBeNull();
    expect(h.fetchMyPlan).not.toHaveBeenCalled();
  });
});
