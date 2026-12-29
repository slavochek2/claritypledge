/**
 * P1738 Solution 11: the banner's exclusions and the website's copy of the hand-back list, run on the REAL rules
 * file (src/lib/app-link-rules.json). The app's own check is LinkRulesTest.java on the same file;
 * scripts/test-p1738-link-rules.sh runs both and proves each fails when an entry is removed (epistemic gate 7d).
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  appIntentUrl,
  captureFirstAddress,
  firstAddress,
  isBannerSkipped,
  isHandBackPath,
  normalisePath,
  __resetFirstAddressForTests,
} from '@/lib/app-link-rules';
import rules from '@/lib/app-link-rules.json';

const HAND_BACK = [
  '/auth/callback', '/auth/callback/', '/events/../auth/callback', '/events/%2e%2e/auth/callback', '//auth/callback',
  '/auth/%63allback', '/Auth/Callback', '/blog-subscribed', '/basket', '/basketball', '/api/join-redirect',
  '/filled/about.html',
];
const APP = [
  '/', '/events/clarity-night/room', '/m/abc123', '/chats/c/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0', '/live/ABC123',
  '/groups/x/join', '/about', '/p/someone', '/letter/1', '/auth/verify', '/me', '/chat', '/home/x', '/apix', '/p/jane.doe',
  '/groups/v2.0', '/p/xhtml',
];

describe('the hand-back list (same answers as LinkRules.java)', () => {
  it.each(HAND_BACK)('%s is handed back', (p) => expect(isHandBackPath(p)).toBe(true));
  it.each(APP)('%s loads in the app', (p) => expect(isHandBackPath(p)).toBe(false));
  it('refuses encoded separators and double encoding', () => {
    for (const p of ['/chats/%2f..', '/a%5Cb', '/chats/%252e', '/x%zz']) expect(normalisePath(p)).toBeNull();
  });
});

describe('Stripe returns (read from Stripe)', () => {
  it('hands back /pricing only with ?subscribed, and /intro and /signup', () => {
    expect(isHandBackPath('/pricing', '?subscribed=1')).toBe(true);
    expect(isHandBackPath('/pricing', '')).toBe(false);
    expect(isHandBackPath('/pricing', '?subscribedx=1')).toBe(false);
    expect(isHandBackPath('/intro')).toBe(true);
    expect(isHandBackPath('/signup')).toBe(true);
  });
});

describe('the rules file', () => {
  it('lists file extensions as plain letters and digits, so both checks build the same pattern', () => {
    for (const e of rules.handBack.fileExtensions) expect(e).toMatch(/^[a-z0-9]+$/);
  });
  it('holds plain lowercase paths (they become Java string literals) and "path?param" rules', () => {
    const lists = [rules.handBack.paths, rules.handBack.prefixes, rules.bannerSkip.paths, rules.bannerSkip.prefixes];
    for (const p of lists.flat()) expect(p).toMatch(/^\/[a-z0-9/_-]*$/);
    for (const r of rules.handBack.withParam) expect(r).toMatch(/^\/[a-z0-9/_-]*\?[a-z0-9_-]+$/);
  });
});

describe('the banner exclusions', () => {
  const SKIPPED = [
    '/login', '/signup', '/auth/verify', '/auth/event-link', '/auth/call-link', '/sign-pledge', '/sign-pledge/confirm',
    '/agreements/confirm-email', '/pricing', '/program', '/offers', '/donate', '/donate/50', '/Login/', ...HAND_BACK,
  ];
  it.each(SKIPPED)('no banner when the first address is %s', (p) => expect(isBannerSkipped(p)).toBe(true));
  it.each(['/events/clarity-night/room', '/chats/c/1', '/me', '/chat', '/home/x', '/', '/about', '/p/someone'])(
    'banner allowed when the first address is %s',
    (p) => expect(isBannerSkipped(p)).toBe(false),
  );
});

describe('the first address', () => {
  beforeEach(() => __resetFirstAddressForTests());
  it('keeps the address first opened, so /me forwarded to /login still shows the banner', () => {
    captureFirstAddress({ host: 'claritypledge.com', pathname: '/me', search: '' });
    captureFirstAddress({ host: 'claritypledge.com', pathname: '/login', search: '' });
    expect(firstAddress()?.pathname).toBe('/me');
    expect(isBannerSkipped(firstAddress()!.pathname)).toBe(false);
  });
});

describe('the button', () => {
  it('is a Chrome intent link to the first address with this page as the fallback', () => {
    const url = appIntentUrl(
      { host: 'claritypledge.com', pathname: '/events/x/room', search: '?a=1' },
      'com.claritypledge.app',
      'https://claritypledge.com/login?x=1;S.evil=2',
    );
    expect(url).toBe(
      'intent://claritypledge.com/events/x/room?a=1#Intent;scheme=https;package=com.claritypledge.app;' +
        'S.browser_fallback_url=https%3A%2F%2Fclaritypledge.com%2Flogin%3Fx%3D1%3BS.evil%3D2;end',
    );
  });
});

describe('P1738 app names its site for Chrome (asset_statements)', () => {
  // Found on the S25: with the `include` form Chrome's getInstalledRelatedApps() returned [], so the banner
  // never showed. Each flavour must name its own site directly as a web target.
  const gradle = readFileSync(resolve(__dirname, '../../android/app/android/app/build.gradle'), 'utf8');
  // Each flavour block, read separately so a swapped host fails (store -> claritypledge.com, apptest -> app-test).
  const statementOf = (flavour: string) => {
    const block = gradle.slice(gradle.indexOf(`${flavour} {`));
    const host = /trustedHost: "([^"]+)"/.exec(block)?.[1];
    const raw = /resValue "string", "asset_statements", '([^']*)'/.exec(block)?.[1];
    return { host, statement: raw ? JSON.parse(raw.replace(/\\\\"/g, '"')) : null };
  };

  it.each(['store', 'apptest'])('the %s flavour names its own host as a direct web target', (flavour) => {
    const { host, statement } = statementOf(flavour);
    expect(host).toBeTruthy();
    expect(statement).toEqual([
      { relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'web', site: `https://${host}` } },
    ]);
  });
});

