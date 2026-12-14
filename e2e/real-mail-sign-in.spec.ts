/**
 * @file real-mail-sign-in.spec.ts
 * @description P1086: sign up and log in with the email that was actually sent.
 *
 * The everyday link tests (01, 02, 03) mint the token themselves, so they cannot see a broken email:
 * not sent, wrong template, wrong address in it. This one reads the sent message from TEST's mail
 * catcher and opens the link inside it. It needs gcloud access to the TEST VM, so it is opt-in:
 *
 *   REAL_MAIL=1 npx playwright test --project=chromium e2e/real-mail-sign-in.spec.ts
 *
 * Run it before pushing a change to sign-in, its packages or the email templates.
 * The main TEST server only: a lane has its own catcher.
 */
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { deleteTestUsers, generateTestEmail } from './helpers/test-user';
import { inFreshBrowser, openEmailLink, requestLoginEmail, requestSignupEmail, signedInUserId } from './helpers/email-link';
import { recordCreatedUser } from './helpers/run-ledger';
import { supabaseAdmin } from './helpers/supabase-admin';

test.skip(process.env.REAL_MAIL !== '1', 'opt-in: needs gcloud access to the TEST VM (REAL_MAIL=1)');

const VM = ['compute', 'ssh', 'cp-test-supabase', '--project=gen-lang-client-0869694595', '--zone=asia-southeast1-a', '--tunnel-through-iap', '--quiet'];

function mailApi(path: string): unknown {
  const out = execFileSync('gcloud', [...VM, '--command', `sudo docker exec supabase-mail wget -qO- 'http://localhost:8025/api/v1/${path}'`], {
    encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  return JSON.parse(out);
}

/** The sign-in link in the newest message to this address, skipping messages already used. */
async function mailedLink(email: string, seen: Set<string>): Promise<string> {
  let link = '';
  await expect.poll(() => {
    const { messages } = mailApi(`search?query=${encodeURIComponent(`to:${email}`)}`) as { messages: Array<{ ID: string }> };
    const fresh = messages.find((m) => !seen.has(m.ID));
    if (!fresh) return '';
    const { HTML } = mailApi(`message/${fresh.ID}`) as { HTML: string };
    link = (/href="([^"]*\/auth\/verify\?[^"]*)"/.exec(HTML)?.[1] ?? '').replaceAll('&amp;', '&');
    if (link) seen.add(fresh.ID);
    return link ? 'found' : '';
  }, { timeout: 90_000, intervals: [2000] }).toBe('found');
  return link;
}

test('sign up, then log in, each with the link from the email that was sent', async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const email = generateTestEmail();
  const seen = new Set<string>();
  let userId: string | null = null;
  try {
    await requestSignupEmail(page, 'Real Mail Person', email);
    const signupLink = await mailedLink(email, seen);
    expect(new URL(signupLink).origin, 'the email points at the site that asked for it').toBe(baseURL);
    await inFreshBrowser(browser, baseURL!, async (other) => {
      await openEmailLink(other, signupLink);
      userId = await signedInUserId(other);
      expect(userId).not.toBeNull();
      recordCreatedUser(userId!);
    });
    const { data, error } = await supabaseAdmin.from('profiles').select('id').eq('email', email);
    expect(error).toBeNull();
    expect(data).toEqual([{ id: userId }]);

    await requestLoginEmail(page, email);
    const loginLink = await mailedLink(email, seen);
    await inFreshBrowser(browser, baseURL!, async (other) => {
      await openEmailLink(other, loginLink);
      expect(await signedInUserId(other)).toBe(userId);
    });
  } finally {
    if (userId) await deleteTestUsers([userId]);
  }
});
