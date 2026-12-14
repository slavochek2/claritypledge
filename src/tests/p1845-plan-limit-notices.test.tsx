// P1845: one early warning per allowance and month; no upgrade for Premium, for an unknown plan, or when the host ran out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { limitNotice, usageLevel, usageMonth, warningMessage } from '@/app/components/plans/plan-usage-model';
import { CALL_SCREEN_ATTR } from '@/app/components/calls/call-screen-layer';
import { TranscriptionLimitNotice } from '@/app/components/plans/TranscriptionLimitNotice';
import { signalTranscriptionPlanLimit, thenCheckUsage } from '@/app/contexts/room-capture-plan-limit';
import { __resetUsageWarningsForTests, checkPlanUsage } from '@/app/components/plans/plan-usage-warning';

const plan = (over: Partial<MyPlan> = {}): MyPlan => ({
  plan: 'free', enforced: true, mirror_used: 0, mirror_limit: 100, transcription_minutes_used: 0, transcription_minutes_limit: 240,
  call_minutes_limit: 90, people_per_call_limit: 2, ...over,
});
const UPGRADE = { name: 'Upgrade to Premium' };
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
    expect(usageLevel(plan({ mirror_used: used }), 'mirror')).toBe(level);
  });
  it('counts and restarts in UTC months, across the year end', () => {
    const now = new Date('2026-12-31T23:30:00-05:00'); // already January in UTC
    expect(usageMonth(now)).toBe('2027-01');
    expect(warningMessage('mirror', now)).toContain('starts again on February 1.');
    expect(warningMessage('mirror', new Date('2026-12-31T20:00:00Z'))).toContain('starts again on January 1.');
  });
});

describe('the early warning', () => {
  it.each([
    ['mirror', { mirror_used: 85 }, "You've used most of this month's Mirror messages."],
    ['transcription', { transcription_minutes_used: 200 }, "You've used most of this month's transcription time."],
  ] as const)('%s: shows on Free with Upgrade and Not now, and not again after Not now and a reload', async (kind, used, text) => {
    fetchMyPlan.mockResolvedValue(plan(used));
    wrap(<PlanUsageWarning />);
    await check(kind, 'u1');
    expect(screen.getByText(new RegExp(text))).toBeTruthy();
    expect(screen.getByRole('link', UPGRADE).getAttribute('href')).toBe('/pricing');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    __resetUsageWarningsForTests(); // a reload: memory gone, storage kept
    later(60 * 60_000);
    await check(kind, 'u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    expect(fetchMyPlan).toHaveBeenCalledTimes(1);
  });

  it('comes back the next month', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    later(20 * 24 * 60 * 60_000);
    await check('mirror', 'u1');
    expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
  });

  it.each([
    ['below 80%', plan({ mirror_used: 79 })],
    ['all used', plan({ mirror_used: 100 })],
    ['limits off', plan({ mirror_used: 90, enforced: false })],
    ['no answer', null],
  ])('says nothing: %s', async (_name, answer) => {
    fetchMyPlan.mockResolvedValue(answer);
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    expect(fetchMyPlan).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('a Premium member is warned with OK and no upgrade', async () => {
    fetchMyPlan.mockResolvedValue(plan({ plan: 'premium', mirror_used: 900, mirror_limit: 1000 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/upgrad|premium/i);
  });

  it('the Android app says no upgrade', async () => {
    store.inApp = true;
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/upgrad|premium/i);
  });

  it('another account in the same tab does not see it', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    auth.userId = 'u2';
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('following Upgrade closes it', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    fireEvent.click(screen.getByRole('link', UPGRADE));
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
  });

  it('reads at most once per gap, and not from a hidden tab or signed out', async () => {
    fetchMyPlan.mockResolvedValue(plan());
    await check('mirror', undefined);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await check('mirror', 'u1');
    hidden.mockRestore();
    expect(fetchMyPlan).toHaveBeenCalledTimes(0);
    for (let i = 0; i < 25; i++) { await check('transcription', 'u1'); later(13_000); } // the 25th slice comes 5 min 12 s after the first
    expect(fetchMyPlan).toHaveBeenCalledTimes(2);
  });

  it('a failed read is silent to the person, reported once, and tried again later', async () => {
    fetchMyPlan.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down')).mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    later(61_000);
    await check('mirror', 'u1');
    expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
    expect(captureException).toHaveBeenCalledTimes(1);
    later(61_000);
    await check('mirror', 'u1');
    expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
  });
});

describe('after a transcription slice', () => {
  it('accepted: checks the usage and passes the answer on; refused: checks nothing and still fails', async () => {
    fetchMyPlan.mockResolvedValue(plan({ transcription_minutes_used: 200 }));
    wrap(<PlanUsageWarning />);
    await expect(thenCheckUsage(Promise.reject(new Error('402')), 'u1')).rejects.toThrow('402');
    expect(fetchMyPlan).not.toHaveBeenCalled();
    await act(async () => { expect(await thenCheckUsage(Promise.resolve('told'), 'u1')).toBe('told'); });
    expect(await screen.findByTestId('plan-usage-warning')).toBeTruthy();
  });
});

describe('over the call screen', () => {
  it('the card is inside the open call screen, and back on the page once it closes', async () => {
    fetchMyPlan.mockResolvedValue(plan({ mirror_used: 85 }));
    wrap(<PlanUsageWarning />);
    await check('mirror', 'u1');
    const screenEl = document.createElement('div');
    screenEl.setAttribute(CALL_SCREEN_ATTR, '');
    await act(async () => { document.body.appendChild(screenEl); });
    expect(screenEl.contains(screen.getByTestId('plan-usage-warning'))).toBe(true);
    await act(async () => { screenEl.remove(); });
    expect(screen.getByTestId('plan-usage-warning').isConnected).toBe(true);
  });
  it('the transcription limit notice is inside it too, replaces the early warning, and closes as Upgrade is followed', async () => {
    const screenEl = document.createElement('div');
    screenEl.setAttribute(CALL_SCREEN_ATTR, '');
    document.body.appendChild(screenEl);
    try {
      fetchMyPlan.mockResolvedValue(plan({ transcription_minutes_used: 200 }));
      wrap(<><PlanUsageWarning /><TranscriptionLimitNotice /></>);
      await check('transcription', 'u1');
      expect(screen.getByTestId('plan-usage-warning')).toBeTruthy();
      fetchMyPlan.mockResolvedValue(plan({ transcription_minutes_used: 240 }));
      await act(async () => signalTranscriptionPlanLimit());
      expect(screen.queryByTestId('plan-usage-warning')).toBeNull();
      expect(screenEl.contains(screen.getByTestId('transcription-limit-notice'))).toBe(true);
      fireEvent.click(await screen.findByRole('link', UPGRADE));
      expect(screen.queryByTestId('transcription-limit-notice')).toBeNull();
    } finally {
      cleanup();
      screenEl.remove();
    }
  });
});

describe('at the limit', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  it('Free: the same words as before, with the upgrade', async () => {
    fetchMyPlan.mockResolvedValue(plan({ transcription_minutes_used: 240 }));
    wrap(<PlanLimitPrompt kind="transcription" />);
    expect(await screen.findByRole('link', UPGRADE)).toBeTruthy();
    expect(screen.getByText("This month's transcription time is used up.")).toBeTruthy();
  });
  it.each(['transcription', 'mirror'] as const)('Premium, %s: no upgrade, and when it starts again', (kind) => {
    const n = limitNotice(kind, plan({ plan: 'premium', mirror_used: 1000, mirror_limit: 1000, transcription_minutes_used: 2400, transcription_minutes_limit: 2400 }), now);
    expect(n.offerUpgrade).toBe(false);
    expect(n.message).toMatch(/Your allowance starts again on January 1\.$/);
  });
  it.each(['free', 'premium'] as const)("a %s guest with time left is told it is the host's", (p) => {
    expect(limitNotice('transcription', plan({ plan: p, transcription_minutes_used: 10 }), now))
      .toEqual({ message: "The host's transcription time for this month is used up.", offerUpgrade: false });
  });
  it('plan unreadable: the limit, with no upgrade', async () => {
    fetchMyPlan.mockRejectedValue(new Error('down'));
    await act(async () => { wrap(<PlanLimitPrompt kind="mirror" />); });
    expect(screen.getByText("You've used this month's Mirror messages.")).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('the call notice', () => {
  it('says the group-call reason once, under the last of several people', () => {
    const until = new Date(Date.now() + 200_000).toISOString();
    const lines = planBannerLines({ is_host: true, host_limited: true, ends_at: until, grace: [{ user_id: 'b', name: 'Ben', until }, { user_id: 'c', name: 'Cas', until }] }, 'a', Date.now(), false);
    expect(lines.map((l) => [l.key, l.detail])).toEqual([
      ['call-end', 'Free calls end after 90\u00a0minutes.'], ['grace-b', undefined], ['grace-c', 'To keep them in group calls, upgrade to Premium.'],
    ]);
  });
});
