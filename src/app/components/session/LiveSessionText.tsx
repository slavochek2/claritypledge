/**
 * @file LiveSessionText.tsx
 * @description "{name} is transcribing" beside a Join button: a long name is cut short and "is transcribing" always shows,
 * so a narrow screen never hides that someone is recording (P1711 review round 10, Codex 4). LiveSessionAnnouncer says the
 * same line to a screen reader when it appears.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState } from 'react';
import { LIVE_SESSION_STATUS, liveSessionLine } from './capture-copy';

/** How long the announcer holds the line once said. */
const LIVE_SESSION_ANNOUNCE_MS = 5_000;

/** Review round 15 (Codex 5): kept mounted where the line can show, empty while it does not, so the line appearing is a
 *  change a screen reader announces (a live region mounted with its text can go unannounced). A poll that reads the same
 *  name again changes nothing, so nothing is said again. Review round 16 (Gemini 1): emptied again once said, so reading
 *  the page line by line meets the sentence once, in the visible line, not twice. */
/** `line` words the announcement; the call screen says D33's words (P1857), a chat says the live-session line. */
export function LiveSessionAnnouncer({ name, line = liveSessionLine }: { name: string | null; line?: (name: string) => string }) {
  useLanguage();
  const [said, setSaid] = useState<string | null>(null);
  // The line gone or showing someone else, the next time this person shows is new again (review round 17, Gemini 3: a
  // name changing to another before its time ran out left the earlier one marked said).
  if (said !== null && said !== name) setSaid(null);
  useEffect(() => {
    if (!name) return;
    const t = setTimeout(() => setSaid(name), LIVE_SESSION_ANNOUNCE_MS);
    return () => clearTimeout(t);
  }, [name]);
  // Said while the name is new; `said` records that this name's announcement has run its time.
  const text = name && said !== name ? line(name) : '';
  return (
    <span role="status" className="sr-only" data-testid="live-session-announcer">
      {text}
    </span>
  );
}

export function LiveSessionText({ name, className = '' }: { name: string; className?: string }) {
  useLanguage();
  return (
    <span className={`flex min-w-0 ${className}`} data-testid="live-session-text">
      <span className="min-w-0 truncate">{name}</span>
      <span className="shrink-0 whitespace-pre">{LIVE_SESSION_STATUS}</span>
    </span>
  );
}
