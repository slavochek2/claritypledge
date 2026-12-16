/** The mail provider's API host for this environment's region. Read when called, never at import. */
export function mailgunHost(): string {
  return (Deno.env.get('MAILGUN_REGION') ?? 'us') === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net';
}
export const mailgunBase = (): string => `${mailgunHost()}/v3`;
export const mailgunApiKey = (): string => Deno.env.get('MAILGUN_API_KEY') ?? '';
