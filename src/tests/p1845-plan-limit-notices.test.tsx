// P1845: one early Mirror warning a month; no upgrade for Premium or for an unknown plan. P1892 removed transcription's.
import { STORE_APP_PLAN_LINE } from '../../supabase/functions/_shared/store-app-plan-line';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const store = vi.hoisted(() => ({ inApp: false }));
const auth = vi.hoisted(() => ({ userId: 'u1' as string | undefined }));
const fetchMyPlan = vi.fn();
const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react', () => ({ captureException }));
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => fetchMyPlan() }));
vi.mock('@/lib/store-app', async (orig) => ({ ...(await orig<typeof import('@/lib/store-app')>()), isStoreApp: () => store.inApp }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: auth.userId ? { id: auth.userId } : null }) }));

import type { MyPlan } from '@/app/data/plan-service';
import { planBannerLines } from '@/app/components/calls/call-plan-banner-model';
import { PlanLimitPrompt } from '@/app/components/plans/PlanLimitPrompt';
import { PlanUsageWarning } from '@/app/components/plans/PlanUsageWarning';
import { limitNotice, mirrorLevel, usageMonth, warningMessage } from '@/app/components/plans/plan-usage-model';
import { CALL_SCREEN_ATTR } from '@/app/components/calls/call-screen-layer';
import { __resetUsageWarningsForTests, checkPlanUsage } from '@/app/components/plans/plan-usage-warning';

const plan = (over: Partial<MyPlan> = {}): MyPlan => ({
  plan: 'free', enforced: true, mirror_used: 0, mirror_limit: 100, mirror_unlimited: false,
  meeting_minutes_used: 0, meeting_minutes_limit: 300, meeting_unlimited: false, renews_at: '2027-01-01T00:00:00Z',
  call_minutes_limit: 45, people_per_call_limit: 2, ...over,
});
const UPGRADE = { name: 'Upgrade to Premium' };
const MIRROR_NEAR = /You've used most of this month's Mirror messages\./;
const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);
const check = (...a: Parameters<typeof checkPlanUsage>) => act(async () => { await checkPlanUsage(...a); });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T12:00:00Z') });
  localStorage.clear();
  __resetUsageWarningsForTests();
  fetchMyPlan.mockReset();
  captureException.mockReset();
  store.inApp = false;
  auth.userId = 'u1';
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('the level', () => {
  it.each([[79, 'ok'], [80, 'near'], [99, 'near'], [100, 'used_up'], [120, 'used_up']])('%i of 100 is %s', (used, level) => {
    expect(mirrorLevel(plan({ mirror_used: used }))).toBe(level);
  });
  it('counts and restarts in UTC months, across the year end', () => {
    const now = new Date('2026-12-31T23:30:00-05:00'); // already January in UTC
    expect(usageMonth(now)).toBe('2027-01');
    expect(warningMessage(now)).toContain('starts again on February 1.');
    expect(warningMessage(new Date('2026-12-31T20:00:00Z'))).toContain('starts again on January 1.');
  });
});

describe('the early warning', () => {
  it('shows on Free with Upgrade and Not now, and not again after Not now and a reload', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    expect(screen.getByText(MIRROR_NEAR)).toBeTruthy();
    expect(screen.getByRole('link', UPGRADE).getAttribute('href')).toBe('/pricing?period=yearly');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    __resetUsageWarningsForTests(); // a reload: memory gone, storage kept
    later(60 * 60_000);
    await check('u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    expect(fetchMyPlan).toHaveBeenCalledTimes(1);
  });

  it('comes back the next month', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    later(20 * 24 * 60 * 60_000);
    await check('u1');
    expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
  });

  it.each([
    ['below 80%', plan({ mirror_used: 79 })],
    ['all used', plan({ mirror_used: 100 })],
    ['limits off', plan({ mirror_used: 90, enforced: false })],
    ['no limit for this account', plan({ mirror_used: 90, mirror_unlimited: true })],
    ['no answer', null],
  ])('says nothing: %s', async (_name, answer) => {
    fetchMyPlan.mockResolvedValue(answer);
    wrap(<PlanUsageWarning />);
    await check('u1');
    expect(fetchMyPlan).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('a Premium member (P1894) is warned with OK and no upgrade', async () => {
    fetchMyPlan.mockResolvedValue(plan({ plan: 'premium', mirror_used: 900, mirror_limit: 1000 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/upgrad|premium|\bteam\b/i);
  });

  it('the Android app says no upgrade', async () => {
    store.inApp = true;
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy();
    expect(document.body.textContent).toContain(STORE_APP_PLAN_LINE); // P1899: the one approved line, and no other upgrade wording
    expect(document.body.textContent!.replace(STORE_APP_PLAN_LINE, '')).not.toMatch(/upgrad|premium|\bteam\b/i);
  });

  it('another account in the same tab does not see it', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    auth.userId = 'u2';
    wrap(<PlanUsageWarning />);
    await check('u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('following Upgrade closes it', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    fireEvent.click(screen.getByRole('link', UPGRADE));
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('reads at most once per gap, and not from a hidden tab or signed out', async () => {
    fetchMyPlan.mockResolvedValue(plan());
    await check(undefined);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await check('u1');
    hidden.mockRestore();
    expect(fetchMyPlan).toHaveBeenCalledTimes(0);
    await check('u1');
    later(59_000);
    await check('u1');
    expect(fetchMyPlan).toHaveBeenCalledTimes(1);
    later(1_000);
    await check('u1');
    expect(fetchMyPlan).toHaveBeenCalledTimes(2);
  });

  it('a failed read is silent to the person, reported once, and tried again later', async () => {
    fetchMyPlan.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    later(61_000);
    await check('u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    expect(captureException).toHaveBeenCalledTimes(1);
    later(61_000);
    await check('u1');
    expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
  });
});

describe('over the call screen', () => {
  it('the card is inside the open call screen, and back on the page once it closes', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('u1');
    const screenEl = document.createElement('div');
    screenEl.setAttribute(CALL_SCREEN_ATTR, '');
    await act(async () => { document.body.appendChild(screenEl); });
    expect(screenEl.contains(screen.getByTestId('plan-usage-warning'))).toBe(true);
    await act(async () => { screenEl.remove(); });
    expect(screen.getByTestId('plan-usage-warning').isConnected).toBe(true);
  });
});

describe('at the limit', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  it('Free: says the messages are used up, with the upgrade', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 100 }));
    wrap(<PlanLimitPrompt />);
    expect(await screen.findByRole('link', UPGRADE)).toBeTruthy();
    expect(screen.getByText("You've used this month's Mirror messages.")).toBeTruthy();
  });
  it('replaces the early warning', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    const shown = wrap(<PlanUsageWarning />);
    await check('u1');
    expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 100 }));
    await act(async () => { shown.rerender(<MemoryRouter><PlanUsageWarning /><PlanLimitPrompt /></MemoryRouter>); });
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    expect(screen.getByTestId('mirror-plan-limit')).toBeTruthy();
  });
  it('Premium: no upgrade, and when it starts again', () => {
    const n = limitNotice(plan({ plan: 'premium', mirror_used: 1000, mirror_limit: 1000 }), now);
    expect(n.offerUpgrade).toBe(false);
    expect(n.message).toMatch(/Your allowance starts again on January 1\.$/);
  });
  it('plan unreadable: the limit, with no upgrade', async () => {
    fetchMyPlan.mockRejectedValue(new Error('down'));
    await act(async () => { wrap(<PlanLimitPrompt />); });
    expect(screen.getByText("You've used this month's Mirror messages.")).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('the call notice', () => {
  it('says the group-call reason once, under the last of several people', () => {
    const until = new Date(Date.now() + 200_000).toISOString();
    const lines = planBannerLines({ is_host: true, host_limited: true, ends_at: until, grace: [{ user_id: 'b', name: 'Ben', until }, { user_id: 'c', name: 'Cas', until }] }, 'a', Date.now(), false);
    expect(lines.map((l) => [l.key, l.detail])).toEqual([
      ['call-end', 'Free calls end after 45\u00a0minutes.'], ['grace-b', undefined], ['grace-c', 'To keep them in group calls, upgrade to Premium.'],
    ]);
  });
});
