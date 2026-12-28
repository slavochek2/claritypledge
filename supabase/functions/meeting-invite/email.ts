/**
 * P1748: the invite email. It carries the ticket only, never a sign-in link (P1380).
 * P1852 D5: reads like a calendar invitation. `live` = the meeting's call is running as this is sent.
 * P1947 D7: a meeting the host named says so after a colon; the default name (it lists members) never comes here.
 * [FOUNDER DECISION at UAT: copy] subject and body wording.
 */
import { emailButton, escapeHtml, htmlEmail } from '../_shared/email-helpers.ts';
import { safeText } from '../_shared/message-alert-email.ts';

export function buildMeetingInvite(hostName: string, url: string, live: boolean, meetingName: string | null = null): { subject: string; html: string; text: string } {
  // A profile name is free text: control characters (line breaks included) never reach the subject or the text.
  const visible = Array.from(hostName, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('');
  const host = visible.replace(/ {2,}/g, ' ').trim().slice(0, 100) || 'Someone';
  // Any words at all, mailed to strangers: one line, no hidden characters, no live link.
  const name = safeText(meetingName ?? '');
  const subject = `${live ? 'Happening now: ' : ''}${host} invites you to a meeting${name && `: ${name}`}`;
  const line = `${host} invites you to a meeting${live ? ' happening now' : ''}${name ? `: ${name}` : '.'}`;
  const body = `
    <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#111827;">
      ${escapeHtml(line)}
    </p>
    <div style="margin:24px 0;">${emailButton('Join meeting', url)}</div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">
      The button works once and for 7 days. If you weren't expecting this, you can ignore this email.
    </p>`;
  const text = `${line}\n\nJoin meeting: ${url}\n\nThe link works once and for 7 days. If you weren't expecting this, you can ignore this email.\n\nClarityPledge`;
  return { subject, html: htmlEmail(subject, body, { preheader: line }), text };
}
