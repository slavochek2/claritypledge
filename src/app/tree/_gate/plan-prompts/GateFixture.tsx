/**
 * P1822 gate fixture: every plan-limit prompt rendered from the real components, with obviously fake data.
 * Dev-only route /tree/_gate/plan-prompts. Permanent render substrate for visual checks; do not prune.
 */
import { useEffect } from 'react';
import { UpgradePrompt } from '@/app/components/plans/upgrade-prompt';
import { TranscriptionLimitNotice } from '@/app/components/plans/TranscriptionLimitNotice';
import { signalTranscriptionPlanLimit } from '@/app/contexts/room-capture-plan-limit';
import { planBannerLines } from '@/app/components/calls/call-plan-banner-model';

const NOW = Date.parse('2030-01-01T12:00:00Z');
const until = (s: number) => new Date(NOW + s * 1000).toISOString();

export function GateFixture() {
  useEffect(() => { signalTranscriptionPlanLimit(); }, []);
  const hostLines = planBannerLines(
    { is_host: true, host_limited: true, ends_at: until(420), grace: [{ user_id: 'user-id-1234', name: 'Test Person', until: until(272) }] },
    'host-id-0000', NOW,
  );
  const guestLines = planBannerLines(
    { is_host: false, host_limited: true, ends_at: until(420), grace: [{ user_id: 'user-id-1234', name: 'Test Person', until: until(272) }] },
    'user-id-1234', NOW,
  );
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold">Call: host view</h2>
        <div className="flex flex-col items-center gap-2 rounded-lg bg-neutral-900 px-4 py-6 text-center" data-testid="call-plan-banner">
          {hostLines.map((l, i) => <UpgradePrompt key={l.key} onDark testId={`call-plan-${l.key}`} message={l.message} showButton={i === hostLines.length - 1} />)}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold">Call: graced person's view</h2>
        <div className="flex flex-col items-center gap-2 rounded-lg bg-neutral-900 px-4 py-6 text-center">
          {guestLines.map((l) => <p key={l.key} role="status" className="text-sm text-white">{l.message}</p>)}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold">Mirror reply limit</h2>
        <div className="rounded-lg border p-3">
          <p className="text-sm">Test message to the mirror</p>
          <UpgradePrompt testId="mirror-plan-limit" align="start" className="mt-1" message="You've used this month's Mirror messages." />
        </div>
      </section>
      <TranscriptionLimitNotice />
    </div>
  );
}
