/**
 * P1765: JavaScript on. Once the app has drawn, a filled page must look and read exactly like the
 * plain frame served at the same address: no leftover mark, no duplicate tag or text, no new
 * console error. All nine addresses, signed out and signed in, at 320, 375 and 1280.
 *
 * The signed-in half signs in ONCE (one password request from Node) and every browser context of
 * the run reuses that session, so the run costs the TEST backend one sign-in; the browsers'
 * requests to it are counted and printed at the end.
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-js-on
 */
import { test, expect, type Browser, type BrowserContext } from '@playwright/test';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import {
  FILLED_PAGES, WIDTHS, backendRequests, collectErrors, countBackendRequests, headState, newPlainContext, rootText,
  shotPath, signedInState, socialTagsOf, textsMatch, unexpectedErrors, waitForAppDrawn,
} from './helpers';

type State = Awaited<ReturnType<typeof signedInState>>;
type Head = Awaited<ReturnType<typeof headState>>;
interface Visit { text: string; errors: string[]; finalPath: string; head: Head; marks: number; session: boolean }

async function visit(context: BrowserContext, pagePath: string, storageKey?: string): Promise<Visit> {
  const page = await context.newPage();
  countBackendRequests(page);
  const errors = collectErrors(page);
  await page.goto(pagePath);
  await waitForAppDrawn(page);
  const result = {
    text: await rootText(page),
    errors: [...errors],
    finalPath: new URL(page.url()).pathname,
    head: await headState(page),
    marks: await page.locator('[data-filled]').count(),
    // The stored session survived the app's own startup check, so the app treated the visitor as signed in.
    session: storageKey ? await page.evaluate((k) => localStorage.getItem(k) !== null, storageKey) : false,
  };
  await page.close();
  return result;
}

async function compare(browser: Browser, pagePath: string, width: number, signedIn?: State, shot?: string) {
  const viewport = { width, height: 800 };
  const filledCtx = await browser.newContext({ viewport, storageState: signedIn?.state });
  const plainCtx = await newPlainContext(browser, viewport, signedIn?.state);
  const plain = await visit(plainCtx, pagePath, signedIn?.storageKey);
  const filled = await visit(filledCtx, pagePath, signedIn?.storageKey);
  // A second plain load tells a page whose own numbers move (live counts) from a real difference.
  const plainAgain = await visit(plainCtx, pagePath, signedIn?.storageKey);
  // What the server sends for this address, read before any script runs.
  const served = await (await filledCtx.request.get(pagePath)).text();
  if (shot) {
    const page = await filledCtx.newPage();
    await page.goto(pagePath);
    await waitForAppDrawn(page);
    await page.screenshot({ path: shotPath(shot) });
  }
  await filledCtx.close();
  await plainCtx.close();
  expect(filled.session && plain.session, 'signed-in visits keep their session').toBe(signedIn !== undefined);
  expect(filled.marks, 'no data-filled left anywhere').toBe(0);
  expect(filled.finalPath).toBe(plain.finalPath);
  expect(textsMatch(filled.text, plain.text, plainAgain.text), `text after the app draws equals the plain build's\nfilled: ${filled.text}\nplain:  ${plain.text}`).toBe(true);
  expect(filled.head.canonicals).toHaveLength(1);
  expect(filled.head.canonicals).toEqual(plain.head.canonicals);
  expect(filled.head.descriptions).toEqual(plain.head.descriptions);
  expect(filled.head.title).toBe(plain.head.title);
  expect(filled.head.robots, 'robots is the same as the plain build and says index').toEqual(plain.head.robots);
  expect(filled.head.robots.join(' ')).toContain('index');
  expect(filled.head.robots.join(' ')).not.toContain('noindex');
  // Every og: and twitter: tag the server sent is in the document after the app draws, once, with the
  // same contents. (The plain build's own copies are written by the app and can be dropped by
  // react-helmet-async on some loads, so the page's own HTML is the reference; where the plain build
  // has a tag, it must agree.)
  const sent = socialTagsOf(served);
  expect(Object.keys(sent).length, 'the server sent og: and twitter: tags').toBeGreaterThanOrEqual(8);
  expect(filled.head.socialTags, 'og: and twitter: tags after the app draws equal the ones the server sent').toEqual(sent);
  expect(filled.head.socialTags['og:url'], 'og:url exactly once').toEqual([filled.head.canonicals[0]]);
  for (const [key, value] of Object.entries(plain.head.socialTags)) expect(filled.head.socialTags[key], key).toEqual(value);
  expect(filled.head.ldJson).toEqual(plain.head.ldJson);
  expect(unexpectedErrors([...filled.errors].sort(), pagePath), 'no console error the plain build lacks').toEqual(unexpectedErrors([...plain.errors].sort(), pagePath));
  expect(unexpectedErrors(filled.errors, pagePath), 'no console error at all, except the named third-party ones').toEqual([]);
  return { filled, plain };
}

test.describe('signed out', () => {
  for (const p of FILLED_PAGES) {
    for (const width of WIDTHS) {
      test(`${p.path} at ${width}px`, async ({ browser }) => {
        const shot = p.path === '/manifesto' || p.path === '/cm' ? `${p.path.slice(1)}-js-on-${width}` : undefined;
        await compare(browser, p.path, width, undefined, shot);
      });
    }
  }
});

test.describe('signed in', () => {
  let user: TestUser;
  let signedIn: State;
  let visits = 0;
  test.beforeAll(async () => {
    user = await createTestUser({ name: 'P1765 Reader' });
    signedIn = await signedInState(user.email);
    backendRequests.auth = backendRequests.rest = backendRequests.other = 0;
  });
  test.afterAll(async () => {
    console.log(`[p1765] signed-in traffic: 1 password sign-in from Node; browsers made ${backendRequests.auth} auth, ${backendRequests.rest} rest and ${backendRequests.other} other requests to the backend across ${visits} page visits`);
    if (user?.user?.id) await deleteTestUser(user.user.id);
  });

  for (const p of FILLED_PAGES) {
    for (const width of WIDTHS) {
      test(`${p.path} at ${width}px`, async ({ browser }) => {
        visits += 3;
        await compare(browser, p.path, width, signedIn);
      });
    }
  }
});
