/** SHA-256 of a one-time token, as lower-case hex: what is stored in place of the token (P1923). */
export async function tokenDigest(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What a stored letter response carries so that only the email going out with it can save it, for 24 hours. */
export async function savedOnlyByEmail(token: string): Promise<{ emailed_token_digest: string; expires_at: string }> {
  return { emailed_token_digest: await tokenDigest(token), expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() };
}
