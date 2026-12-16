/**
 * @file owned-mailbox.ts
 * @description P1850: the only addresses a test may really mail. `sendEmail` refuses made-up ones
 * (supabase/functions/_shared/made-up-address.ts), so a spec that proves a send through the provider's
 * own events needs an address we own: the project's ops mailbox, with a unique tag per use.
 * Everywhere else use generateTestEmail() or a name at example.com. Never invent a person at a real domain:
 * src/tests/p1850-e2e-addresses.test.ts fails on one.
 */
import { randomUUID } from 'node:crypto';

export function ownedMailbox(tag: string): string {
  return `ops+e2e-${tag}-${randomUUID()}@claritypledge.com`;
}
