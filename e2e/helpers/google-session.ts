import type { Page } from '@playwright/test';
import { TEST_PASSWORD } from './test-user';

export const GOOGLE = 'https://accounts.google.com';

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

/** Google's chooser, then a second Google page, then our callback. Counts how often the one-time code is used. */
export async function fakeGoogle(page: Page, email: string, answer = 'code=one-time') {
  const asGoogle = await passwordAsGoogle(page);
  const seen = { exchanges: 0, returnTo: '', sent: {} as { auth_code?: string; code_verifier?: string } };
  await page.route('**/auth/v1/authorize?**', (route) => {
    seen.returnTo = new URL(route.request().url()).searchParams.get('redirect_to')!;
    // In-page, not a 302: Playwright does not intercept where a redirect leads. `replace` adds no history entry, as a 302.
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${GOOGLE}/chooser')</script>` });
  });
  // same-origin opener policy: the strictest separation a sign-in page can ask the browser for.
  const html = (body: string) => ({ contentType: 'text/html', headers: { 'cross-origin-opener-policy': 'same-origin' }, body });
  await page.route(`${GOOGLE}/chooser`, (route) => route.fulfill(html(`<a href="${GOOGLE}/confirm">Account</a>`)));
  await page.route(`${GOOGLE}/confirm`, (route) => {
    const back = new URL(seen.returnTo);
    return route.fulfill(html(`<a href="${back.href}${back.search ? '&' : '?'}${answer}">Continue</a>`));
  });
  await page.route('**/auth/v1/token?grant_type=pkce', async (route) => {
    seen.exchanges += 1;
    seen.sent = route.request().postDataJSON();
    const url = route.request().url().replace('grant_type=pkce', 'grant_type=password');
    const { apikey } = route.request().headers();
    const res = await fetch(url, {
      method: 'POST',
      headers: { apikey: apikey!, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: TEST_PASSWORD }),
    });
    return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(asGoogle(await res.json())) });
  });
  return seen;
}

/** From Google's chooser to our callback. */
export async function throughGoogle(page: Page) {
  await page.getByText('Account').click();
  await page.waitForURL(`${GOOGLE}/confirm`);
  await page.getByText('Continue').click();
}
