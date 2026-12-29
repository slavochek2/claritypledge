/**
 * @file use-door-email.ts
 * @description P1955: registering with an email address without leaving the meeting's page. The same link as /signup's: a new and an existing
 * address both take it, and it leads back to this meeting. The name is the door's own, shared with the guest step.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { signInWithEmail } from '@/app/data/api';
import { findSignupProblem, noteLinkSent } from '@/app/data/signup-form';
import { shownError } from '@/i18n/shown-error';
import { analytics } from '@/lib/mixpanel';
import { DOOR_COPY } from './door-copy';
import type { SentLink } from './use-door-step';

export interface DoorEmailState {
  email: string;
  setEmail: (email: string) => void;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  /** The address the last link went to; null while the form shows. */
  sentTo: string | null;
  /** The link was sent once more. */
  sentAgain: boolean;
  send: () => Promise<void>;
  /** Back to the form, to correct the address. */
  change: () => void;
}

export function useDoorEmail({ name, returnTo, beforeLeave, shown, sent, noteSent }: {
  name: string;
  returnTo: string;
  /** Reads the link again: a dead one makes no account (P1809 D13.2), and the page then says so. */
  beforeLeave: () => Promise<boolean>;
  shown: boolean;
  /** The last link that went out from this step, kept with the step (use-door-step.ts). */
  sent: SentLink | null;
  noteSent: (sent: SentLink | null) => void;
}): DoorEmailState {
  const [email, setEmail] = useState(sent?.to ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentTo = sent?.to ?? null;
  const [sentAgain, setSentAgain] = useState(false);
  const turn = useRef(0); // bumped on leaving the step: what was still on its way then changes nothing here
  const sending = useRef(false);

  useEffect(() => {
    if (!shown) return;
    return () => {
      turn.current += 1;
      sending.current = false;
      setBusy(false);
      setError(null);
      setSentAgain(false);
    };
  }, [shown]);

  const send = useCallback(async () => {
    if (sending.current) return;
    const to = (sentTo ?? email).trim(); // sent again: to the address the step names, also after the page was loaded again
    const problem = findSignupProblem(name.trim(), to);
    if (problem) return setError(problem);
    const mine = turn.current;
    const here = () => mine === turn.current;
    sending.current = true;
    setBusy(true);
    setError(null);
    setSentAgain(false);
    try {
      if (!(await beforeLeave()) || !here()) return;
      const { error: refused } = await signInWithEmail(to, 'signup', { redirect: returnTo, name: name.trim() });
      if (refused) {
        const limited = refused.status === 429;
        analytics.track('signup_magic_link_error', { error_type: limited ? 'rate_limited' : 'unknown' });
        if (here()) setError(limited ? shownError(refused, DOOR_COPY.emailFailed) : DOOR_COPY.emailFailed); // the limit's own words say how long to wait
        return;
      }
      noteLinkSent(to, sentTo ? 'signup_magic_link_resent' : 'signup_magic_link_sent', { source: 'meeting-link' });
      if (!here()) return;
      setSentAgain(sentTo !== null);
      noteSent({ to, name: name.trim() });
    } catch {
      analytics.track('signup_magic_link_error', { error_type: 'network_error' });
      if (here()) setError(DOOR_COPY.emailFailed);
    } finally {
      if (here()) {
        sending.current = false;
        setBusy(false);
      }
    }
  }, [email, name, returnTo, beforeLeave, sentTo, noteSent]);

  const clearError = useCallback(() => setError(null), []);
  const type = useCallback((next: string) => {
    setEmail(next);
    setError(null);
  }, []);
  const change = useCallback(() => {
    if (sentTo) setEmail(sentTo);
    noteSent(null);
    setSentAgain(false);
    setError(null);
  }, [noteSent, sentTo]);

  return { email, setEmail: type, busy, error, clearError, sentTo, sentAgain, send, change };
}
