#!/usr/bin/env node
// P1815 daily mail-health check. One `MAIL ...` line per sending domain on stdout.
// P1850: the numbers come from our own edge function `mail-counts`, not from the mail provider.
//
// OUTPUT CONTRACT (shell-safety rule): stdout never contains `<`, `>` or `|`; the separator is the
// middle dot. Diagnostics go to stderr. Never prints the secret.
//
// Exit: 0 all ok/n/a · 1 any warn or fail · 2 the check could not run.
//
// Env: MAIL_COUNTS_URL       the function's address (https://.../functions/v1/mail-counts)
//      MAIL_COUNTS_ANON_KEY  the public anon key, for the gateway
//      MAIL_COUNTS_SECRET    the function's own caller secret
// Flag: --fixture <file.json>  the function's answer and the DNS lookups come from the file:
//   "reply"                    the function's JSON reply; {"__status": 401} simulates an HTTP error
//   "TXT _dmarc.<org domain>"  array of TXT strings (missing key = no record), or "SERVFAIL"
import { readFileSync } from 'node:fs';
import { resolveTxt } from 'node:dns/promises';

const args = process.argv.slice(2);
const fi = args.indexOf('--fixture');
const fixture = fi >= 0 ? JSON.parse(readFileSync(args[fi + 1], 'utf8')) : null;
const { MAIL_COUNTS_URL: url, MAIL_COUNTS_ANON_KEY: anonKey, MAIL_COUNTS_SECRET: secret } = process.env;

const out = [];
const emit = (s) => out.push(s.replace(/[<>|]/g, '?'));
const flush = (code) => { for (const l of out) console.log(l); process.exit(code); };

class ReadError extends Error {}

async function readCounts() {
  if (fixture) {
    if (fixture.reply?.__status) throw new ReadError(`http ${fixture.reply.__status}`);
    return fixture.reply;
  }
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${anonKey}`, apikey: anonKey, 'x-mail-counts-secret': secret },
      signal: AbortSignal.timeout(140_000),
    });
  } catch (e) {
    throw new ReadError(e.name === 'TimeoutError' ? 'timeout' : 'network');
  }
  if (!res.ok) throw new ReadError(`http ${res.status}`);
  try { return await res.json(); } catch { throw new ReadError('bad_reply'); }
}

/** The named counts of one group. A missing number is an error, never zero. */
function counts(group, names) {
  for (const n of names) if (!Number.isInteger(group?.[n]) || group[n] < 0) throw new ReadError('missing_number');
  return group;
}

async function txt(name) {
  if (fixture) {
    if (fixture[`TXT ${name}`] === 'SERVFAIL') throw new ReadError('dns_lookup');
    return fixture[`TXT ${name}`] || [];
  }
  try {
    return (await resolveTxt(name)).map((c) => c.join(''));
  } catch (e) {
    if (e.code === 'ENOTFOUND' || e.code === 'ENODATA') return [];
    throw new ReadError('dns_lookup');
  }
}

const MESSAGES = ['accepted', 'delivered', 'permanent_failed', 'temporary_failed', 'complained'];
const orgDomain = (d) => { const p = d.split('.'); return p.length > 2 ? p.slice(-2).join('.') : d; };
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) : '0.00');

if (!fixture && !(url && anonKey && secret)) {
  emit('MAIL - warn the mail-counts address, anon key or secret is not set');
  flush(2);
}

let domains;
try {
  domains = (await readCounts())?.domains;
  if (!Array.isArray(domains) || !domains.length) throw new ReadError('bad_reply');
  if (domains.some((d) => !/^[a-z0-9.-]+$/i.test(d?.domain ?? ''))) throw new ReadError('bad_reply');
} catch (e) {
  if (!(e instanceof ReadError)) console.error(e);
  emit(`MAIL - warn could not read statistics (${e instanceof ReadError ? e.message : 'error'})`);
  flush(2);
}

let hadError = false;
let worst = 0;
for (const row of domains) {
  const { domain } = row;
  try {
    if (row.error) throw new ReadError(String(row.error));
    const h24 = counts(row.last_24h, [...MESSAGES, 'not_reached', 'waiting']);
    const d7 = counts(row.last_7d, MESSAGES);
    const sup = counts(row.new_suppressions_7d, ['bounces', 'unsubscribes', 'complaints']);
    const dns = counts(row.invalid_dns, ['TXT', 'CNAME', 'MX', 'other']);
    const badDns = ['TXT', 'CNAME', 'MX', 'other'].flatMap((t) => Array(dns[t]).fill(t));
    // null = the lookup failed. It must not hide an alarm the counts already prove.
    const dmarc = await txt(`_dmarc.${orgDomain(domain)}`).then((r) => r.some((t) => /^v=DMARC1/i.test(t.trim())), () => null);

    const fails = []; const warns = [];
    const rate = d7.delivered ? (100 * d7.complained) / d7.delivered : 0;
    const rateTxt = `${pct(d7.complained, d7.delivered)}%`;
    if (d7.delivered >= 100 && rate >= 0.3) fails.push(`complaint rate ${rateTxt} (${d7.complained} of ${d7.delivered}) in 7 days`);
    if (badDns.length) fails.push(`sending DNS not valid (${badDns.join(' ')})`);
    if (dmarc === false) fails.push('no DMARC record');
    if (d7.delivered >= 100 && rate >= 0.1 && rate < 0.3) warns.push(`complaint rate ${rateTxt} (${d7.complained} of ${d7.delivered}) in 7 days`);
    if (d7.delivered < 100 && (d7.complained > 0 || h24.complained > 0)) warns.push(`${Math.max(d7.complained, h24.complained)} complaint with only ${d7.delivered} delivered in 7 days`);
    if (sup.unsubscribes > 0) warns.push(`${sup.unsubscribes} new unsubscribe suppression in 7 days, blocks service mail`);
    if (sup.complaints > 0) warns.push(`${sup.complaints} new complaint suppression in 7 days, blocks service mail`);
    if (d7.accepted >= 20 && d7.permanent_failed * 20 > d7.accepted) warns.push(`permanent failures ${pct(d7.permanent_failed, d7.accepted)}% of sent in 7 days`);

    if (dmarc === null && !fails.length && !warns.length) throw new ReadError('dns_lookup');
    const status = fails.length ? 'fail' : warns.length ? 'warn' : 'ok';
    worst = Math.max(worst, status === 'fail' ? 2 : status === 'warn' ? 1 : 0);
    const reason = [...fails, ...warns].join('; ');
    const f = (w) => `sent ${w.accepted} delivered ${w.delivered} failed ${w.permanent_failed}/${w.temporary_failed} complaints ${w.complained}`;
    emit(`MAIL ${domain} ${status}${reason ? ' ' + reason : ''} · 24h ${f(h24)} · 7d ${f(d7)} (${rateTxt}) · people 24h not reached ${h24.not_reached} waiting ${h24.waiting} · new suppressions 7d bounces ${sup.bounces} unsubscribes ${sup.unsubscribes} complaints ${sup.complaints} · dns ${badDns.length || dmarc === false ? 'bad' : dmarc ? 'ok' : 'unread'}`);
  } catch (e) {
    if (!(e instanceof ReadError)) console.error(e);
    hadError = true;
    emit(`MAIL ${domain} warn could not read statistics (${e instanceof ReadError ? e.message : 'error'})`);
  }
}
emit('MAIL message-alerts n/a until P1810');
emit('MAIL signup-provider n/a (the second sign-in provider\'s statistics are not wired)');
// A real warn or fail wins over a domain that could not be read: exit 1 opens the issue that names the
// problem, and the unread domain's own line is in that issue too. Exit 2 is kept for runs with no verdict.
flush(worst ? 1 : hadError ? 2 : 0);
