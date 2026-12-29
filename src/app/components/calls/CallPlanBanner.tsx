/**
 * @file CallPlanBanner.tsx
 * @description P1822 D6: while in a call, reads the plan state every 15 seconds and shows the countdown lines
 * (a graced third person; the call's end, for everyone in it since P1892). A failed read shows nothing and tries again at the next poll.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState } from 'react';
import { fetchCallPlanState, type CallPlanState } from '@/app/data/plan-service';
import { CallPlanLines } from './CallPlanLines';
import { CALL_PLAN_POLL_MS, planBannerLines } from './call-plan-banner-model';
import { useBringsControlsBack } from './room/hidden-controls-context';

export type CallPlanBannerProps = { conversationId: string | null; userId: string | null; active: boolean };

export function CallPlanBanner({ conversationId, userId, active }: CallPlanBannerProps) {
  useLanguage();
  const [state, setState] = useState<CallPlanState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active || !conversationId) {
      setState(null);
      return;
    }
    let cancelled = false;
    let latest = 0;
    let applied = 0;
    setState(null); // a new conversation never shows the last one's warning
    const read = () => {
      // Metered rule 3: a hidden tab makes no requests. The next visible tick (or the return below) catches up.
      if (document.visibilityState === 'hidden') return;
      const seq = ++latest;
      // A read lands unless a newer one already has (slow reads still land in order); a failed read hides the banner (no
      // stale countdown) until the next one succeeds.
      const land = (s: CallPlanState | null) => {
        if (cancelled || seq <= applied) return;
        applied = seq;
        setState(s);
      };
      fetchCallPlanState(conversationId).then(land, () => land(null));
    };
    read();
    const id = setInterval(read, CALL_PLAN_POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, conversationId, userId]);

  const lines = state ? planBannerLines(state, userId, now) : [];
  useBringsControlsBack(lines.map((l) => l.key));
  // Tick whenever there is a plan state, so a line appears the moment its threshold is crossed (the 10-minute warning).
  const ticking = state !== null;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  if (lines.length === 0) return null;
  return <CallPlanLines lines={lines} />;
}
