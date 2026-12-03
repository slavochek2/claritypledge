/** Shared by the consent records: terms and session recording. */

/** UUID v4 regex for input validation */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Validates that a string is a valid UUID v4 */
export function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Hash IP address for audit trail (with timeout).
 * Falls back gracefully if IP lookup fails or times out.
 * @returns Hashed IP or fallback identifier
 */
export async function hashIP(): Promise<string> {
  try {
    // 3 second timeout to prevent blocking join flow
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const response = await fetch('https://api.ipify.org?format=json', {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const { ip } = await response.json();

    const encoder = new TextEncoder();
    const data = encoder.encode(ip);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // Fallback: use random identifier (still unique per request)
    return `browser_${crypto.randomUUID()}`;
  }
}
