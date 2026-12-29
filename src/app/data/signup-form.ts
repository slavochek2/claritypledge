/**
 * @file signup-form.ts
 * @description What every "name and email" sign-up form shares: /signup, and the first screen of a meeting link (P1955).
 */
import { t } from '@lingui/core/macro';
import { rememberSignupTick } from '@/app/data/signup-tick';
import { analytics } from '@/lib/mixpanel';

// P955 (P1229 D8): the submit button is always enabled, so every incomplete state has
// to name itself here — a bare `return` would look like a dead button.
export function findSignupProblem(name: string, email: string): string | null {
  if (!name) return t`Please enter your name`;
  if (!email) return t`Please enter your email address`;
  if (name.length < 2) return t`Please enter your name`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return t`Please enter a valid email address`;
  return null;
}

/** After each email that was sent, from the form under the terms line. It counts as long as that link lives. */
export function noteLinkSent(email: string, event: string, detail?: { source: string }) {
  rememberSignupTick(email);
  analytics.track(event, detail);
}
