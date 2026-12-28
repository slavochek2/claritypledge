import { EMAIL_KINDS, type EmailKindSpec } from '../_shared/email-kinds.ts';
import { secretMatches } from '../_shared/secret-matches.ts';

// P1850: mail numbers for the daily check, read with the provider key the site already holds.
// The reply is counts and domain names only: never an address, a subject, a message id, a provider
// error text or the key. A number that could not be read is an error code, never zero.

export const REQUEST_TIMEOUT_MS = 10_000;
/** For the whole reply. The check waits 140 seconds, so it always hears which domain could not be read. */
export const TOTAL_TIMEOUT_MS = 100_000;
export const MAX_PAGES = 20;
const EVENTS_PER_PAGE = 300;
const SUPPRESSIONS_PER_PAGE = 1000;
const DAY_MS = 86_400_000;
/** 32 random bytes are 64 hex or 43 base64url characters. */
const MIN_SECRET_LENGTH = 43;

export type ReadErrorCode =
  | 'provider_http' | 'provider_network' | 'provider_timeout' | 'provider_page_cap' | 'provider_missing_number';

class ReadError extends Error {
  constructor(readonly code: ReadErrorCode) { super(code); }
}

export interface MailCountsDeps {
  secret: string;
  apiKey: string;
  apiHost: string;
  domains: string[];
  fetch: typeof fetch;
  now: () => number;
  timeoutMs?: number;
  totalTimeoutMs?: number;
}

const METRICS = {
  accepted: 'accepted_count',
  delivered: 'delivered_count',
  permanent_failed: 'permanent_failed_count',
  temporary_failed: 'temporary_failed_count',
  complained: 'complained_count',
} as const;
type MessageCounts = Record<keyof typeof METRICS, number>;

const DNS_TYPES = ['TXT', 'CNAME', 'MX'] as const;

function reader(deps: MailCountsDeps, overall: AbortSignal, failed: AbortSignal) {
  return async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> => {
    const signal = AbortSignal.any([overall, failed, AbortSignal.timeout(deps.timeoutMs ?? REQUEST_TIMEOUT_MS)]);
    try {
      const res = await deps.fetch(deps.apiHost + path, {
        method,
        signal,
        headers: {
          Authorization: `Basic ${btoa(`api:${deps.apiKey}`)}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new ReadError('provider_http');
      }
      const json = await res.json();
      if (!json || typeof json !== 'object') throw new ReadError('provider_missing_number');
      return json as Record<string, unknown>;
    } catch (err) {
      if (err instanceof ReadError) throw err;
      throw new ReadError(signal.aborted ? 'provider_timeout' : 'provider_network');
    }
  };
}
type Read = ReturnType<typeof reader>;

async function messageCounts(read: Read, domain: string, window: '24h' | '7d', now: number): Promise<MessageCounts> {
  const reply = await read('POST', '/v1/analytics/metrics', {
    end: new Date(now).toUTCString(),
    duration: window,
    resolution: window === '24h' ? 'hour' : 'day',
    metrics: Object.values(METRICS),
    filter: { AND: [{ attribute: 'domain', comparator: '=', values: [{ label: domain, value: domain }] }] },
    include_aggregates: true,
  });
  const metrics = (reply.aggregates as { metrics?: Record<string, unknown> } | undefined)?.metrics;
  const out = {} as MessageCounts;
  for (const [name, field] of Object.entries(METRICS) as [keyof MessageCounts, string][]) {
    const value = metrics?.[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new ReadError('provider_missing_number');
    out[name] = value;
  }
  return out;
}

/**
 * Every item of a paged list. Only an empty page ends it, as the provider documents: a short page with a
 * next link is not the last one. More than MAX_PAGES with items is an error, never a partial count.
 */
async function pagedItems(read: Read, first: string): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  let path = first;
  for (let page = 0; page <= MAX_PAGES; page++) {
    const reply = await read('GET', path);
    if (!Array.isArray(reply.items)) throw new ReadError('provider_missing_number');
    if (!reply.items.length) return all;
    all.push(...reply.items);
    const next = (reply.paging as { next?: unknown } | undefined)?.next;
    if (typeof next !== 'string' || !next) throw new ReadError('provider_missing_number');
    // Only the path: the key goes to our configured host and nowhere else.
    const url = new URL(next, 'https://provider.invalid');
    path = url.pathname + url.search;
  }
  throw new ReadError('provider_page_cap');
}

/** True for a kind people may opt out of without losing service mail: newsletters and event invitations. */
const isCampaign = (tag: unknown) =>
  Object.entries(EMAIL_KINDS as Record<string, EmailKindSpec>).some(([kind, spec]) => kind === tag && spec.tier === 'product');

/**
 * Entries added since `since`. An unsubscribe can be for one kind of mail only (its `tags`). An opt-out from campaigns
 * alone still leaves all service mail, so it is not counted (2026-12-28: one was reported as a block). Everything else
 * is: '*', no tags, a service kind, or a kind we do not know.
 */
async function newSuppressions(read: Read, domain: string, kind: string, since: number): Promise<number> {
  const items = await pagedItems(read, `/v3/${domain}/${kind}?limit=${SUPPRESSIONS_PER_PAGE}`);
  let count = 0;
  for (const item of items) {
    const at = Date.parse(String(item.created_at));
    if (Number.isNaN(at)) throw new ReadError('provider_missing_number');
    const tags = kind === 'unsubscribes' && Array.isArray(item.tags) ? item.tags : [];
    if (tags.length > 0 && tags.every(isCampaign)) continue;
    if (at >= since) count++;
  }
  return count;
}

/**
 * People, not events: a message deferred five times and then delivered is nobody. Someone who got one
 * email and permanently missed another counts as reached (a stated limit of P1850).
 */
async function peopleCounts(read: Read, domain: string, now: number) {
  const query = new URLSearchParams({
    begin: String((now - DAY_MS) / 1000),
    end: String(now / 1000),
    event: 'delivered OR failed',
    limit: String(EVENTS_PER_PAGE),
  });
  const delivered = new Set<string>();
  const permanent = new Set<string>();
  const temporary = new Set<string>();
  for (const item of await pagedItems(read, `/v3/${domain}/events?${query}`)) {
    if (typeof item.recipient !== 'string') throw new ReadError('provider_missing_number');
    const who = item.recipient.trim().toLowerCase();
    if (item.event === 'delivered') delivered.add(who);
    else if (item.event === 'failed' && item.severity === 'permanent') permanent.add(who);
    else if (item.event === 'failed' && item.severity === 'temporary') temporary.add(who);
    else throw new ReadError('provider_missing_number');
  }
  return {
    not_reached: [...permanent].filter((who) => !delivered.has(who)).length,
    waiting: [...temporary].filter((who) => !delivered.has(who) && !permanent.has(who)).length,
  };
}

async function invalidDns(read: Read, domain: string) {
  const { sending_dns_records: records } = await read('GET', `/v3/domains/${domain}`);
  if (!Array.isArray(records) || !records.length) throw new ReadError('provider_missing_number');
  const out = { TXT: 0, CNAME: 0, MX: 0, other: 0 };
  for (const record of records) {
    if (record?.valid === 'valid') continue;
    out[DNS_TYPES.find((type) => type === record?.record_type) ?? 'other']++;
  }
  return out;
}

async function readDomain(deps: MailCountsDeps, overall: AbortSignal, domain: string, now: number) {
  const failed = new AbortController();
  const read = reader(deps, overall, failed.signal);
  try {
    const [day, people, last7d, bounces, unsubscribes, complaints, dns] = await Promise.all([
      messageCounts(read, domain, '24h', now),
      peopleCounts(read, domain, now),
      messageCounts(read, domain, '7d', now),
      newSuppressions(read, domain, 'bounces', now - 7 * DAY_MS),
      newSuppressions(read, domain, 'unsubscribes', now - 7 * DAY_MS),
      newSuppressions(read, domain, 'complaints', now - 7 * DAY_MS),
      invalidDns(read, domain),
    ]);
    return {
      domain, last_24h: { ...day, ...people }, last_7d: last7d,
      new_suppressions_7d: { bounces, unsubscribes, complaints }, invalid_dns: dns,
    };
  } catch (err) {
    failed.abort(); // the domain already has its error: stop its other reads
    const error: ReadErrorCode = err instanceof ReadError ? err.code : 'provider_missing_number';
    console.error('mail-counts: could not read a domain:', error);
    return { domain, error };
  }
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function handleMailCounts(req: Request, deps: MailCountsDeps): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  // An unset or short configured secret refuses everyone, exactly like a wrong one.
  if (deps.secret.length < MIN_SECRET_LENGTH || !secretMatches(req.headers.get('x-mail-counts-secret'), deps.secret)) {
    return reply(401, { error: 'unauthorized' });
  }
  if (!deps.apiKey || !deps.domains.length) return reply(500, { error: 'not_configured' });
  const overall = AbortSignal.timeout(deps.totalTimeoutMs ?? TOTAL_TIMEOUT_MS);
  const now = deps.now();
  return reply(200, { domains: await Promise.all(deps.domains.map((domain) => readDomain(deps, overall, domain, now))) });
}
