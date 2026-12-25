import type { Page } from '@playwright/test';

/**
 * Google cannot be driven from a test, so a password sign-in stands in for it. This makes the page see a Google session:
 * the token it holds says `oauth`, and the server is sent the token it really signed. Returns the function that turns the
 * password answer into the Google one.
 */
export async function passwordAsGoogle(page: Page) {
  const signed = new Map<string, string>(); // the page's token → the one the server signed
  await page.route(/\/(rest|auth|functions)\/v1\/(?!token|authorize)/, (route) => {
    const headers = route.request().headers();
    const real = signed.get((headers.authorization ?? '').replace(/^Bearer /, ''));
    return route.continue(real ? { headers: { ...headers, authorization: `Bearer ${real}` } } : {});
  });
  return <T extends { access_token: string }>(body: T): T => {
    const [head, payload, signature] = body.access_token.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    claims.amr = claims.amr.map((m: { timestamp: number }) => ({ ...m, method: 'oauth' }));
    const token = `${head}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
    signed.set(token, body.access_token);
    return { ...body, access_token: token };
  };
}
