// P1822: upgrade prompt, the in-call grace banner and the Mirror plan_limit line.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const fetchCallPlanState = vi.fn();
const FREE_USED_UP = { plan: 'free', enforced: true, mirror_used: 50, mirror_limit: 50, mirror_unlimited: false };
vi.mock('@/app/data/plan-service', () => ({ fetchCallPlanState: (...a: unknown[]) => fetchCallPlanState(...a), fetchMyPlan: () => Promise.resolve(FREE_USED_UP) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'a' } }) }));

let mirrorStatus: string | undefined;
vi.mock('@/app/pages/chat/mirror-state', () => ({
  useMirror: () => ({ statusFor: () => mirrorStatus, requestReply: vi.fn() }),
}));

import { UpgradePrompt } from '@/app/components/plans/upgrade-prompt';
import { CallPlanBanner } from '@/app/components/calls/CallPlanBanner';
import { formatCountdown, planBannerLines } from '@/app/components/calls/call-plan-banner-model';
import { MirrorReplyState } from '@/app/pages/chat/MirrorReplyState';

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('UpgradePrompt', () => {
  it('shows the message and one Upgrade to Premium link that names yearly by default (P1894)', () => {
    wrap(<UpgradePrompt message="Hello" />);
    expect(screen.getByText('Hello')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Upgrade to Premium' });
    expect(link.getAttribute('href')).toBe('/pricing?period=yearly');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
  it.each(['monthly', 'yearly'] as const)('keeps the period: %s (P1894)', (period) => {
    wrap(<UpgradePrompt message="Hello" period={period} />);
    expect(screen.getByRole('link', { name: 'Upgrade to Premium' }).getAttribute('href')).toBe(`/pricing?period=${period}`);
  });
});

describe('call plan banner text', () => {
  const NOW = Date.parse('2026-12-11T10:00:00Z');
  const iso = (ms: number) => new Date(NOW + ms).toISOString();
  it('formats m:ss', () => {
    expect(formatCountdown(300_000)).toBe('5:00');
    expect(formatCountdown(61_000)).toBe('1:01');
    expect(formatCountdown(-5)).toBe('0:00');
  });
  it('host sees each graced person, with Upgrade', () => {
    const lines = planBannerLines({ is_host: true, host_limited: true, ends_at: null, grace: [{ user_id: 'b', name: 'Ben', until: iso(300_000) }] }, 'a', NOW);
    expect(lines).toEqual([{ key: 'grace-b', showUpgrade: true, message: 'The call will end for Ben in 5:00.', detail: 'To keep them in group calls, upgrade to Premium.' }]);
  });
  it('the graced person sees their own line, no Upgrade; others see nothing', () => {
    const state = { is_host: false, host_limited: true, grace: [{ user_id: 'b', name: 'Ben', until: iso(125_000) }] };
    expect(planBannerLines(state, 'b', NOW)).toEqual([{ key: 'grace-b', showUpgrade: false, message: 'Your time in this call ends in 2:05.', detail: "The host's free plan allows one-on-one calls." }]);
    expect(planBannerLines(state, 'c', NOW)).toEqual([]);
  });
  it('a Free host sees the 45-minute notice within 10 minutes of the end, with Upgrade', () => {
    const near = planBannerLines({ is_host: true, host_limited: true, ends_at: iso(540_000), grace: [] }, 'a', NOW);
    expect(near[0].message).toBe('This call ends in 9:00.');
    expect(near[0].detail).toBe('Free calls end after 45\u00a0minutes.');
    expect(near[0].showUpgrade).toBe(true);
    expect(planBannerLines({ is_host: true, host_limited: true, ends_at: iso(700_000), grace: [] }, 'a', NOW)).toEqual([]);
  });
  // P1892 (founder, 2026-12-24): before, nobody but a Free host was told that a call was about to stop.
  it.each([
    ['a guest of a Free host', { is_host: false, host_limited: true }],
    ['a Premium host', { is_host: true, host_limited: false }],
    ['a guest of a Premium host', { is_host: false, host_limited: false }],
  ])('%s sees the end 5 minutes before it, with no plan and no Upgrade', (_who, who) => {
    const at = (ms: number) => planBannerLines({ ...who, ends_at: iso(ms), grace: [] }, 'x', NOW);
    expect(at(300_000)).toEqual([{ key: 'call-end', message: 'This call ends in 5:00.', showUpgrade: false }]);
    expect(at(301_000)).toEqual([]);
    expect(at(0)).toEqual([]);
  });
  it('someone no longer in the call sees nothing', () => {
    expect(planBannerLines({}, 'a', NOW)).toEqual([]);
  });
});

describe('CallPlanBanner (polling and countdown)', () => {
  beforeEach(() => { vi.useFakeTimers(); fetchCallPlanState.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('polls every 15s and counts down each second', async () => {
    const until = new Date(Date.now() + 300_000).toISOString();
    fetchCallPlanState.mockResolvedValue({ is_host: true, host_limited: true, ends_at: null, grace: [{ user_id: 'b', name: 'Ben', until }] });
    wrap(<CallPlanBanner conversationId="conv" userId="a" active />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetchCallPlanState).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain('The call will end for Ben in 5:00.'); // the clock is its own element (P1892)
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole('status').textContent).toContain('The call will end for Ben in 4:57.');
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(fetchCallPlanState).toHaveBeenCalledTimes(2);
    // Blue-bordered in a call: the one filled button is the round's own step (P1857 D19).
    expect(screen.getByRole('link', { name: 'Upgrade to Premium' })).toHaveClass('border-blue-500', 'bg-neutral-900');
  });

  it('reads nothing when not in a call', async () => {
    wrap(<CallPlanBanner conversationId="conv" userId="a" active={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(fetchCallPlanState).not.toHaveBeenCalled();
  });
});

describe('Mirror plan_limit', () => {
  it('shows the used-up line with Upgrade', async () => {
    mirrorStatus = 'plan_limit';
    wrap(<MirrorReplyState messageId="m1" name="Mirror" />);
    expect(screen.getByText("You've used this month's Mirror messages.")).toBeTruthy();
    expect((await screen.findByRole('link', { name: 'Upgrade to Premium' })).getAttribute('href')).toBe('/pricing?period=yearly');
  });
  it('control: capped still shows its own line, no Upgrade', () => {
    mirrorStatus = 'capped';
    wrap(<MirrorReplyState messageId="m1" name="Mirror" />);
    expect(screen.queryByRole('link', { name: 'Upgrade to Premium' })).toBeNull();
  });
});
