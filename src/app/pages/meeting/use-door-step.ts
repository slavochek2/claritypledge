/**
 * @file use-door-step.ts
 * @description P1955: which step of a meeting link's door is up. A step is an entry of the browser's history, so the browser's own Back (a
 * phone's back gesture too) leads from the name or the email to the three choices; it used to leave the meeting's page. That a link was sent is
 * kept there as well: phones reload a page after a visit to the mail app, and it still has to say "Check your email".
 */
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export type DoorStep = 'choice' | 'name' | 'email';
/** The last emailed link: where it went, and the name it was asked with. */
export interface SentLink {
  to: string;
  name: string;
}

/** "Other ways to join" and "Join as guest" stand in the same place: right after a step changed, a press is the second half of a double
 *  click or tap on the one before. Phones do not count taps for a page, so it is the time that tells. */
const SETTLE_MS = 350;

function sentLink(value: unknown): SentLink | null {
  const { to, name } = (value ?? {}) as { to?: unknown; name?: unknown };
  return typeof to === 'string' && typeof name === 'string' ? { to, name } : null;
}

export function useDoorStep(): {
  step: DoorStep;
  sent: SentLink | null;
  open: (step: 'name' | 'email') => void;
  back: () => void;
  noteSent: (sent: SentLink | null) => void;
} {
  const navigate = useNavigate();
  const { key, pathname, search, state } = useLocation();
  const kept = state as { doorStep?: unknown; sent?: unknown } | null;
  const step: DoorStep = kept?.doorStep === 'name' || kept?.doorStep === 'email' ? kept.doorStep : 'choice';
  // One press, one step: a second press before the page has moved would go one entry too far, out of the meeting's page.
  const moving = useRef(false);
  const movedAt = useRef(0);
  useEffect(() => {
    if (moving.current) movedAt.current = Date.now();
    moving.current = false;
  }, [key]);
  const move = useCallback((go: () => void) => {
    if (moving.current || Date.now() - movedAt.current < SETTLE_MS) return;
    moving.current = true;
    go();
  }, []);
  const here = `${pathname}${search}`;
  const open = useCallback((next: 'name' | 'email') => move(() => navigate(here, { state: { doorStep: next } })), [move, navigate, here]);
  const back = useCallback(() => move(() => navigate(-1)), [move, navigate]);
  const noteSent = useCallback((sent: SentLink | null) => navigate(here, { replace: true, state: { doorStep: 'email', ...(sent && { sent }) } }), [navigate, here]);
  return { step, sent: step === 'email' ? sentLink(kept?.sent) : null, open, back, noteSent };
}
