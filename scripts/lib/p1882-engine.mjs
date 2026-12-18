/**
 * p1882-engine.mjs: which LiveKit server the engine trial talks to, and every refusal, decided before any browser,
 * dev server or network call (P1882).
 *
 *   P1882_ENGINE=self    our own server on the TEST machine (costs nothing)
 *   P1882_ENGINE=cloud   LiveKit Cloud's TEST project, the check before a change to calls is released. It spends the
 *                        allowance real users share (about 6 participant-minutes), so it runs only when named.
 *
 * There is no default engine. The values come from ~/.config/cp-selfhosted-test/livekit-{self,cloud}.env (mode 600) and
 * are never printed. The address is pinned here for both: a file that names the prod project, or any other host, is
 * refused whatever key it holds.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SELFHOSTED_TEST_REF, testRefForUrl } from './test-target.mjs';
import { isListing } from './p1608-guard.mjs';

export const SELF_HOST = 'livekit.136-85-1-126.sslip.io';
export const SELF_IP = '136.85.1.126';
/** sha256 of LiveKit Cloud's TEST project host. The host itself stays out of this public repo. */
export const CLOUD_TEST_HOST_SHA256 = 'df1ba34ce0ea1300c296fb16827a5e63f07572d55f7ccca5b1eb1d0c23ae43e1';
const NAMES = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'];

export const confDir = (env = process.env) => env.CP_SELFHOSTED_CONF || path.join(os.homedir(), '.config/cp-selfhosted-test');

/** Why this address is not the named engine's, or null. */
export function hostRefusal(engine, url) {
  let u;
  try { u = new URL(url); } catch { return 'LIVEKIT_URL is not a URL'; }
  if (u.protocol !== 'wss:' || u.port || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return 'LIVEKIT_URL must be wss://host with nothing else';
  if (engine === 'self') return u.hostname === SELF_HOST ? null : 'the address is not our own TEST server';
  return createHash('sha256').update(u.hostname).digest('hex') === CLOUD_TEST_HOST_SHA256 ? null
    : "the address is not LiveKit Cloud's TEST project (the prod project is refused here too)";
}

/** { engine, url, host, apiKey, apiSecret }, or throws with a reason that holds no value from the file. */
export function readEngine(env = process.env) {
  const engine = env.P1882_ENGINE;
  if (engine !== 'self' && engine !== 'cloud') throw new Error('name the engine: P1882_ENGINE=self or P1882_ENGINE=cloud (there is no default)');
  const file = path.join(confDir(env), `livekit-${engine}.env`);
  if (!fs.existsSync(file)) throw new Error(`livekit-${engine}.env is missing; scripts/selfhosted/livekit.sh install writes it`);
  if ((fs.statSync(file).mode & 0o077) !== 0) throw new Error(`livekit-${engine}.env must be mode 600`);
  const v = Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const missing = NAMES.filter((n) => !v[n]);
  if (missing.length) throw new Error(`livekit-${engine}.env has no ${missing.join(', ')}`);
  const why = hostRefusal(engine, v.LIVEKIT_URL);
  if (why) throw new Error(why);
  return { engine, url: v.LIVEKIT_URL, host: new URL(v.LIVEKIT_URL).hostname, apiKey: v.LIVEKIT_API_KEY, apiSecret: v.LIVEKIT_API_SECRET };
}

/** The refusal text, or null when the run may go ahead. */
export function p1882Refusal({ url, env = process.env, argv = process.argv }) {
  if (isListing(argv)) return null;
  if (argv.some((x) => /^--(retries|repeat-each)\b/.test(x))) return '--retries and --repeat-each are refused: a retry against LiveKit Cloud spends real users\' minutes. Nothing was started.';
  if (testRefForUrl(url, env) !== SELFHOSTED_TEST_REF) return 'the database URL is not the self-hosted TEST server. Nothing was started.';
  if (env.CP_TEST_LANE) return 'a TEST lane has no calls; run it from a worktree on the main lane. Nothing was started.';
  try { readEngine(env); } catch (e) { return `${e.message}. Nothing was started.`; }
  return null;
}
