/**
 * @file call-part-boundary.tsx
 * @description P1711: the call screen's optional parts (the chat's Transcribe code, the chat panel) load on their own. A part that
 * fails to load or render shows its fallback instead, so the call itself, and End call with it, stays on screen (review round 21,
 * Codex 3). Sentry still hears of it.
 */
import { Component, useEffect, useState, type ReactNode } from 'react';
import { reportCallPartFailure } from './call-part-reports';
import { SECTION_WAIT_DEADLINE_MS } from '@/components/ui/section-wait-deadline';
import { MessageRowsSkeleton } from '@/app/components/shared/presentational/message-rows-skeleton';

/**
 * The chat panel while its code downloads (review round 22, Codex 4 and Gemini 5): message-shaped placeholders, then after
 * the deadline the given line. No Retry, unlike SectionWait: a download cannot be asked again without a reload, which would
 * end the call; the panel shows itself once the code arrives. The rows and the deadline are the chat list's and
 * SectionWait's own (review round 23, Codex 4).
 * One status region throughout, so the slow line is announced when it replaces the placeholders; it is busy only while
 * the placeholders show, since a busy region holds its announcements back (review round 23, Gemini 4).
 */
export function CallPanelWait({ label, slowText }: { label: string; slowText: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SECTION_WAIT_DEADLINE_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" aria-busy={!slow} aria-label={label} className="space-y-4 px-4 py-4">
      {slow ? <p className="text-sm text-muted-foreground">{slowText}</p> : <MessageRowsSkeleton />}
    </div>
  );
}

/** The panel's failure line, announced since focus stays on the Chat control (review round 27, Codex 5). Mounted empty and
 *  filled just after, so it arrives as a change a screen reader announces: a live region mounted with its text can go
 *  unannounced (review round 28, Gemini 3; as LiveSessionAnnouncer and CallNotifyBanner do). */
export function CallPanelFailed({ text }: { text: string }) {
  const [shown, setShown] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setShown(text), 0);
    return () => clearTimeout(t);
  }, [text]);
  return <p role="alert" className="p-4 text-sm text-muted-foreground">{shown}</p>;
}

export class CallPartBoundary extends Component<{ part: string; fallback?: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    // Once per part per page load, and not for a stale-tab download (call-part-reports.ts; review round 33, Codex 5).
    reportCallPartFailure(error, this.props.part);
  }
  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}
