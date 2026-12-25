/**
 * P1923: does this caller hold the email that went out with the stored response? Anyone can store a response under
 * someone else's address, so being signed in as that person is not enough: only the emailed one-time token shows that
 * the mailbox owner opened the link.
 */
import { tokenDigest } from '../_shared/token-digest.ts';

const KEPT_FOR_MS = 24 * 60 * 60 * 1000; // request-letter-response-signin sets expires_at this far ahead
const EMAIL_LINK_METHODS = ['otp', 'magiclink', 'email/signup'];

/** A session that an emailed link opened at or after `since`. The token was already checked by getUser(). */
function emailLinkOpenedSince(accessToken: string, since: number): boolean {
  try {
    const payload = accessToken.split('.')[1] ?? '';
    const amr = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).amr;
    return Array.isArray(amr) && amr.some((m) =>
      EMAIL_LINK_METHODS.includes(m?.method) && typeof m.timestamp === 'number' && m.timestamp >= Math.floor(since / 1000)
    );
  } catch {
    return false;
  }
}

/** The stored response is still live, and this caller holds the email that went out with it. */
export async function holdsTheEmail(
  row: { emailed_token_digest: string | null; expires_at: string },
  tokenHash: unknown,
  accessToken: string,
): Promise<boolean> {
  if (new Date(row.expires_at) < new Date()) return false;
  if (row.emailed_token_digest) {
    return typeof tokenHash === 'string' && tokenHash !== '' && await tokenDigest(tokenHash) === row.emailed_token_digest;
  }
  // A row stored before the digest was kept. None is left a day after the deploy.
  return emailLinkOpenedSince(accessToken, new Date(row.expires_at).getTime() - KEPT_FOR_MS);
}
