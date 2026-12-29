#!/usr/bin/env node
/**
 * @file edge-function-smoke.mjs
 * @description P890 — post-deploy / scheduled smoke for Supabase edge functions.
 *
 * The gap this closes: `deploy-functions.sh` checks secrets BEFORE deploying and
 * nothing after it. A bundle that uploads fine but throws at invocation time
 * (bad import, missing global, Deno-only API used wrong) exits 0 and 500s for
 * every real user until Sentry or a person surfaces it.
 *
 * ── What each probe actually proves (read before trusting a green run) ────────
 *
 * OPTIONS (no credentials) — THE BOOT PROOF.
 *   Measured against prod on 2026-09-09: the Supabase gateway does NOT require a
 *   JWT for OPTIONS, so the request reaches the function's own handler. A reply
 *   that matches the handler's coded OPTIONS branch therefore proves the module
 *   loaded and ran. A boot failure answers 5xx; an undeployed function answers
 *   404 `{"code":"NOT_FOUND"}` from the gateway.
 *
 * POST {} (no credentials) — THE CALLER-GATE PROOF (P1207), NOT a boot proof.
 *   For the 13 functions deployed WITH gateway JWT verification this 401 comes
 *   from the GATEWAY, before any function code runs. It proves the gate is up.
 *   It says nothing about the function behind it — that is what OPTIONS is for.
 *   `create-and-sign` is the exception (deployed --no-verify-jwt), so its 400
 *   does come from the handler.
 *
 * ── Safety ───────────────────────────────────────────────────────────────────
 * Every request is credential-free and lands on a documented refusal path. No
 * email is sent, no payment moves, no row is written. Deny paths are asserted to
 * be 4xx by a unit test, so a future table edit cannot quietly turn a probe into
 * a real invocation.
 *
 * Usage:
 *   node scripts/edge-function-smoke.mjs                       # all, against prod
 *   node scripts/edge-function-smoke.mjs --only a,b            # named subset
 *   node scripts/edge-function-smoke.mjs --base-url <url>      # other project
 *   EDGE_SMOKE_BASE_URL=... node scripts/edge-function-smoke.mjs
 *
 * Exit codes: 0 all pass · 1 at least one function failed · 2 misconfiguration
 * (table/filesystem drift, bad args) — a distinct code so "the smoke is broken"
 * never reads as "prod is broken".
 */

import { readdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PROD_FUNCTIONS_URL = 'https://besjtuodziykmjidubzw.supabase.co/functions/v1';
const SMOKE_ORIGIN = 'https://claritypledge.com';
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Per-function expectations, each recorded from a real prod response on
 * 2026-09-09 (see the header for what each half proves).
 *
 *   options.status      — the handler's own OPTIONS reply
 *   options.expectCors  — the handler answers preflight with an
 *                         Access-Control-Allow-Origin header. False for the two
 *                         functions with no OPTIONS branch, which answer from
 *                         their auth / method guard instead.
 *   deny.status         — credential-free POST {} must be refused with this 4xx
 *   deny.bodyIncludes   — optional substring that must appear in that refusal
 */
export const EDGE_FUNCTION_EXPECTATIONS = {
  'confirm-letter-response': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'create-and-open-letter': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // Deployed --no-verify-jwt (anonymous invitees reach it before they have an account; since
  // P1487 it validates the invitation and emails a sign-in link — it never returns a session), so the deny reply is the HANDLER's input validation, not the
  // gateway's. That makes this the one function whose deny path is also a boot
  // proof.
  'create-and-sign': {
    options: { status: 200, expectCors: true },
    deny: { status: 400, bodyIncludes: 'INVALID_INPUT' },
  },
  // No OPTIONS branch: cron-only, authorised by CRON_SECRET. Its 401 on OPTIONS
  // is the handler's own refusal, which is exactly the boot proof we need.
  'dispatch-event-emails': {
    options: { status: 401, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1810: cron-only like dispatch-event-emails (CRON_SECRET, gateway JWT verified).
  'send-message-alerts': {
    options: { status: 401, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1380: deployed --no-verify-jwt (called by the app's "Continue" page before sign-in; the
  // hashed, single-use ticket is the credential). A POST {} carries no ticket, so the deny reply
  // is the HANDLER's input check — a boot proof, like create-and-sign. Recorded from the handler
  // code, not yet from a prod response: confirm on the first post-deploy smoke.
  'event-email-link': {
    options: { status: 200, expectCors: true },
    deny: { status: 400, bodyIncludes: 'invalid ticket' },
  },
  // No OPTIONS branch either: the handler's method guard answers 405 first.
  //
  // ⚠ The deny status below records a state that looks WRONG for this function's real
  // caller, and is deliberately recorded rather than smoothed over. Its caller is the
  // `tx_jobs_enqueue` AFTER INSERT trigger, which sends `x-webhook-secret` and NO
  // `Authorization` header (20260813120000_p1064_tx_jobs_enqueue_from_vault.sql). This
  // function is deployed WITH gateway JWT verification (deploy-functions.sh gives
  // --no-verify-jwt to create-and-sign alone), and prod answers a credential-free POST
  // with the gateway's own `UNAUTHORIZED_NO_AUTH_HEADER` — measured 2026-09-08. So the
  // trigger's request appears unable to reach this handler at all, which is the P1256
  // shape exactly: a loud, recorded refusal nobody reads. NOT fixed here — the remedy is
  // either --no-verify-jwt for this function or sending the anon key from the trigger,
  // and that is a security call for the founder. Raised in the P890 report.
  'enqueue-transcription': {
    options: { status: 405, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1307: same shape as enqueue-transcription — no OPTIONS branch (the method guard answers
  // 405), deployed WITH gateway JWT verification. Unlike that function, its caller (the
  // transcribe_room_job_dispatch trigger) sends the anon key in Authorization plus
  // x-cron-secret, so the gateway admits it and the handler checks the secret. A
  // credential-free POST is refused by the gateway before the handler runs.
  'enqueue-room-transcription': {
    options: { status: 405, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'explain-back-signed-url': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'gcs-signed-url': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1511. Deployed with gateway JWT verification, so the credential-free deny is the gateway's.
  // P1576: voice notes. Deployed WITH gateway JWT verification (the cron sweep sends the anon key plus
  // x-cron-secret), so a credential-free POST is refused by the gateway before the handler runs.
  'chat-voice': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1813: photos in chat. Deployed WITH gateway JWT verification (the cron sweep sends the anon key plus
  // x-cron-secret), so a credential-free POST is refused by the gateway before the handler runs.
  'chat-media': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1850: mail counts for the daily check. Deployed WITH gateway JWT verification, no OPTIONS branch: the
  // handler's method guard answers 405. Recorded from the handler code: confirm on the first post-deploy smoke.
  'mail-counts': {
    options: { status: 405, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1688: call passes. Deployed WITH gateway JWT verification; OPTIONS answers before any env check.
  'call-pass': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1738 Part B: called only by the database trigger (anon key plus x-push-secret). Deployed WITH gateway JWT
  // verification, so a credential-free POST is refused by the gateway; it has no OPTIONS branch (405, no CORS).
  'call-push': {
    options: { status: 405, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1799: the recording signer, finish report and tick. JWT-verified at the gateway like call-pass (the tick sends the
  // anon key and its own x-cron-secret).
  'call-recording': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'check-login-email': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1815: the unsubscribe page's function. Anonymous (no-verify-jwt list): a body with no action is refused
  // before any ticket is read. From the code, not yet measured on TEST.
  'email-stop': {
    options: { status: 200, expectCors: true },
    deny: { status: 400, bodyIncludes: 'invalid action' },
  },
  // P1815: the Settings switches. Gateway JWT verification, so a credential-free POST is the gateway's 401.
  'email-preferences': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1815: the signed-in person's own newsletter switch. JWT-gated like email-preferences.
  'newsletter-subscription': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1762: the reviewer demo login. Measured on TEST: OPTIONS 200 from claritypledge.com, no-key POST 401.
  'demo-login': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1453: operator-only (scripts/agent-banner.mjs), never called by a browser — no OPTIONS
  // branch, so the method guard answers 405 with no CORS. Measured on TEST.
  'generate-agent-banner': {
    options: { status: 405, expectCors: false },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'generate-banner': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'generate-story-image-url': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1520. OPTIONS answers before the MIRROR_AI_ENABLED gate, so it is a boot proof on a project where
  // the mirror is off (prod) as well; the POST is refused by the gateway before any handler code.
  // P1536. Same shape as mirror-reply: OPTIONS answers before the CANVAS_DRAFT_AI_ENABLED gate.
  'canvas-draft': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1631. Same shape as canvas-draft: OPTIONS answers before the enabled gate, the gateway refuses an unauthenticated POST.
  'clarify-draft': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1946: deployed --no-verify-jwt, as event-email-link: the ticket is the credential. The deny reply is the handler's input
  // check. Recorded from the handler code: confirm on the first post-deploy smoke.
  'call-request-link': {
    options: { status: 200, expectCors: true },
    deny: { status: 400, bodyIncludes: 'invalid ticket' },
  },
  // P1748: deployed --no-verify-jwt (the invite page calls peek/redeem before sign-in; the hashed,
  // single-use ticket is the credential, and `send` checks the caller's JWT itself). A POST {} has
  // no action and no ticket, so the deny reply is the handler's input check — a boot proof, like
  // event-email-link. Recorded from the handler code: confirm on the first post-deploy smoke.
  'meeting-invite': {
    options: { status: 200, expectCors: true },
    deny: { status: 400, bodyIncludes: 'invalid_ticket' },
  },
  'mirror-portrait': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1555. OPTIONS answers before any switch; the gateway refuses an unauthenticated POST.
  'support-agent': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'mirror-reply': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'request-letter-response-signin': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'send-agreement-emails': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'send-event-emails': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'send-letter-emails': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1236. Deployed WITHOUT --no-verify-jwt (deploy-functions.sh gives that flag to
  // create-and-sign alone), so an unauthenticated request never reaches the handler —
  // the gateway refuses it, and the deny row below is the gateway's reply, not ours.
  // The handler carries its own 401 'Unauthorized' behind that, which is belt-and-braces
  // and is exercised by handler.test.ts rather than here.
  // P1576. Dictation: the user's JWT is required, and the gateway enforces it (deploy-functions.sh
  // gives --no-verify-jwt to create-and-sign alone), so the deny row is the gateway's reply. The
  // handler's own 401 behind it is exercised by handler.test.ts.
  'transcribe-clip': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  // P1822: expected, not yet recorded from prod (the functions ship with P1822). Checkout keeps JWT verification;
  // the webhook is no-verify-jwt and refuses an unsigned request before anything else.
  'stripe-checkout': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'stripe-webhook': {
    options: { status: 405, expectCors: false },
    deny: { status: 400, bodyIncludes: 'bad signature' },
  },
  // P1945: expected, not yet recorded from prod. Keeps JWT verification: signed-out readers send the anon key.
  'translate-content': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
  'transcribe-slice': {
    options: { status: 200, expectCors: true },
    deny: { status: 401, bodyIncludes: 'Missing authorization header' },
  },
};

/** Function directories on disk — the filesystem is the source of truth. */
export function discoverFunctionDirs(functionsDir) {
  return readdirSync(functionsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name)
    .sort();
}

/**
 * Fail loudly on drift in either direction. A new function with no row would
 * otherwise be silently unsmoked, and the run would still be green.
 */
export function assertTableCoversDisk(functionsDir) {
  const onDisk = discoverFunctionDirs(functionsDir);
  const inTable = Object.keys(EDGE_FUNCTION_EXPECTATIONS).sort();
  const missing = onDisk.filter((n) => !inTable.includes(n));
  const extra = inTable.filter((n) => !onDisk.includes(n));
  if (missing.length || extra.length) {
    const parts = [];
    if (missing.length) parts.push(`no expectation row for: ${missing.join(', ')}`);
    if (extra.length) parts.push(`row with no function directory: ${extra.join(', ')}`);
    throw new Error(`edge-function-smoke table drift — ${parts.join('; ')}`);
  }
  return onDisk;
}

/** `--only` selection, preserving the caller's order; unknown names are fatal. */
export function selectFunctions(allNames, only) {
  if (!only) return allNames;
  const unknown = only.filter((n) => !allNames.includes(n));
  if (unknown.length) {
    throw new Error(`unknown edge function(s): ${unknown.join(', ')}`);
  }
  return only;
}

async function request(fetchImpl, url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Run both probes for one function. Never throws on a network error — collects it. */
export async function smokeFunction(name, { baseUrl, fetchImpl }) {
  const exp = EDGE_FUNCTION_EXPECTATIONS[name];
  if (!exp) return { name, ok: false, failures: [`no expectation row for ${name}`] };
  const url = `${baseUrl}/${name}`;
  const failures = [];

  // ── boot proof ──
  try {
    const res = await request(fetchImpl, url, {
      method: 'OPTIONS',
      headers: { Origin: SMOKE_ORIGIN },
    });
    if (res.status !== exp.options.status) {
      const body = (await res.text()).slice(0, 200);
      failures.push(
        `boot probe: OPTIONS returned ${res.status}, expected ${exp.options.status} — ${body}`,
      );
    } else if (exp.options.expectCors) {
      const origin = res.headers.get('access-control-allow-origin');
      if (origin !== SMOKE_ORIGIN) {
        failures.push(
          `cors: OPTIONS Access-Control-Allow-Origin was ${origin ?? '(absent)'}, expected ${SMOKE_ORIGIN}`,
        );
      }
    }
  } catch (err) {
    failures.push(`boot probe: request failed — ${err?.message ?? err}`);
  }

  // ── caller-gate proof (P1207) ──
  try {
    const res = await request(fetchImpl, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: SMOKE_ORIGIN },
      body: '{}',
    });
    const body = await res.text();
    if (res.status !== exp.deny.status) {
      failures.push(
        `deny path: credential-free POST returned ${res.status}, expected ${exp.deny.status} — ${body.slice(0, 200)}`,
      );
    } else if (exp.deny.bodyIncludes && !body.includes(exp.deny.bodyIncludes)) {
      failures.push(
        `deny path: refusal body did not contain ${JSON.stringify(exp.deny.bodyIncludes)} — ${body.slice(0, 200)}`,
      );
    }
  } catch (err) {
    failures.push(`deny path: request failed — ${err?.message ?? err}`);
  }

  return { name, ok: failures.length === 0, failures };
}

export async function runEdgeSmoke({ names, baseUrl, fetchImpl, log = console.log }) {
  log(`\n=== Edge function smoke ===`);
  log(`Target: ${baseUrl}`);
  log(`Functions: ${names.length}\n`);

  const results = [];
  for (const name of names) {
    const res = await smokeFunction(name, { baseUrl, fetchImpl });
    results.push(res);
    if (res.ok) {
      log(`  ✓ ${name}`);
    } else {
      log(`  ✗ ${name}`);
      for (const f of res.failures) log(`      ${f}`);
    }
  }

  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  log('');
  if (failed.length) {
    log(`FAIL — ${failed.length}/${names.length} function(s) unhealthy: ${failed.join(', ')}`);
  } else {
    log(`PASS — ${names.length}/${names.length} function(s) healthy`);
  }
  return { exitCode: failed.length ? 1 : 0, failed, results };
}

function parseArgs(argv) {
  const out = { only: null, baseUrl: process.env.EDGE_SMOKE_BASE_URL || PROD_FUNCTIONS_URL };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') out.only = splitList(argv[++i]);
    else if (a.startsWith('--only=')) out.only = splitList(a.slice('--only='.length));
    else if (a === '--base-url') out.baseUrl = argv[++i];
    else if (a.startsWith('--base-url=')) out.baseUrl = a.slice('--base-url='.length);
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!out.baseUrl) throw new Error('--base-url is empty');
  out.baseUrl = out.baseUrl.replace(/\/+$/, '');
  return out;
}

function splitList(v) {
  if (!v) throw new Error('--only needs a comma- or space-separated list of function names');
  const names = v.split(/[,\s]+/).filter(Boolean);
  if (!names.length) throw new Error('--only was empty');
  return names;
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const functionsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../supabase/functions');
  let names;
  let baseUrl;
  try {
    const args = parseArgs(process.argv.slice(2));
    baseUrl = args.baseUrl;
    names = selectFunctions(assertTableCoversDisk(functionsDir), args.only);
  } catch (err) {
    console.error(`edge-function-smoke: ${err.message}`);
    process.exit(2);
  }
  const { exitCode } = await runEdgeSmoke({ names, baseUrl, fetchImpl: fetch });
  process.exit(exitCode);
}
