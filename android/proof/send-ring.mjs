#!/usr/bin/env node
// P1738 Part 0, criterion 5 only: sends one "ring" data message to the push token registered to a
// TEST user, through Firebase's server API (HTTP v1) with the proof project's service-account key.
// No dependencies: the key signs its own token request with Node's crypto.
//
//   node android/proof/send-ring.mjs --user <TEST user id> --shell twa|capacitor [--key <service-account json>] [--caller <name>]
//   node android/proof/send-ring.mjs --check-key [--key <service-account json>]
//
// The key defaults to .private/p1738-fcm-sa.json in the main checkout. The TEST server address and
// its service key are read from .env.test.local. Nothing secret is printed or passed as an argument,
// and the push token is shown by its last six characters only.
import { execFileSync } from 'node:child_process';
import { createSign, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setDefaultResultOrder } from 'node:dns';
import { setDefaultAutoSelectFamily } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Node races IPv6 against IPv4; behind a VPN that refuses IPv6 the race gives up on IPv4 as well
// (measured 2026-11-27: Google's token endpoint timed out until this was off). So no race, and the
// IPv4 address is tried first; a host with only an IPv6 address is still reachable.
setDefaultAutoSelectFamily(false);
setDefaultResultOrder('ipv4first');

// Every request gets 20 seconds, answer body included; a stall names the step, so the operator
// knows how far it got. Returns the status and the parsed body ({} when it is not JSON).
async function request(step, url, options) {
  try {
    // Every request carries a key or a signed assertion, so none follows a redirect to another address.
    const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let body = {};
    try { body = JSON.parse(text) || {}; } catch { /* not JSON: callers treat it as no detail */ }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    const why = e && e.name === 'TimeoutError' ? 'no answer within 20 seconds' : String(e && e.message);
    fail(`${step}: ${why}` + (step === 'send' ? '; Firebase may or may not have accepted the ring, so check the phone before sending again' : ''));
  }
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
function fail(message) {
  console.error(`send-ring: ${message}`);
  process.exit(1);
}

// --check-key: proves the key and the API without a phone. It sends a validate-only message to a
// made-up token, so a working key gets the token refused (400) and a broken one fails earlier.
const checkKey = process.argv.includes('--check-key');
const userId = arg('user');
if (!checkKey && (!userId || !/^[0-9a-f-]{36}$/.test(userId))) fail('--user must be a TEST user id (a UUID)');
// Each app registers its own token (proof-push.js), so the ring names which one it is for.
const shell = arg('shell');
if (!checkKey && !['twa', 'capacitor'].includes(shell)) fail('--shell must be twa or capacitor');
// Handed back to the page on Accept; the record matches the page's call id against this one.
const callId = randomUUID();
const caller = (arg('caller') || 'Proof caller').slice(0, 40);

const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const mainRepo = dirname(resolve(repo, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).trim()));
const keyPath = arg('key') || join(mainRepo, '.private', 'p1738-fcm-sa.json');

// The resolver below reads the MAIN checkout's flip state, so the address and key come from the
// same file (a worktree's copy is normally a link to it, but this does not rely on that).
let envText;
function envValue(name) {
  // One read of the file serves every value, so the address and key cannot come from two versions.
  envText ??= readFileSync(join(mainRepo, '.env.test.local'), 'utf8');
  const found = envText.split('\n')
    .map((line) => line.trim().match(new RegExp(`^(?:export\\s+)?${name}\\s*=\\s*(\\S*)`)))
    .filter(Boolean).map((m) => m[1].replace(/^["']|["']$/g, ''));
  if (found.length !== 1 || !found[0]) fail(`${name} in .env.test.local is missing or defined more than once`);
  return found[0];
}
// 1. The token the page registered to this user (TEST, user metadata).
let reg = { token: 'p1738-check-key-not-a-real-token' }; // gitleaks:allow (made-up value, refused by design)
if (!checkKey) {
  // The service key goes only to the self-hosted TEST server. The repo's resolver (P1591, run from
  // the main checkout) judges THIS read of the file: its two address lines go to it through its
  // --file seam, and it answers "selfhosted" only when both equal the self-hosted server's fixed
  // address. The address checked is then the address used, with the key from the same read.
  const supabaseUrl = envValue('VITE_SUPABASE_URL');
  let active = '';
  const dir = mkdtempSync(join(tmpdir(), 'p1738-send-ring-'));
  try {
    writeFileSync(join(dir, 'addresses'), `VITE_SUPABASE_URL=${supabaseUrl}\nSELFHOSTED_TEST_ORIGIN=${envValue('SELFHOSTED_TEST_ORIGIN')}\n`, { mode: 0o600 });
    active = execFileSync('bash', ['-c', 'source scripts/lib/active-test.sh && active_test_target'],
      { cwd: mainRepo, encoding: 'utf8', env: { ...process.env, CP_ACTIVE_TEST_FILE: join(dir, 'addresses') } }).trim();
  } catch { /* reported below */ } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (active !== 'selfhosted') fail(`the TEST address in .env.test.local is ${active || 'not recognised'}, not the self-hosted server; refusing to send the service key`);
  // The active address must be exactly the self-hosted TEST server's recorded origin, not merely
  // some https address that is not a hosted Supabase project.
  let origin = '';
  try { origin = new URL(supabaseUrl).origin; } catch { /* reported below */ }
  if (!origin.startsWith('https://') || origin !== new URL(envValue('SELFHOSTED_TEST_ORIGIN')).origin) fail('VITE_SUPABASE_URL is not the self-hosted TEST server');
  const serviceKey = envValue('SUPABASE_SERVICE_ROLE_KEY');
  const userRes = await request('TEST user lookup', `${supabaseUrl}/auth/v1/admin/users/${userId}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    redirect: 'error', // never follow the key to another address
  });
  if (!userRes.ok) fail(`TEST auth server answered ${userRes.status} for that user`);
  reg = (userRes.body.user_metadata || {})[`p1738_push_${shell}`];
  if (!reg || !reg.token) fail(`no ${shell} push token is registered to that user; open the proof page in that app first`);
  // The person can edit their own metadata, so the slot is only a claimed destination: check its shape.
  if (typeof reg.token !== 'string' || !/^[A-Za-z0-9_:-]{20,4096}$/.test(reg.token)) fail(`the ${shell} slot does not hold a push token`);
  // Shown quoted and escaped, since the person can put anything in these, newlines and terminal codes included.
  const shown = (v) => (typeof v === 'string' ? JSON.stringify(v).slice(0, 80) : `(${v === null ? 'null' : typeof v})`);
  console.log(`send-ring: TEST user ${userId} has a ${shell} token …${reg.token.slice(-6)} (app ${shown(reg.version)}, registered ${shown(reg.registered_at)})`);
}

// 2. An access token from the service-account key (OAuth 2.0 JWT bearer grant).
let sa;
try {
  sa = JSON.parse(readFileSync(keyPath, 'utf8'));
} catch {
  fail(`cannot read the service-account key file at ${keyPath}`);
}
if (sa.type !== 'service_account' || !sa.client_email || !sa.private_key || !sa.project_id) fail('the key file is not a service-account key');
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
  iss: sa.client_email,
  scope: 'https://www.googleapis.com/auth/firebase.messaging',
  aud: 'https://oauth2.googleapis.com/token',
  iat: now,
  exp: now + 600,
})}`;
const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url')}`;
const tokenRes = await request('Google token exchange', 'https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
});
if (!tokenRes.ok) fail(`Google token endpoint answered ${tokenRes.status}`);
const { access_token: accessToken } = tokenRes.body;
if (typeof accessToken !== 'string' || !accessToken) fail('Google token endpoint answered without an access token');

// 3. The ring: a data message, high priority so it wakes a dozing phone, short life so a late
// delivery does not ring for a call that is over.
const sendRes = await request('send', `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ validate_only: checkKey, message: {
    token: reg.token,
    // `for`: the user the ring is meant for; the page passes only if that user is the one signed in.
    data: { type: 'ring', caller, call: callId, for: checkKey ? '' : userId },
    android: { priority: 'HIGH', ttl: '30s' },
  } }),
});
const body = sendRes.body;
if (checkKey) {
  // Only a refusal of the token itself counts; any other bad-request reason means the check is broken.
  const ok = sendRes.status === 400 && body.error && body.error.status === 'INVALID_ARGUMENT'
    && /registration token/i.test(body.error.message || '');
  console.log(`send-ring: --check-key: Firebase answered ${sendRes.status} ${body.error ? `${body.error.status}: ${body.error.message}` : ''}; `
    + (ok ? 'key and API work (only the made-up token was refused)' : 'unexpected, the key or the API is not working'));
  process.exit(ok ? 0 : 1);
}
if (!sendRes.ok) fail(`Firebase answered ${sendRes.status}: ${body.error ? `${body.error.status} ${body.error.message}` : 'no detail'}`);
// A success names the message it created; without that name the send is not confirmed.
if (typeof body.name !== 'string' || !body.name) fail(`Firebase answered ${sendRes.status} without a message name; the ring is not confirmed, so check the phone before sending again`);
console.log(`send-ring: sent call ${callId} at ${new Date().toISOString()} via project ${sa.project_id}: ${body.name}`);
