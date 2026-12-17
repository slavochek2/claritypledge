/**
 * P955 gate fixture (P1870 C): the real offline strip in each of its states.
 *   ?phase=slow     (default) "Saved copy · updating…": no icon (P1870 founder decision)
 *   ?phase=cached   "Offline · saved copy from {age}": wifi-off icon
 *   ?phase=offline  "Offline": wifi-off icon
 * The page reports its state through the same hook every page uses. Self-contained (its own status provider, no
 * layout), so the P955 sweep can render it without the app's auth provider.
 * PERMANENT RENDER SUBSTRATE: machine-owned, do not prune (see the example fixture).
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { OfflineStrip } from '@/app/components/offline/offline-strip';
import {
  OfflineStatusProvider,
  useOfflinePageReport,
  type OfflinePageReport,
} from '@/app/contexts/offline-status-context';

const FIVE_MINUTES_MS = 5 * 60_000;

function phaseReport(phase: string | null, storedAt: number): OfflinePageReport {
  if (phase === 'offline') return { kind: 'needs-connection' };
  if (phase === 'cached') return { kind: 'cached', storedAt, slow: false };
  return { kind: 'cached', storedAt, slow: true };
}

function FixturePage() {
  const [params] = useSearchParams();
  const [storedAt] = useState(() => Date.now() - FIVE_MINUTES_MS);
  useOfflinePageReport(phaseReport(params.get('phase'), storedAt));
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Example page</h1>
      <p className="mt-3 text-muted-foreground">Placeholder text under the strip, for test@example.com.</p>
    </main>
  );
}

export function GateFixture() {
  return (
    <OfflineStatusProvider>
      <OfflineStrip />
      <FixturePage />
    </OfflineStatusProvider>
  );
}
