/**
 * P1815: the one list of every kind of email the product sends.
 *
 * `sendEmail` (email-helpers.ts) requires a registered kind and throws on any other, before any
 * network call. `src/tests/p1815-email-registry.test.ts` finds every send site in
 * supabase/functions at run time and fails on one that names an unregistered kind.
 *
 * Tiers:
 *   service      always sent; no unsubscribe, no stop. A page or ticket can never stop one.
 *   notification on by default, a person can stop it (preference below). Sent only after the
 *                person's stop is re-read, and always carries the "Unsubscribe or choose emails" link.
 *   product      Ghost's newsletters and the invitation campaigns; their own opt-out.
 *
 * Sending class = which subdomain sends it (one env var per class, falling back to today's domain).
 * `sentBy` names who actually posts the mail: kinds our code does not send are listed so the
 * registry is complete, but `sendEmail` refuses them.
 *
 * A new kind of email joins an existing class. A new class needs a founder decision.
 */

export type EmailTier = 'service' | 'notification' | 'product';
export type SendingClass = 'service' | 'notification' | 'newsletter';
export type EmailPreference = 'messages' | 'event_reminders';
/** 'skill' = a campaign sent by a skill (/promote-email), not by an edge function. */
export type SentBy = 'our-code' | 'auth-service' | 'ghost' | 'skill';

export interface EmailKindSpec {
  tier: EmailTier;
  sendingClass: SendingClass;
  /** The spec that introduced the email. */
  owner: string;
  sentBy: SentBy;
  /** Notification kinds only: the switch that stops this kind. */
  preference?: EmailPreference;
}

export const EMAIL_KINDS = {
  // ── Event mail (send-event-emails, removal-email, dispatch) ───────────────────
  event_confirmation: { tier: 'service', sendingClass: 'service', owner: 'P1815', sentBy: 'our-code' },
  event_cancellation: { tier: 'service', sendingClass: 'service', owner: 'P1815', sentBy: 'our-code' },
  event_uncancel: { tier: 'service', sendingClass: 'service', owner: 'P1815', sentBy: 'our-code' },
  event_update: { tier: 'service', sendingClass: 'service', owner: 'P1815', sentBy: 'our-code' },
  event_removal: { tier: 'service', sendingClass: 'service', owner: 'P1700', sentBy: 'our-code' },
  event_reminder: {
    tier: 'notification', sendingClass: 'notification', owner: 'P947', sentBy: 'our-code', preference: 'event_reminders',
  },
  event_starting_soon: {
    tier: 'notification', sendingClass: 'notification', owner: 'P1380', sentBy: 'our-code', preference: 'event_reminders',
  },
  // ── Letters and agreements ────────────────────────────────────────────────────
  letter_invitation: { tier: 'service', sendingClass: 'service', owner: 'P581', sentBy: 'our-code' },
  letter_sign_in: { tier: 'service', sendingClass: 'service', owner: 'P581', sentBy: 'our-code' },
  letter_response_sign_in: { tier: 'service', sendingClass: 'service', owner: 'P719', sentBy: 'our-code' },
  agreement_invitation: { tier: 'service', sendingClass: 'service', owner: 'P488', sentBy: 'our-code' },
  agreement_accepted: { tier: 'service', sendingClass: 'service', owner: 'P488', sentBy: 'our-code' },
  agreement_declined: { tier: 'service', sendingClass: 'service', owner: 'P488', sentBy: 'our-code' },
  agreement_terminated: { tier: 'service', sendingClass: 'service', owner: 'P488', sentBy: 'our-code' },
  agreement_sign_in: { tier: 'service', sendingClass: 'service', owner: 'P527', sentBy: 'our-code' },
  meeting_invite: { tier: 'service', sendingClass: 'service', owner: 'P1748', sentBy: 'our-code' },
  // ── Operator mail ─────────────────────────────────────────────────────────────
  demo_login: { tier: 'service', sendingClass: 'service', owner: 'P1762', sentBy: 'our-code' },
  support_request: { tier: 'service', sendingClass: 'service', owner: 'P1555', sentBy: 'our-code' },
  // ── Not sent by our functions: registered so the list is complete ─────────────
  sign_in_link: { tier: 'service', sendingClass: 'service', owner: 'P1258', sentBy: 'auth-service' },
  newsletter: { tier: 'product', sendingClass: 'newsletter', owner: 'P942', sentBy: 'ghost' },
  event_invitation: { tier: 'product', sendingClass: 'newsletter', owner: 'P1815', sentBy: 'skill' },
  // ── Registered ahead of its send site (P1810 builds it) ───────────────────────
  message_alert: {
    tier: 'notification', sendingClass: 'notification', owner: 'P1810', sentBy: 'our-code', preference: 'messages',
  },
  missed_call: {
    tier: 'notification', sendingClass: 'notification', owner: 'P1946', sentBy: 'our-code', preference: 'messages',
  },
  call_request: {
    tier: 'notification', sendingClass: 'notification', owner: 'P1946', sentBy: 'our-code', preference: 'messages',
  },
} as const satisfies Record<string, EmailKindSpec>;

export type EmailKind = keyof typeof EMAIL_KINDS;

/** Throws on a kind that is not registered: an unregistered email is never sent. */
export function emailKind(kind: string): EmailKindSpec {
  if (!Object.prototype.hasOwnProperty.call(EMAIL_KINDS, kind)) {
    throw new Error(`Unregistered email kind: ${kind}`);
  }
  return EMAIL_KINDS[kind as EmailKind];
}

/** The only preferences a person can stop. Service mail is never in this list. */
export const NOTIFICATION_PREFERENCES: readonly EmailPreference[] = ['messages', 'event_reminders'];

export function kindsForPreference(p: EmailPreference): EmailKind[] {
  return (Object.keys(EMAIL_KINDS) as EmailKind[]).filter(
    (k) => (EMAIL_KINDS[k] as EmailKindSpec).preference === p,
  );
}
