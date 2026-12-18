// P1822: upgrade prompt, the in-call grace banner, the Mirror plan_limit line and the transcription-limit notice.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const fetchCallPlanState = vi.fn();
const FREE_USED_UP = { plan: 'free', enforced: true, mirror_used: 100, mirror_limit: 100, transcription_minutes_used: 240, transcription_minutes_limit: 240 };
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
import { TranscriptionLimitNotice } from '@/app/components/plans/TranscriptionLimitNotice';
import { isPlanLimitError, signalTranscriptionPlanLimit, dismissTranscriptionPlanLimit } from '@/app/contexts/room-capture-plan-limit';

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('UpgradePrompt', () => {
  it('shows the message and one Upgrade link to /pricing', () => {
    wrap(<UpgradePrompt message="Hello" />);
    expect(screen.getByText('Hello')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Upgrade to Premium' });
    expect(link.getAttribute('href')).toBe('/pricing');
  });
  it('keeps the period', () => {
    wrap(<UpgradePrompt message="Hello" period="yearly" />);
    expect(screen.getByRole('link', { name: 'Upgrade to Premium' }).getAttribute('href')).toBe('/pricing?period=yearly');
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
  it('host sees the 90-minute notice only within 10 minutes of the end; nothing when the host is not limited', () => {
    const near = planBannerLines({ is_host: true, host_limited: true, ends_at: iso(540_000), grace: [] }, 'a', NOW);
    expect(near[0].message).toBe('This call ends in 9:00.');
    expect(near[0].detail).toBe('Free calls end after 90\u00a0minutes.');
    expect(near[0].showUpgrade).toBe(true);
    expect(planBannerLines({ is_host: true, host_limited: true, ends_at: iso(700_000), grace: [] }, 'a', NOW)).toEqual([]);
    expect(planBannerLines({ is_host: true, host_limited: false, ends_at: iso(60_000), grace: [] }, 'a', NOW)).toEqual([]);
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
    expect(screen.getByText(/The call will end for Ben in 5:00/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText(/The call will end for Ben in 4:57/)).toBeTruthy();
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
    expect((await screen.findByRole('link', { name: 'Upgrade to Premium' })).getAttribute('href')).toBe('/pricing');
  });
  it('control: capped still shows its own line, no Upgrade', () => {
    mirrorStatus = 'capped';
    wrap(<MirrorReplyState messageId="m1" name="Mirror" />);
    expect(screen.queryByRole('link', { name: 'Upgrade to Premium' })).toBeNull();
  });
});

describe('transcription plan limit', () => {
  it('recognises the 402 slice error only', () => {
    expect(isPlanLimitError(new Error('transcribe-slice 402: plan_limit'))).toBe(true);
    expect(isPlanLimitError(new Error('transcribe-slice 410: This room has ended'))).toBe(false);
  });
  it('notice appears on signal and goes on dismiss', async () => {
    wrap(<TranscriptionLimitNotice />);
    expect(screen.queryByText("This month's transcription time is used up.")).toBeNull();
    act(() => signalTranscriptionPlanLimit());
    expect(screen.getByText("This month's transcription time is used up.")).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Upgrade to Premium' })).toBeTruthy();
    act(() => dismissTranscriptionPlanLimit());
    expect(screen.queryByText("This month's transcription time is used up.")).toBeNull();
  });
});
