/**
 * P1990: applies vercel.json on Cloudflare, so the site has one set of host rules and no second copy.
 *
 * Semantics kept from Vercel (`vercel inspect` lists the redirects first):
 *  - order: redirects, then headers by REQUEST path, then files, then rewrites; the first match wins;
 *  - a later matching header rule REPLACES the same header of an earlier one (/story and /point rely on it);
 *  - redirects answer 307 or 308 and keep the visitor's query string (utm_* on the short links);
 *  - a rewrite's own query value wins over one the visitor typed;
 *  - patterns are path-to-regexp, strict and case-sensitive; a `has` value must match in full.
 */
import { pathToRegexp, type Key } from 'path-to-regexp';

interface Condition { type: string; key?: string; value?: string }
interface Redirect { source: string; destination: string; permanent?: boolean; has?: Condition[] }
interface Rewrite { source: string; destination: string; has?: Condition[] }
interface HeaderRule { source: string; headers: { key: string; value: string }[]; has?: Condition[] }
export interface HostConfig { redirects?: Redirect[]; rewrites?: Rewrite[]; headers?: HeaderRule[] }

export interface RequestFacts { host: string; path: string; search: URLSearchParams; header: (name: string) => string | null }

interface Compiled<T> { rule: T; re: RegExp; names: string[]; conditions: ((f: RequestFacts) => boolean)[] }

function compileCondition(c: Condition): (f: RequestFacts) => boolean {
  const value = c.value === undefined ? null : new RegExp(`^(?:${c.value})$`);
  const check = (actual: string | null) => actual !== null && (value === null || value.test(actual));
  if (c.type === 'host') return (f) => check(f.host);
  if (c.type === 'header' && c.key) {
    const key = c.key;
    return (f) => check(f.header(key));
  }
  // Ignoring a condition would apply the rule to everyone, so an unknown one stops the build and the tests.
  throw new Error(`vercel.json: condition type "${c.type}" is not supported by scripts/cloudflare/worker/host-rules.ts`);
}

function compileRule<T extends { source: string; has?: Condition[] }>(rule: T): Compiled<T> {
  if ('missing' in rule) throw new Error(`vercel.json: "missing" on ${rule.source} is not supported by scripts/cloudflare/worker/host-rules.ts`);
  const keys: Key[] = [];
  const re = pathToRegexp(rule.source, keys, { strict: true, sensitive: true });
  return { rule, re, names: keys.map((k) => String(k.name)), conditions: (rule.has ?? []).map(compileCondition) };
}

function match<T>(c: Compiled<T>, f: RequestFacts): Record<string, string> | null {
  const m = c.re.exec(f.path);
  if (!m || !c.conditions.every((ok) => ok(f))) return null;
  return Object.fromEntries(c.names.map((n, i) => [n, m[i + 1] ?? '']));
}

/** `:name` → the captured value. Skips `https://`, whose colon is not followed by a letter. */
const fill = (text: string, params: Record<string, string>) =>
  text.replace(/:([A-Za-z_]\w*)/g, (whole, name: string) => params[name] ?? whole);

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function splitDestination(destination: string) {
  const [beforeHash = '', hash] = destination.split('#');
  const [path = '', query] = beforeHash.split('?');
  return { path, query: query ?? '', hash: hash === undefined ? '' : `#${hash}` };
}

/** The destination's own query first and winning, then whatever else the visitor sent. */
function mergeQuery(own: string, params: Record<string, string>, visitor: URLSearchParams): URLSearchParams {
  const merged = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(own)) {
    merged.append(k, fill(v, Object.fromEntries(Object.entries(params).map(([n, x]) => [n, decode(x)]))));
  }
  const ownKeys = new Set(merged.keys());
  for (const [k, v] of visitor) if (!ownKeys.has(k)) merged.append(k, v);
  return merged;
}

export function createHostRules(config: HostConfig) {
  const redirects = (config.redirects ?? []).map(compileRule);
  const rewrites = (config.rewrites ?? []).map(compileRule);
  const headers = (config.headers ?? []).map(compileRule);

  return {
    redirect(f: RequestFacts): { status: 307 | 308; location: string } | null {
      for (const c of redirects) {
        const params = match(c, f);
        if (!params) continue;
        const { path, query, hash } = splitDestination(c.rule.destination);
        const merged = mergeQuery(query, params, f.search).toString();
        return { status: c.rule.permanent ? 308 : 307, location: `${fill(path, params)}${merged ? `?${merged}` : ''}${hash}` };
      }
      return null;
    },
    rewrite(f: RequestFacts): { path: string; search: URLSearchParams } | null {
      for (const c of rewrites) {
        const params = match(c, f);
        if (!params) continue;
        const { path, query } = splitDestination(c.rule.destination);
        return { path: fill(path, params), search: mergeQuery(query, params, f.search) };
      }
      return null;
    },
    /** Lower-cased name → value, the last matching rule winning. */
    headers(f: RequestFacts): Map<string, string> {
      const out = new Map<string, string>();
      for (const c of headers) {
        if (match(c, f)) for (const h of c.rule.headers) out.set(h.key.toLowerCase(), h.value);
      }
      return out;
    },
  };
}
