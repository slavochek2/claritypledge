/**
 * P1946: how the two call emails look: the sign-in emails' card with a headline and one button. PURE: no I/O.
 * Every string is escaped here; names, topics and messages were made safe (links inert, one line) by the caller.
 */
import { escapeHtml } from './email-helpers.ts';
import { htmlEmail } from './signin-email-frame.ts';

export interface CallEmailParts {
  subject: string;
  greeting: string;
  headline: string;
  /** Small words with their value, e.g. the topic. */
  detail?: { label: string; value: string };
  /** A sentence in the detail's place. */
  note?: string;
  /** That chat's unread messages, one line each. */
  messages: string[];
  button: { label: string; url: string };
  small: string;
}

const P = 'margin:0 0 16px;font-size:16px;line-height:1.5;color:#4b5563;overflow-wrap:anywhere;';

/** Says that what follows is not part of the call or the request. */
const UNREAD = 'Also unread:';

export function renderCallEmail(p: CallEmailParts): { html: string; text: string } {
  const e = escapeHtml;
  const body = [
    `<p style="margin:0 0 16px;font-size:16px;color:#111827;">${e(p.greeting)}</p>`,
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#111827;overflow-wrap:anywhere;">${e(p.headline)}</h1>`,
    ...(p.detail ? [`<p style="${P}">${e(p.detail.label)}: <strong style="color:#111827;">${e(p.detail.value)}</strong></p>`] : []),
    ...(p.note ? [`<p style="${P}">${e(p.note)}</p>`] : []),
    ...(p.messages.length ? [`<p style="${P}">${[UNREAD, ...p.messages].map(e).join('<br>')}</p>`] : []),
    `<a href="${e(p.button.url)}" style="display:inline-block;background:#002B5C;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:6px;font-size:16px;font-weight:600;margin-top:8px;">${e(p.button.label)}</a>`,
    `<p style="margin:24px 0 0;font-size:13px;color:#6b7280;overflow-wrap:anywhere;">${e(p.small)}</p>`,
  ];
  const text = [
    p.greeting,
    p.detail ? `${p.headline}\n${p.detail.label}: ${p.detail.value}` : p.headline,
    ...(p.note ? [p.note] : []),
    ...(p.messages.length ? [[UNREAD, ...p.messages].join('\n')] : []),
    `${p.button.label}: ${p.button.url}`,
    p.small,
  ];
  return { html: htmlEmail(p.subject, body.join('\n'), true), text: text.join('\n\n') };
}
