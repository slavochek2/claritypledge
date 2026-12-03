/** P1765 e2e helpers shared by the filled-page specs. */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { TEST_PASSWORD } from '../helpers/test-user';
import { BASE_URL, SHOTS_DIR } from './paths';

type StorageState = Exclude<Parameters<Browser['newContext']>[0], undefined>['storageState'];

export const FILLED_PAGES = [
  { path: '/builders', title: 'Build the Right Thing | Clarity Pledge' },
  { path: '/communities', title: 'Clarity Group Terms for communities | Clarity Pledge' },
  { path: '/hiring', title: "Keep the Key Hire You Can't Afford to Lose | Clarity Pledge" },
  { path: '/founder', title: 'Clarity Program for Co-Founders | Clarity Pledge' },
  { path: '/coach', title: 'Clarity Pledge for Coaches | Clarity Pledge' },
  { path: '/manifesto', title: 'The Clarity Pledge Manifesto | Clarity Pledge' },
  { path: '/about', title: 'About | Clarity Pledge' },
  { path: '/pricing', title: 'Clarity Champions Program — Clarity Pledge | Clarity Pledge' },
  { path: '/cm', title: 'Chiang Mai Events | Clarity Pledge' },
] as const;

/** Makes the harness server answer with the plain index.html, as the address did before filling. */
export const PLAIN_HEADERS = { 'x-p1765-plain': '1' };

export const WIDTHS = [320, 375, 1280] as const;

/** A context whose requests to the harness server (and only those) ask for the plain frame.
 *  A header on every request would also reach third-party origins and fail their CORS checks. */
export async function newPlainContext(browser: Browser, viewport: { width: number; height: number }, storageState?: StorageState): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport, storageState });
  await context.route(
    (url) => url.origin === BASE_URL,
    (route) => route.continue({ headers: { ...route.request().headers(), ...PLAIN_HEADERS } }),
  );
  return context;
}

/** A tag in the document that carries the filled mark (index.html's own CSS names the word too). */
export const FILLED_TAG = /<(title|meta|link|style|noscript|script|div)\b[^>]*\sdata-filled/;

/** Same text, or (when the page's own numbers move between loads) same text with digits masked. */
export function textsMatch(filled: string, plainA: string, plainB: string): boolean {
  if (filled === plainA || filled === plainB) return true;
  const mask = (s: string) => s.replace(/\d+/g, '#');
  return mask(plainA) === mask(plainB) && mask(filled) === mask(plainA);
}

const authStorageKey = () => `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;

/** One password sign-in (from Node, not a browser), returned as a storage state every context of
 *  the run reuses. The whole signed-in run therefore costs the TEST backend one sign-in. */
export async function signedInState(email: string): Promise<{ state: StorageState; storageKey: string }> {
  const client = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error || !data.session) throw new Error(`signIn failed for ${email}: ${error?.message}`);
  const s = data.session;
  const value = JSON.stringify({
    access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at,
    expires_in: s.expires_in, token_type: 'bearer', user: s.user,
  });
  const storageKey = authStorageKey();
  return { state: { cookies: [], origins: [{ origin: BASE_URL, localStorage: [{ name: storageKey, value }] }] }, storageKey };
}

/** Counts the browser's requests to the TEST backend, by kind, for the run's traffic report. */
export const backendRequests = { auth: 0, rest: 0, other: 0 };
export function countBackendRequests(page: Page) {
  const backend = process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).origin : null;
  page.on('request', (r) => {
    if (!backend || !r.url().startsWith(backend)) return;
    if (r.url().includes('/auth/v1/')) backendRequests.auth++;
    else if (r.url().includes('/rest/v1/')) backendRequests.rest++;
    else backendRequests.other++;
  });
}

/** Console messages that are another party's and nothing this change can touch, by address. Each
 *  entry is as narrow as the message allows. */
export const ALLOWED_ERRORS: Array<{ path: string; pattern: RegExp; why: string }> = [
  { path: '/cm', pattern: /^console: Framing 'https:\/\/calendar\.google\.com\/' violates the following report-only Content Security Policy directive: "frame-ancestors 'self'"\./, why: 'the embedded Google Calendar frame reports its own frame policy' },
];

export function unexpectedErrors(errors: string[], pagePath: string): string[] {
  return errors.filter((e) => !ALLOWED_ERRORS.some((a) => a.path === pagePath && a.pattern.test(e)));
}

export function shotPath(name: string): string {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  return path.join(SHOTS_DIR, `${name}.png`);
}

/** Console errors and uncaught page errors, as one list of strings. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** The app has drawn: #root lost its data-filled mark and the loader is gone. */
export async function waitForAppDrawn(page: Page) {
  await page.waitForFunction(() => {
    const r = document.getElementById('root');
    return !!r && !r.hasAttribute('data-filled') && r.children.length > 0;
  });
  await expect(page.locator('#app-shell-loader')).toBeHidden();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
}

export async function rootText(page: Page): Promise<string> {
  return (await page.locator('#root').innerText()).replace(/\s+/g, ' ').trim();
}

export interface HeadState {
  title: string;
  canonicals: string[];
  descriptions: string[];
  ogUrls: string[];
  ogTitles: string[];
  /** Every og: and twitter: tag, as "kind:key" to its contents (one entry per tag in the document). */
  socialTags: Record<string, string[]>;
  filledMarks: number;
  ldJson: string[];
  robots: string[];
}

export async function headState(page: Page): Promise<HeadState> {
  return page.evaluate(() => {
    const all = (sel: string, attr: string) => [...document.querySelectorAll(sel)].map((e) => e.getAttribute(attr) ?? '');
    return {
      title: document.title,
      canonicals: all('link[rel="canonical"]', 'href'),
      descriptions: all('meta[name="description"]', 'content'),
      ogUrls: all('meta[property="og:url"]', 'content'),
      ogTitles: all('meta[property="og:title"]', 'content'),
      socialTags: [...document.querySelectorAll('meta')].reduce<Record<string, string[]>>((acc, m) => {
        const key = m.getAttribute('property') ?? m.getAttribute('name') ?? '';
        if (/^(og|twitter):/.test(key)) (acc[key] ??= []).push(m.getAttribute('content') ?? '');
        return acc;
      }, {}),
      filledMarks: document.querySelectorAll('[data-filled]').length,
      ldJson: [...document.querySelectorAll('script[type="application/ld+json"]')].map((e) => e.textContent ?? ''),
      robots: all('meta[name="robots"]', 'content'),
    };
  });
}

/** The og: and twitter: tags a filled page's own HTML carries, as the server sends them. */
export function socialTagsOf(html: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of html.matchAll(/<meta\s+(property|name)="((?:og|twitter):[^"]+)"\s+content="([^"]*)"[^>]*data-filled/g)) {
    (out[m[2]] ??= []).push(m[3].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  }
  return out;
}

/** The lazy chunk a filled address loads for its page, by file-name prefix (Vite names it after the page file). */
export const ROUTE_CHUNK: Record<string, string> = {
  '/builders': 'build-right-thing-landing', '/communities': 'communities-page', '/hiring': 'program-page',
  '/founder': 'old-landing-2', '/coach': 'coach-partnership-page', '/manifesto': 'full-article-page',
  '/about': 'about-page', '/pricing': 'offers-page', '/cm': 'chiang-mai-page',
};
