/**
 * P1711: a call in a chat passes the live site's headers. The dev server sends no CSP and no Permissions-Policy, so a
 * call works locally and is blocked live unless vercel.json allows the call engine's host and the camera.
 *
 * The call engine is reached at wss://<project>.livekit.cloud and, for its region checks, https:// on the same host;
 * a region may answer on a deeper name under livekit.cloud. Host matching follows the CSP rule for "*." sources
 * (any name ending in ".livekit.cloud"). Controls: a look-alike host and a plain http/ws URL must be refused.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function header(key: string): string {
  const vercel = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
  return vercel.headers.find((h) => h.source === '/(.*)')!.headers.find((h) => h.key === key)!.value;
}

function sources(directive: string): string[] {
  const d = header('Content-Security-Policy').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${directive} `));
  return (d ?? '').split(/\s+/).slice(1);
}

/** CSP host-source matching for scheme://host or scheme://*.host sources (no ports or paths in ours). */
function allowed(url: string, directive: string): boolean {
  const u = new URL(url);
  return sources(directive).some((src) => {
    const m = /^([a-z]+):\/\/(\*\.)?([^/:]+)$/.exec(src);
    if (!m || `${m[1]}:` !== u.protocol) return false;
    return m[2] ? u.hostname.endsWith(`.${m[3]}`) : u.hostname === m[3];
  });
}

describe('P1711 room calls pass the production headers', () => {
  it.each([
    'wss://claritypledge-abc123.livekit.cloud/rtc',
    'https://claritypledge-abc123.livekit.cloud/settings/regions',
    'wss://claritypledge-abc123.ofra1a.production.livekit.cloud/rtc',
  ])('the call engine at %s is allowed by connect-src', (url) => {
    expect(allowed(url, 'connect-src')).toBe(true);
  });

  it.each([
    'wss://livekit.cloud.example.com/rtc',
    'wss://evil-livekit.cloud/rtc',
    'ws://claritypledge-abc123.livekit.cloud/rtc',
    'http://claritypledge-abc123.livekit.cloud/x',
  ])('controls: %s is refused', (url) => {
    expect(allowed(url, 'connect-src')).toBe(false);
  });

  it('the page may use the camera and the microphone itself, and nothing else may', () => {
    const policy = header('Permissions-Policy');
    expect(policy).toMatch(/(^|, )camera=\(self\)(,|$)/);
    expect(policy).toMatch(/(^|, )microphone=\(self\)(,|$)/);
    expect(policy).toMatch(/(^|, )geolocation=\(\)(,|$)/);
  });
});
