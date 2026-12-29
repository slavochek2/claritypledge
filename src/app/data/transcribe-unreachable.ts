/**
 * How a request that got no answer at all is reported to a participant (moved out of transcribe-service.ts, which is at
 * its size limit). transcribe-service.ts re-exports SERVER_UNREACHABLE_MESSAGE, so its callers are unchanged.
 */
import { RequestTimeoutError } from '@/lib/with-deadline';

/** What a participant sees when a request got no answer at all. Deliberately names the
 *  connection: the cause is upstream of this app every time it has been observed (a VPN
 *  tunnel that completed the TCP connect and then swallowed the request, 2026-09-11), and
 *  "try again" alone sends people to retry a thing that cannot succeed.
 *  [FOUNDER DECISION: copy] — placeholder wording, not yet chosen by the founder. */
/** English, as every thrown text; shownError translates it where it is shown. */
// i18n-ignore-statement: thrown, not shown as it is
export const SERVER_UNREACHABLE_MESSAGE =
  'The server did not respond. Check your connection and try again.';

/**
 * Turns a fired deadline into the one sentence a participant can act on, and leaves every
 * other rejection exactly as it was. Returns `never`, so it type-checks as a `.catch()` on a
 * promise of any shape.
 *
 * Only a RequestTimeoutError is rewritten. A real server error already carries a message
 * worth reading, and flattening the two together is how "Could not start a room. Please try
 * again." came to be shown for a stalled VPN tunnel — advice that could not work, for a cause
 * it did not name.
 */
export function rethrowAsUnreachable(logLabel: string): (err: unknown) => never {
  return (err: unknown): never => {
    if (err instanceof RequestTimeoutError) {
      console.error(`${logLabel} got no response:`, err.message);
      throw new Error(SERVER_UNREACHABLE_MESSAGE);
    }
    throw err;
  };
}
