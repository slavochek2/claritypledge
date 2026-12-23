/**
 * P1822 gate fixture: every plan-limit prompt rendered from the real components, with obviously fake data.
 * Dev-only route /tree/_gate/plan-prompts. Permanent render substrate for visual checks; do not prune.
 * P1845: the early warning itself needs a signed-in person; e2e/p1845-plan-usage-warning.spec.ts shows it in the app.
 */
import { UpgradePrompt } from '@/app/components/plans/upgrade-prompt';
import { hoursLeftMessage, hoursUsedMessage, limitNotice, warningMessage } from '@/app/components/plans/plan-usage-model';
import { CallPlanLines } from '@/app/components/calls/CallPlanLines';
import { planBannerLines } from '@/app/components/calls/call-plan-banner-model';
import type { CallPlanState, MyPlan } from '@/app/data/plan-service';

const NOW = Date.parse('2030-01-01T12:00:00Z');
const until = (s: number) => new Date(NOW + s * 1000).toISOString();
const person = (id: string, name: string, s = 272) => ({ user_id: id, name, until: until(s) });
const usedUp = (plan: MyPlan['plan']): MyPlan => ({
  plan, enforced: true, mirror_used: 1, mirror_limit: 1, mirror_unlimited: false, meeting_minutes_used: 300, meeting_minutes_limit: plan === 'free' ? 300 : 1800, meeting_unlimited: false,
  renews_at: '2030-02-01T00:00:00Z',
  call_minutes_limit: null, people_per_call_limit: null,
});

const CALLS: { title: string; state: CallPlanState; userId: string }[] = [
  { title: 'Call: host view', userId: 'host-id-0000', state: { is_host: true, host_limited: true, ends_at: until(420), grace: [person('user-id-1234', 'Test Person')] } },
  { title: 'Call: host, extra person only', userId: 'host-id-0000', state: { is_host: true, host_limited: true, ends_at: null, grace: [person('user-id-1234', 'Test Person')] } },
  { title: 'Call: host, call ending only', userId: 'host-id-0000', state: { is_host: true, host_limited: true, ends_at: until(420), grace: [] } },
  {
    title: 'Call: host, several people and a long name', userId: 'host-id-0000',
    state: { is_host: true, host_limited: true, ends_at: until(420), grace: [person('user-id-1234', 'Test Person'), person('user-id-5678', 'Maximiliana Testerina-Featherstonehaugh the Third', 291), person('user-id-9999', 'Third Person', 30)] },
  },
  { title: "Call: extra person's view", userId: 'user-id-1234', state: { is_host: false, host_limited: true, ends_at: until(420), grace: [person('user-id-1234', 'Test Person')] } },
];

const LIMITS: { title: string; plan: MyPlan }[] = [
  { title: 'Mirror limit: Free', plan: usedUp('free') },
  { title: 'Mirror limit: Premium', plan: usedUp('premium') },
];

export function GateFixture() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-4">
      {CALLS.map((c) => (
        <section key={c.title}>
          <h2 className="mb-2 text-sm font-semibold">{c.title}</h2>
          <div className="rounded-lg bg-neutral-900 py-6"><CallPlanLines lines={planBannerLines(c.state, c.userId, NOW)} /></div>
        </section>
      ))}
      {LIMITS.map((l) => {
        const { message, offerUpgrade } = limitNotice(l.plan, new Date(NOW));
        return (
          <section key={l.title}>
            <h2 className="mb-2 text-sm font-semibold">{l.title}</h2>
            <div className="rounded-lg border p-3"><UpgradePrompt align="start" message={message} showButton={offerUpgrade} /></div>
          </section>
        );
      })}
      {[hoursUsedMessage(usedUp('free'), new Date(NOW)), hoursUsedMessage(usedUp('premium'), new Date(NOW)), hoursLeftMessage(30), hoursLeftMessage(120)].map((t) => (
        <section key={t}><h2 className="mb-2 text-sm font-semibold">Meeting hours</h2><div className="rounded-lg border p-3 text-sm">{t}</div></section>
      ))}
      <section>
        <h2 className="mb-2 text-sm font-semibold">Early warning text</h2>
        <div className="rounded-lg border p-3"><UpgradePrompt message={warningMessage(new Date(NOW))} buttonVariant="outline" /></div>
      </section>
    </div>
  );
}
