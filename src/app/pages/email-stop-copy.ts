/** P1815: the sentence shown after a stop, split around the "Settings" link. */
import { t } from '@lingui/core/macro';
export function doneMessage(stopped: string[], muted: string[]): { before: string; after: string } {
  const messages = stopped.includes("messages");
  const reminders = stopped.includes("event_reminders");
  if (messages && reminders) return { before: t`Done. Message and event reminder emails are off. Turn them back on in `, after: "." };
  if (messages) return { before: t`Done. Message emails are off. Turn them back on in `, after: "." };
  if (reminders) return { before: t`Done. Event reminder emails are off. Turn them back on in `, after: "." };
  if (muted.length > 1) return { before: t`Done. Those chats are muted. Unmute them in `, after: "." };
  return { before: t`Done. That chat is muted. Unmute it in `, after: "." };
}
