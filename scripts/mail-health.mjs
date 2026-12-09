#!/usr/bin/env node
// P1815 daily mail-health check. One `MAIL ...` line per sending domain on stdout.
//
// OUTPUT CONTRACT (shell-safety rule): stdout never contains `<`, `>` or `|`; the separator is the
// middle dot. Diagnostics go to stderr. Never prints the key.
//
// Exit: 0 all ok/n/a · 1 any warn or fail · 2 the check could not run.
//
// Env: MAILGUN_STATS_KEY (read-only key; MAILGUN_API_KEY is deliberately never read),
//      MAILGUN_REGION (`eu` selects the EU API host, same rule as supabase/functions/_shared/email-helpers.ts),
//      MAIL_HEALTH_DOMAINS (comma list, default mg.claritypledge.com).
// Flag: --fixture <file.json>  every API answer comes from the file, keyed by request:
//   "POST /v1/analytics/metrics#24h" / "#7d"   -> metrics response
//   "GET /v3/domains/<domain>"                 -> domain response (sending_dns_records)
//   "GET /v3/<domain>/bounces|unsubscribes|complaints" -> {items:[{address,created_at}]}
//   "TXT _dmarc.<org domain>"                  -> array of TXT strings (missing key = no record)
// A fixture value of {"__status": 500} simulates an HTTP error for that key.
//
// Endpoints: the analytics Metrics API (POST /v1/analytics/metrics) is the current statistics API; the
// older GET /v3/<domain>/stats/total is the legacy one and is not used.
import { readFileSync } from 'node:fs';
import { resolveTxt } from 'node:dns/promises';

const args = process.argv.slice(2);
const fi = args.indexOf('--fixture');
const fixture = fi >= 0 ? JSON.parse(readFileSync(args[fi + 1], 'utf8')) : null;
const key = process.env.MAILGUN_STATS_KEY || '';
const host = process.env.MAILGUN_REGION === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net';
const domains = (process.env.MAIL_HEALTH_DOMAINS || 'mg.claritypledge.com')
  .split(',').map((d) => d.trim()).filter(Boolean);

const out = [];
const safe = (s) => s.replace(/[<>|]/g, '?');
const emit = (s) => out.push(safe(s));
const flush = (code) => { for (const l of out) console.log(l); process.exit(code); };

if (!fixture && !key) {
  emit('MAIL - warn no read-only statistics key');
  flush(2);
}

class ApiError extends Error { constructor(status) { super(`http ${status}`); this.status = status; } }

async function api(method, path, body, fixtureKey) {
  if (fixture) {
    const v = fixture[fixtureKey];
    if (v === undefined) throw new ApiError(404);
    if (v && v.__status) throw new ApiError(v.__status);
    return v;
  }
  let res;
  try {
    res = await fetch(host + path, {
      method,
      headers: {
        Authorization: 'Basic ' + Buffer.from('api:' + key).toString('base64'),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    console.error('network error:', e.message);
    throw new ApiError(0);
  }
  if (!res.ok) throw new ApiError(res.status);
  return res.json();
}

const METRICS = ['accepted_count', 'delivered_count', 'permanent_failed_count', 'temporary_failed_count', 'complained_count'];

async function stats(domain, win) {
  const body = {
    end: new Date().toUTCString(),
    duration: win === '24h' ? '24h' : '7d',
    resolution: win === '24h' ? 'hour' : 'day',
    metrics: METRICS,
    filter: { AND: [{ attribute: 'domain', comparator: '=', values: [{ label: domain, value: domain }] }] },
    include_aggregates: true,
  };
  const r = await api('POST', '/v1/analytics/metrics', body, `POST /v1/analytics/metrics#${win}`);
  // Totals live in aggregates; fall back to summing items if the provider omits them.
  let m = r.aggregates && (r.aggregates.metrics || r.aggregates);
  if (!m || METRICS.every((k) => m[k] === undefined)) {
    m = {};
    for (const it of r.items || []) for (const k of METRICS) m[k] = (m[k] || 0) + (Number(it.metrics?.[k]) || 0);
  }
  const n = (k) => Number(m[k]) || 0;
  return { sent: n('accepted_count'), delivered: n('delivered_count'), permFail: n('permanent_failed_count'),
    tempFail: n('temporary_failed_count'), complaints: n('complained_count') };
}

async function newSuppressions(domain, kind, sinceMs) {
  let count = 0;
  let path = `/v3/${domain}/${kind}?limit=1000`;
  for (let page = 0; page < 20 && path; page++) {
    const r = await api('GET', path, null, `GET /v3/${domain}/${kind}`);
    const items = r.items || [];
    for (const it of items) { const t = Date.parse(it.created_at); if (!Number.isNaN(t) && t >= sinceMs) count++; }
    const next = r.paging && r.paging.next;
    if (fixture || !items.length || !next) break;
    path = next.replace(/^https?:\/\/[^/]+/, '');
  }
  return count;
}

async function txt(name) {
  if (fixture) return fixture[`TXT ${name}`] || [];
  try { return (await resolveTxt(name)).map((c) => c.join('')); } catch { return []; }
}

const orgDomain = (d) => { const p = d.split('.'); return p.length > 2 ? p.slice(-2).join('.') : d; };
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) : '0.00');

let hadError = false;
let worst = 0;
for (const domain of domains) {
  try {
    const now = Date.now();
    const [h24, d7] = [await stats(domain, '24h'), await stats(domain, '7d')];
    const sup = {};
    for (const k of ['bounces', 'unsubscribes', 'complaints']) sup[k] = await newSuppressions(domain, k, now - 7 * 864e5);
    const dom = await api('GET', `/v3/domains/${domain}`, null, `GET /v3/domains/${domain}`);
    const badDns = (dom.sending_dns_records || []).filter((r) => r.valid !== 'valid').map((r) => r.record_type || 'record');
    const dmarc = (await txt(`_dmarc.${orgDomain(domain)}`)).some((t) => /^v=DMARC1/i.test(t.trim()));

    const fails = []; const warns = [];
    const rate = d7.delivered ? (100 * d7.complaints) / d7.delivered : 0;
    const rateTxt = `${pct(d7.complaints, d7.delivered)}%`;
    if (d7.delivered >= 100 && rate >= 0.3) fails.push(`complaint rate ${rateTxt} (${d7.complaints} of ${d7.delivered}) in 7 days`);
    if (badDns.length) fails.push(`sending DNS not valid (${badDns.join(' ')})`);
    if (!dmarc) fails.push('no DMARC record');
    if (d7.delivered >= 100 && rate >= 0.1 && rate < 0.3) warns.push(`complaint rate ${rateTxt} (${d7.complaints} of ${d7.delivered}) in 7 days`);
    if (d7.delivered < 100 && (d7.complaints > 0 || h24.complaints > 0)) warns.push(`${Math.max(d7.complaints, h24.complaints)} complaint with only ${d7.delivered} delivered in 7 days`);
    if (sup.unsubscribes > 0) warns.push(`${sup.unsubscribes} new unsubscribe suppression in 7 days, blocks service mail`);
    if (sup.complaints > 0) warns.push(`${sup.complaints} new complaint suppression in 7 days, blocks service mail`);
    if (d7.sent >= 20 && d7.permFail * 20 > d7.sent) warns.push(`permanent failures ${pct(d7.permFail, d7.sent)}% of sent in 7 days`);

    const status = fails.length ? 'fail' : warns.length ? 'warn' : 'ok';
    worst = Math.max(worst, status === 'fail' ? 2 : status === 'warn' ? 1 : 0);
    const reason = [...fails, ...warns].join('; ');
    const f = (w) => `sent ${w.sent} delivered ${w.delivered} failed ${w.permFail}/${w.tempFail} complaints ${w.complaints}`;
    emit(`MAIL ${domain} ${status}${reason ? ' ' + reason : ''} · 24h ${f(h24)} · 7d ${f(d7)} (${rateTxt}) · new suppressions 7d bounces ${sup.bounces} unsubscribes ${sup.unsubscribes} complaints ${sup.complaints} · dns ${badDns.length || !dmarc ? 'bad' : 'ok'}`);
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(e);
    hadError = true;
    emit(`MAIL ${domain} warn could not read statistics (${e instanceof ApiError ? e.status : 'error'})`);
  }
}
emit('MAIL message-alerts n/a until P1810');
emit('MAIL signup-provider n/a (the second sign-in provider\'s statistics are not wired)');
// A real warn or fail wins over a domain that could not be read: exit 1 opens the issue that names the
// problem, and the unread domain's own line is in that issue too. Exit 2 is kept for runs with no verdict.
flush(worst ? 1 : hadError ? 2 : 0);
