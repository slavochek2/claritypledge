/** P1815: the sentence shown after a stop, split around the "Settings" link. */
export function doneMessage(stopped: string[], muted: string[]): { before: string; after: string } {
  const messages = stopped.includes("messages");
  const reminders = stopped.includes("event_reminders");
  if (messages || reminders) {
    const what = messages && reminders ? "Message and event reminder" : messages ? "Message" : "Event reminder";
    return { before: `Done. ${what} emails are off. Turn them back on in `, after: "." };
  }
  const which = muted.length > 1 ? "Those chats are muted" : "That chat is muted";
  return { before: `Done. ${which}. Unmute ${muted.length > 1 ? "them" : "it"} in `, after: "." };
}
