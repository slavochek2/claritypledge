#!/usr/bin/env node
// P1762: set up the two demo reviewer logins on one environment.
//
//   node scripts/p1762-provision-demo.mjs --env test|prod
//
// Idempotent. On the first run it makes a keyed-hash secret and two random passwords and keeps them
// ONLY in <main checkout>/.private/p1762-demo-logins/<env>.env (mode 600); later runs reuse that file,
// so a re-run never changes a password. Nothing secret is printed, logged or passed on a command line.
//
// Steps: the two accounts (no password, fake names) → their profiles → their direct chat with calls on
// → their keyed hashes in public.demo_accounts → the function secrets → the switch on.
// TEST secrets go through scripts/selfhosted/deploy-functions.sh --secrets; prod through
// `supabase secrets set --env-file` (a temp file, mode 600, removed afterwards).
import { createClient } from '@supabase/supabase-js';
import { createHmac, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const PROD_REF = 'besjtuodziykmjidubzw';
const ALERT_TO = 'ops@claritypledge.com';
const ACCOUNTS = [
  { n: 1, email: 'reviewer1@demo.claritypledge.com', name: 'Demo Reviewer One', slug: 'demo-reviewer-one' },
  { n: 2, email: 'reviewer2@demo.claritypledge.com', name: 'Demo Reviewer Two', slug: 'demo-reviewer-two' },
];

const die = (m) => { console.error(`p1762-provision: ${m}`); process.exit(1); };
const argEnv = process.argv[2] === '--env' ? process.argv[3] : process.argv[2]?.replace(/^--env=/, '');
if (argEnv !== 'test' && argEnv !== 'prod') die('usage: --env test|prod');

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const mainRoot = dirname(resolve(git('rev-parse', '--path-format=absolute', '--git-common-dir')));
const worktreeRoot = git('rev-parse', '--show-toplevel');

function parseEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

// 1. The secret file: read it, or make it once.
const secretDir = join(mainRoot, '.private', 'p1762-demo-logins');
const secretFile = join(secretDir, `${argEnv}.env`);
mkdirSync(secretDir, { recursive: true, mode: 0o700 });
let secrets = parseEnvFile(secretFile);
const pw = () => randomBytes(18).toString('base64url'); // 144 random bits
if (!secrets.DEMO_LOGIN_KEY) {
  secrets = { DEMO_LOGIN_KEY: randomBytes(32).toString('hex') };
  for (const a of ACCOUNTS) { secrets[`REVIEWER${a.n}_EMAIL`] = a.email; secrets[`REVIEWER${a.n}_PASSWORD`] = pw(); }
  writeFileSync(secretFile, Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  console.log(`made new secrets in ${secretFile}`);
} else {
  console.log(`reusing secrets in ${secretFile}`);
}
chmodSync(secretFile, 0o600);
for (const a of ACCOUNTS) if (!secrets[`REVIEWER${a.n}_PASSWORD`]) die(`${secretFile} lacks REVIEWER${a.n}_PASSWORD`);

// 2. Where and with what key.
let url, serviceKey;
if (argEnv === 'test') {
  const e = parseEnvFile(join(homedir(), '.config', 'cp-selfhosted-test', 'env'));
  url = e.SUPABASE_URL; serviceKey = e.SERVICE_ROLE_KEY;
  if (!url || !serviceKey) die('TEST env file lacks SUPABASE_URL or SERVICE_ROLE_KEY');
} else {
  url = `https://${PROD_REF}.supabase.co`;
  const { keyringGet } = await import(join(worktreeRoot, 'scripts', 'lib', 'keyring.mjs'));
  serviceKey = keyringGet('PROD_SUPABASE_SERVICE_ROLE_KEY', 'p1762 provision demo logins on prod');
  if (!serviceKey) die('prod service key not granted');
}
const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

// 3. Accounts and profiles.
async function findUser(email) {
  for (let page = 1; page < 200; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) die(`listing users: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 1000) return null;
  }
  die('user listing did not end');
}
const ids = {};
for (const a of ACCOUNTS) {
  let u = await findUser(a.email);
  if (!u) {
    const { data, error } = await db.auth.admin.createUser({ email: a.email, email_confirm: true, user_metadata: { full_name: a.name } });
    if (error) die(`creating ${a.email}: ${error.message}`);
    u = data.user;
    console.log(`created account ${a.email}`);
  }
  ids[a.n] = u.id;
  const { error: pe } = await db.from('profiles').upsert(
    { id: u.id, email: a.email, name: a.name, slug: a.slug, has_pledged: true, is_verified: true }, { onConflict: 'id', ignoreDuplicates: true });
  if (pe) die(`profile for ${a.email}: ${pe.message}`);
  // is_verified is set again for a profile that already existed (the upsert above skips it):
  // demo accounts sign in through /demo-login and never pass the magic-link callback that sets
  // it, so without it their own profile shows "Verify Your Email" to a reviewer.
  const { error: ve } = await db.from('profiles').update({ is_verified: true }).eq('id', u.id);
  if (ve) die(`verifying the profile for ${a.email}: ${ve.message}`);
}

// 4. Their direct chat, with calls on.
const [lo, hi] = [ids[1], ids[2]].sort();
let { data: conv, error: ce } = await db.from('chat_conversations').select('id, calls_enabled')
  .eq('kind', 'dm').eq('dm_user_a', lo).eq('dm_user_b', hi).maybeSingle();
if (ce) die(`reading the demo chat: ${ce.message}`);
if (!conv) {
  ({ data: conv, error: ce } = await db.from('chat_conversations')
    .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: lo, calls_enabled: true }).select('id, calls_enabled').single());
  if (ce) die(`making the demo chat: ${ce.message}`);
  console.log('made the demo chat');
} else if (!conv.calls_enabled) {
  const { error } = await db.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv.id);
  if (error) die(`turning calls on: ${error.message}`);
}

// 5. The list: each account's own keyed hash.
for (const a of ACCOUNTS) {
  const pw_hash = createHmac('sha256', secrets.DEMO_LOGIN_KEY).update(secrets[`REVIEWER${a.n}_PASSWORD`]).digest('hex');
  const { error } = await db.from('demo_accounts').upsert({ user_id: ids[a.n], pw_hash }, { onConflict: 'user_id' });
  if (error) die(`listing ${a.email}: ${error.message}`);
}
console.log('demo list holds both accounts');

// 6. Function secrets, never on a command line.
if (argEnv === 'test') {
  const fnEnv = join(homedir(), '.config', 'cp-selfhosted-test', 'functions.env');
  const have = parseEnvFile(fnEnv);
  const want = { DEMO_LOGIN_KEY: secrets.DEMO_LOGIN_KEY, DEMO_ALERT_EMAIL: ALERT_TO };
  const changed = Object.entries(want).some(([k, v]) => have[k] !== v);
  if (changed) {
    const kept = existsSync(fnEnv) ? readFileSync(fnEnv, 'utf8').split('\n').filter((l) => !/^DEMO_(LOGIN_KEY|ALERT_EMAIL)=/.test(l) && l !== '') : [];
    writeFileSync(fnEnv, [...kept, ...Object.entries(want).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n', { mode: 0o600 });
    execFileSync(join(worktreeRoot, 'scripts', 'selfhosted', 'deploy-functions.sh'), ['--secrets'], { stdio: ['ignore', 'inherit', 'inherit'] });
  }
  console.log('TEST function secrets set');
} else {
  const tmp = mkdtempSync(join(tmpdir(), 'p1762-'));
  const f = join(tmp, 'secrets.env');
  try {
    writeFileSync(f, `DEMO_LOGIN_KEY=${secrets.DEMO_LOGIN_KEY}\nDEMO_ALERT_EMAIL=${ALERT_TO}\n`, { mode: 0o600 });
    execFileSync('supabase', ['secrets', 'set', '--env-file', f, '--project-ref', PROD_REF], { stdio: ['ignore', 'ignore', 'inherit'] });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log('prod function secrets set');
}

// 7. The switch on.
const { error: se } = await db.rpc('demo_login_set', { p_enabled: true });
if (se) die(`switch: ${se.message}`);
console.log(`done: ${argEnv} demo login is on`);
