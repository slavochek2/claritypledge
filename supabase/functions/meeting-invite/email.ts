/** P1748: the invite email. It carries the ticket only, never a sign-in link (P1380). */
import { emailButton, escapeHtml, htmlEmail } from '../_shared/email-helpers.ts';

export function buildMeetingInvite(hostName: string, url: string): { subject: string; html: string; text: string } {
  // A profile name is free text: control characters (line breaks included) never reach the subject or the text.
  const visible = Array.from(hostName, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('');
  const host = visible.replace(/ {2,}/g, ' ').trim().slice(0, 100) || 'Someone';
  const subject = `${host} invited you to a meeting`;
  const body = `
    <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#111827;">
      ${escapeHtml(host)} invites you to join a meeting where you can achieve shared understanding more easily.
    </p>
    <div style="margin:24px 0;">${emailButton('Open the invite', url)}</div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">
      The button works once and for 7 days. If you weren't expecting this, you can ignore this email.
    </p>`;
  const text = `${host} invites you to join a meeting where you can achieve shared understanding more easily.\n\nOpen the invite: ${url}\n\nThe link works once and for 7 days. If you weren't expecting this, you can ignore this email.\n\nClarity Pledge`;
  return { subject, html: htmlEmail(subject, body, { preheader: `${host} invited you to a meeting` }), text };
}
