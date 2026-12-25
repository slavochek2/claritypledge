/** How a session was started, as the auth server signed it into the access token (`amr`). */
export interface SignInMethod { method: string; timestamp: number }

export const EMAIL_LINK_METHODS = ['otp', 'magiclink', 'email/signup'];
export const GOOGLE_METHODS = ['oauth'];
/** This device's clock against the server's. */
export const CLOCK_SLACK_MS = 5 * 60 * 1000;

/** Throws on a token it cannot read. */
export function signInMethods(accessToken: string): SignInMethod[] {
  const payload = accessToken.split('.')[1] ?? '';
  return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).amr ?? [];
}
