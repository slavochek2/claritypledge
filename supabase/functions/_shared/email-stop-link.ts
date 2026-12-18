/**
 * P1815: the parts of the one sender (sendEmail in email-helpers.ts) that decide who may be mailed
 * and what the footer says: the send option types, the sending-domain pick, the stop re-read, and
 * the stop / account footer lines. Split out so email-helpers.ts stays under the file-size ratchet;
 * it must not import email-helpers.ts (no cycle), so what it needs is passed in.
 */
import type { createClient } from '@supabase/supabase-js';
import { linkBaseFor } from './link-base.ts';
import { EMAIL_KINDS, type EmailKind, type EmailKindSpec, type SendingClass } from './email-kinds.ts';
import { mintStopTicket, stopState } from './email-stops.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient =ReturnType<typeof createClient<any>>;

/** P1815: returned by sendEmail for a notification kind the person has stopped; nothing was sent. */
export const EMAIL_STOPPED = 'EMAIL_STOPPED' as const;
/** P1815: the stop could not be read (database error). Nothing was sent; the caller retries later. */
export const EMAIL_STOP_UNKNOWN = 'EMAIL_STOP_UNKNOWN' as const;

/**
 * P1815 (Resolved Decision 9): the sending domain for a class. The notification class sends from
 * MAILGUN_DOMAIN_NOTIFY once the founder sets it, else from today's domain (`defaultDomain`).
 * Service and newsletter classes always use today's domain here (newsletters are Ghost's, not ours).
 * P1832: the secret is read with its default written out, so the deploy guard sees it is optional
 * and never holds a deploy for it. `??` covers unset; `||` covers an empty value. Keep both.
 */
export function domainForClass(cls: SendingClass, defaultDomain: string): string {
  if (cls !== 'notification') return defaultDomain;
  return (Deno.env.get('MAILGUN_DOMAIN_NOTIFY') ?? defaultDomain) || defaultDomain;
}

/** P1815: who a notification email is for, so sendEmail can re-read their stop and mint their stop link. */
export interface StopCheck {
  supabase: SupabaseClient;
  profileId: string;
  /** Chats the email named (message alerts); the stop page offers "Only mute this chat" for each. */
  chatIds?: string[];
}

type SendableKind = { [K in EmailKind]: (typeof EMAIL_KINDS)[K]['sentBy'] extends 'our-code' ? K : never }[EmailKind];
type NotificationKind = { [K in SendableKind]: (typeof EMAIL_KINDS)[K]['tier'] extends 'notification' ? K : never }[SendableKind];
type ServiceKind = Exclude<SendableKind, NotificationKind>;

export interface SendBase {
  to: string;
  subject: string;
  html: string;
  text: string;
  deliverAt?: Date;
  /** Where an answer goes, when not to the sender (P1555). One address, no line breaks. */
  replyTo?: string;
  /** Display name in From (default 'Clarity Pledge Events'). */
  fromName?: string;
  /** Local part of the From address (default 'events'); the domain comes from the kind's class. */
  fromLocalPart?: string;
  /** Event emails only (Resolved Decision 4): footer link to the settings Emails section. */
  accountFooter?: boolean;
}
export type ServiceSend<K extends ServiceKind = ServiceKind> = SendBase & { kind: K; stopCheck?: undefined };
export type NotificationSend<K extends NotificationKind = NotificationKind> = SendBase & { kind: K; stopCheck: StopCheck };
export type { NotificationKind, ServiceKind };

/** Insert footer lines before </body> when present, else append. */
function withFooter(html: string, text: string, htmlLine: string, textLine: string): { html: string; text: string } {
  const p = `<p style="margin:16px 0 0;font-size:12px;color:#9ca3af;text-align:center;">${htmlLine}</p>`;
  const at = html.lastIndexOf('</body>');
  const h = at === -1 ? html + p : html.slice(0, at) + p + html.slice(at);
  return { html: h, text: `${text}\n\n${textLine}` };
}

/** The Mailgun message form for one send (tag, optional List-Unsubscribe, optional delivery time). */
export function buildMessageForm(
  opts: SendBase & { kind: string },
  from: string,
  content: { html: string; text: string; unsubscribeUrl: string | null },
): FormData {
  const body = new FormData();
  body.append('from', from);
  body.append('to', opts.to);
  body.append('subject', opts.subject);
  if (content.html) body.append('html', content.html); // '' = a plain text email (P1555)
  body.append('text', content.text);
  body.append('o:tag', opts.kind);
  if (opts.replyTo) body.append('h:Reply-To', opts.replyTo.replace(/[\r\n]+/g, ' '));
  if (content.unsubscribeUrl) body.append('h:List-Unsubscribe', `<${content.unsubscribeUrl}>`);
  if (opts.deliverAt) {
    body.append('o:deliverytime', opts.deliverAt.toUTCString());
  }
  return body;
}

/**
 * P1815 (Resolved Decision 9): the domain a queued message was sent on is in its own id
 * (`<...@domain>`), so a later move between subdomains cannot strand a queued email.
 */
export function cancelDomainFor(id: string, defaultDomain: string): string {
  // P1832: default written out for the deploy guard; an empty value is dropped by the filter.
  const configured = [defaultDomain, Deno.env.get('MAILGUN_DOMAIN_NOTIFY') ?? defaultDomain].filter(Boolean);
  const idDomain = id.includes('@') ? id.slice(id.lastIndexOf('@') + 1) : '';
  return configured.includes(idDomain) ? idDomain : defaultDomain;
}

export type FooterOutcome =
  | { html: string; text: string; unsubscribeUrl: string | null }
  | null
  | typeof EMAIL_STOPPED
  | typeof EMAIL_STOP_UNKNOWN;

/**
 * Apply the stop check and footers for one send. A notification kind re-reads the person's stop
 * right before handing over: stopped → EMAIL_STOPPED, unreadable → EMAIL_STOP_UNKNOWN, no ticket →
 * null (all three mean nothing is sent). Otherwise returns the final html/text and the
 * List-Unsubscribe URL (notification kinds only).
 */
export async function applyFooters(
  opts: SendBase & { kind: string; stopCheck?: StopCheck },
  spec: EmailKindSpec,
): Promise<FooterOutcome> {
  let { html, text } = opts;
  let unsubscribeUrl: string | null = null;

  if (spec.tier === 'notification') {
    const check = opts.stopCheck;
    if (!check || !spec.preference) throw new Error(`Notification kind ${opts.kind} needs stopCheck`);
    const state = await stopState(check.supabase, check.profileId, spec.preference);
    if (state === 'stopped') return EMAIL_STOPPED;
    if (state === 'unknown') return EMAIL_STOP_UNKNOWN;
    const ticket = await mintStopTicket(check.supabase, check.profileId, opts.kind, check.chatIds ?? []);
    if (!ticket) return null; // no stop link, no send: a notification email always carries it
    // `ticket`, not a short name: the address redaction and the credential-parameter guard key on it (P1692).
    unsubscribeUrl = `${linkBaseFor()}/emails/stop?ticket=${ticket}`;
    ({ html, text } = withFooter(
      html, text,
      `<a href="${unsubscribeUrl}">Unsubscribe or choose emails</a>`,
      `Unsubscribe or choose emails: ${unsubscribeUrl}`,
    ));
  }
  if (spec.tier === 'service' && opts.accountFooter) {
    const settings = `${linkBaseFor()}/settings#emails`;
    ({ html, text } = withFooter(
      html, text,
      `<a href="${settings}">Choose which emails you get</a>`,
      `Choose which emails you get: ${settings}`,
    ));
  }
  return { html, text, unsubscribeUrl };
}
