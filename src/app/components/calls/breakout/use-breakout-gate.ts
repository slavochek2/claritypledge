/**
 * @file use-breakout-gate.ts
 * @description P1908: whether More offers Breakout rooms: only to the call's host, and with the upgrade line when the call is
 * held to a Free plan. The server is asked once each time More opens; the last answer stands until the next one.
 */
import { useEffect, useState } from 'react';
import { readHostView } from '@/lib/calls/host-controls';
import { whenVisible } from '@/lib/visible-poll';

const KINDS = ['circle', 'event', 'group'];
export type BreakoutGate = 'ok' | 'upgrade' | null;

export function useBreakoutGate(callId: string | null, kind: string | undefined, held: boolean, asking: boolean): BreakoutGate {
  const [answer, setAnswer] = useState<{ callId: string; gate: BreakoutGate } | null>(null);
  const may = !held && kind !== undefined && KINDS.includes(kind);
  useEffect(() => {
    if (!callId || !may || !asking) return;
    let live = true;
    const stop = whenVisible(() => {
      void readHostView(callId).then((v) => { if (live) setAnswer({ callId, gate: v.isHost ? (v.breakout ?? null) : null }); });
    });
    return () => { live = false; stop(); };
  }, [callId, may, asking]);
  return may && answer?.callId === callId ? answer.gate : null;
}
