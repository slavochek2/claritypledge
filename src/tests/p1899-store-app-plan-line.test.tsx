// P1899: wherever a browser offers this person an upgrade, the Android store app says the one approved line instead, as
// plain text. Who is offered nothing in a browser gets nothing extra in the app. The call lines and the Mirror's limit
// are in p1840-store-app-no-upgrade, the pricing page in p1738-store-app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MyPlan } from '@/app/data/plan-service';

const h = vi.hoisted(() => ({ inApp: false, plan: null as unknown, isHost: true }));
vi.mock('@/lib/store-app', async (orig) => ({ ...(await orig<typeof import('@/lib/store-app')>()), isStoreApp: () => h.inApp }));
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => Promise.resolve(h.plan), fetchBilling: () => Promise.resolve(null), fetchCallPlanState: () => Promise.resolve({ host_limited: true, is_host: h.isHost }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'a' }, session: { user: { id: 'a' } }, isLoading: false }) }));
vi.mock('@/app/components/plans/plan-usage-warning', () => ({
  dismissUsageWarning: vi.fn(), withdrawUsageWarning: vi.fn(),
  useUsageWarnings: () => [{ userId: 'a', plan: (h.plan as MyPlan).plan }],
}));

import { CallPlanLines } from '@/app/components/calls/CallPlanLines';
import { CallRecordPanel } from '@/app/components/calls/CallRecordPanel';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { MeetingHoursUsed } from '@/app/components/plans/MeetingHoursUsed';
import { PlanLimitPrompt } from '@/app/components/plans/PlanLimitPrompt';
import { PlanUsageWarning } from '@/app/components/plans/PlanUsageWarning';
import { warningMessage } from '@/app/components/plans/plan-usage-model';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import { UsagePage } from '@/app/pages/usage-page';

const LINE = "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.";
const plan = (name: MyPlan['plan']): MyPlan => ({
  plan: name, enforced: true, mirror_used: 50, mirror_limit: 50, mirror_unlimited: false, meeting_minutes_used: 300, meeting_minutes_limit: 300,
  meeting_unlimited: false, renews_at: '2030-02-01T00:00:00Z', call_minutes_limit: null, people_per_call_limit: null,
});
const show = async (ui: React.ReactElement) => { await act(async () => { render(<MemoryRouter>{ui}</MemoryRouter>); }); };
const payLinks = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '').filter((to) => /pricing|offers|program|donate|stripe|claritypledge/.test(to));

/** `text`: the whole text in the app for a Free member. */
const PLACES: { name: string; ui: () => React.ReactElement; text: string }[] = [
  { name: 'meeting hours used up', ui: () => <MeetingHoursUsed who="own" />, text: `You've used this month's 5 hours of meetings. They renew on February 1.${LINE}See usage` },
  { name: 'meeting hours used up, on the call screen', ui: () => <MeetingHoursUsed who="own" dark />, text: `You've used this month's 5 hours of meetings. They renew on February 1.${LINE}See usage` },
  { name: 'Mirror messages used up', ui: () => <PlanLimitPrompt />, text: `You've used this month's Mirror messages.${LINE}` },
  { name: 'Usage page', ui: () => <UsagePage />, text: `Free plan${LINE}Meetings you host5 hours of 5 hours usedTranscription includedMirror messages50 of 50 used` },
];

beforeEach(() => { h.inApp = true; h.isHost = true; h.plan = plan('free'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each(PLACES)('$name', ({ name, ui, text }) => {
  const words = () => (name === 'Usage page' ? screen.getByTestId('usage').textContent : document.body.textContent);
  it('app, Free: the limit and the line, nothing more, and no way to a payment', async () => {
    await show(ui());
    expect(words()).toBe(text);
    expect(payLinks()).toEqual([]);
  });
  it('app, Premium: no line', async () => {
    h.plan = plan('premium');
    await show(ui());
    expect(screen.queryByText(LINE)).toBeNull();
    expect(payLinks()).toEqual([]);
  });
  it('browser, Free: the button, no line', async () => {
    h.inApp = false;
    await show(ui());
    expect(screen.queryByText(LINE)).toBeNull();
    expect(payLinks()).toEqual(['/pricing?period=yearly']);
  });
});

describe('early Mirror warning', () => {
  it.each([[true, 'free', 1, 0, 'OK'], [true, 'premium', 0, 0, 'OK'], [false, 'free', 0, 1, 'Not now'], [false, 'premium', 0, 0, 'OK']] as const)('app %s, %s', async (inApp, name, lines, links, button) => {
    h.inApp = inApp;
    h.plan = plan(name);
    await show(<PlanUsageWarning />);
    expect(screen.queryAllByText(LINE)).toHaveLength(lines);
    expect(payLinks()).toHaveLength(links);
    expect(screen.getByRole('button').textContent).toBe(button);
    // The whole card, so no other word about buying can join it unseen.
    if (inApp) expect(screen.getByTestId('plan-usage-warning').textContent).toBe(`${warningMessage(new Date())}${lines ? LINE : ''}OK`);
  });
});

it('a plan that could not be read: the app adds nothing', async () => {
  h.plan = null;
  await show(<MeetingHoursUsed who="own" />);
  expect(screen.queryByText(LINE)).toBeNull();
});

it('a guest who cannot act reads no line', async () => {
  await show(<><MeetingHoursUsed who="host" /><CallPlanLines lines={[{ key: 'call-end', message: 'This call ends in 4:00.', showUpgrade: false }]} /></>);
  expect(screen.queryByText(LINE)).toBeNull();
});

describe('the recording panel', () => {
  const recording: CallRecording = { snapshot: { live: null, mine: { kind: 'off' } }, canRecord: true, onPhone: false, start: vi.fn(), stop: vi.fn() };
  const panel = () => show(<CallRecordPanel recording={recording} transcribe={null} conversationId="c1" onClose={vi.fn()} asDialog={false} />);
  it('app, host: what the plan lacks and the line', async () => {
    await panel();
    expect(screen.getByTestId('record-panel-plan').textContent).toBe(`${RECORDING_COPY.planHost}${LINE}`);
    expect(payLinks()).toEqual([]);
  });
  it('app, guest: no line', async () => {
    h.isHost = false;
    await panel();
    expect(screen.getByTestId('record-panel-plan').textContent).toBe(RECORDING_COPY.planOther);
  });
  it('browser, host: the button, no line', async () => {
    h.inApp = false;
    await panel();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(payLinks()).toEqual(['/pricing?period=yearly']);
  });
});

it('in a call the line is said once, below the lines and outside their scrolling area', async () => {
  await show(<CallPlanLines lines={[1, 2, 3].map((n) => ({ key: `grace-${n}`, message: `Line ${n}`, showUpgrade: true }))} />);
  const line = screen.getByText(LINE);
  expect(line.closest('.overflow-y-auto')).toBeNull();
  expect(line.previousElementSibling?.classList.contains('overflow-y-auto')).toBe(true);
  expect(payLinks()).toEqual([]);
});

it('only the line under a call notice changes its layout: every other notice keeps the browser row', async () => {
  const row = () => screen.getByTestId('call-plan-banner').className.includes('sm:flex-row');
  const notice = (showUpgrade: boolean) => <CallPlanLines lines={[{ key: 'call-end', message: 'This call ends in 4:00.', showUpgrade }]} />;
  await show(notice(true));
  expect(row()).toBe(false);
  for (const [inApp, showUpgrade] of [[true, false], [false, true], [false, false]] as const) {
    cleanup();
    h.inApp = inApp;
    await show(notice(showUpgrade));
    expect(row()).toBe(true);
  }
});

it.each([['call notice', () => <CallPlanLines lines={[{ key: 'call-end', message: 'This call ends in 4:00.', showUpgrade: true }]} />], ['hours used up', () => <MeetingHoursUsed who="own" />], ['Mirror limit', () => <PlanLimitPrompt />]] as const)('the line is read out when it appears: %s', async (_, ui) => {
  await show(ui());
  expect(screen.getByText(LINE).closest('[role="status"]')).not.toBeNull();
});
