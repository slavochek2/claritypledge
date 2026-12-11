/**
 * P1834: whether send-message-alerts must skip its pass because the alert mail domain is not set.
 *
 * P1810 never sends alerts from the shared mail domain: on production, an unset or empty
 * MAILGUN_DOMAIN_NOTIFY skips the whole pass. The secret is optional by design (P1815 RD9), so it is
 * read through domainForClass, which states its default and so never makes the deploy guard hold
 * this function. Passing '' as the default makes the result empty exactly when the secret is unset
 * or empty.
 *
 * The '' default reaches the guard's parser as an identifier, so it is classed optional although at
 * runtime it means "absent". That is legitimate here only because the secret is optional by design
 * and the handler answers 503 without it. Never copy this pattern to read a secret a function
 * cannot work without: the guard would stop holding a deploy that is genuinely broken.
 */
import { domainForClass } from '../_shared/email-stop-link.ts';

export function alertDomainMissing(isProd: boolean): boolean {
  return isProd && !domainForClass('notification', '');
}
