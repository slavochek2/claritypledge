/**
 * P1748: the invite email. It carries the ticket only, never a sign-in link (P1380).
 * P1852 D5: reads like a calendar invitation. `live` = the meeting's call is running as this is sent.
 * P1947 D7: a meeting the host named says so after a colon; the default name (it lists members) never comes here.
 * [FOUNDER DECISION at UAT: copy] subject and body wording.
 */
import { emailButton, escapeHtml, htmlEmail } from '../_shared/email-helpers.ts';

/** Free text on one line: control characters and line breaks (U+0085, U+2028 and U+2029 included) become one space. */
function oneLine(value: string): string {
  const breaks = (c: number) => c < 32 || (c >= 127 && c < 160) || c === 0x2028 || c === 0x2029;
  return Array.from(value, (ch) => (breaks(ch.charCodeAt(0)) ? ' ' : ch)).join('').replace(/ {2,}/g, ' ').trim().slice(0, 100);
}

export function buildMeetingInvite(hostName: string, url: string, live: boolean, meetingName: string | null = null): { subject: string; html: string; text: string } {
  // A profile name and a meeting name are free text: neither may break the subject or the text.
  const host = oneLine(hostName) || 'Someone';
  const name = oneLine(meetingName ?? '');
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
