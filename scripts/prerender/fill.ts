/**
 * P1765: turns the built index.html into one page's filled copy. Pure string work, no file or
 * network access, so every rule here is unit-tested (src/tests/p1765-fill.test.ts).
 *
 * Everything inserted goes in with string slicing, never String.replace with a replacement
 * string, so text containing `$&` or `$1` arrives unchanged. Every anchor must be found exactly
 * once; anything else throws and names the page.
 */
import type { SeoHeadValues } from '../../src/app/components/seo-values';

export const BASE_URL = 'https://claritypledge.com';
export const MIN_TEXT_CHARS = 300;

export interface FillInput {
  name: string;
  /** The page's own address, e.g. "/manifesto". */
  path: string;
  /** Null when the page handed over no SEO values. */
  seo: SeoHeadValues | null;
  /** HTML of the page, rendered without a browser. */
  bodyHtml: string;
  /** Visible-text floor; /cm is the one page that lowers it. */
  minChars?: number;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** JSON for a script tag: `<` is escaped so no value can close the tag or open a comment. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m: string, e: string) => {
    if (e.startsWith('#')) {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : m;
  });
}

/** What a reader sees: tags, style and script dropped, entities decoded, spaces collapsed. */
export function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Drops everything in rendered body HTML that could run or fetch code, leaves text and images. */
export function sanitizeBodyHtml(html: string): string {
  return html
    .replace(/<(script|iframe|video|audio|object|embed|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|video|audio|object|embed|title)\b[^>]*\/>/gi, '')
    .replace(/<(link|meta|source|track|base)\b[^>]*>/gi, '')
    // Only inside tags: the words of the page stay as written. React escapes ">" in attribute values.
    .replace(/<[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi, (tag) => tag.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''))
    .replace(/<img\b([^>]*)>/gi, (m, attrs: string) => (/\bloading\s*=/.test(attrs) ? m : `<img loading="lazy"${attrs}>`));
}

function occurrences(html: string, re: RegExp): { index: number; length: number }[] {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  return [...html.matchAll(g)].map((m) => ({ index: m.index as number, length: m[0].length }));
}

/** Replaces the one match of `re` with `make(matchedText)`. Throws unless there is exactly one. */
export function replaceOnce(html: string, re: RegExp, make: (matched: string) => string, label: string, page: string): string {
  const found = occurrences(html, re);
  if (found.length !== 1) throw new Error(`[prerender] ${page}: expected exactly one ${label} in index.html, found ${found.length}`);
  const { index, length } = found[0] as { index: number; length: number };
  return html.slice(0, index) + make(html.slice(index, index + length)) + html.slice(index + length);
}

// With JavaScript on, the filled text is never painted and never focusable: the browser may paint
// the page as soon as the style and the root have arrived, before the loader below the root has,
// and a link inside the text would take a Tab. The app removes the mark at its first commit.
const FILLED_STYLE =
  '#root[data-filled]{visibility:hidden;position:relative;z-index:0;height:100vh;overflow:hidden}';
// With JavaScript off nothing removes the mark, so the text is shown in full and the loader goes.
const NOSCRIPT_STYLE =
  '#app-shell-loader{display:none!important}' +
  '#root[data-filled]{visibility:visible!important;height:auto!important;overflow:visible!important}' +
  '#root[data-filled] *{opacity:1!important;transform:none!important;visibility:visible!important}' +
  // A formula is written twice, for the eye and as MathML. Its stylesheet is loaded by the app, so here only the MathML shows.
  '#root[data-filled] .katex-html{display:none!important}';

function headTags(seo: SeoHeadValues, path: string): string {
  const tags: string[] = [];
  tags.push(`<link rel="canonical" href="${escapeHtml(BASE_URL + (path === '/' ? '' : path))}" data-filled />`);
  for (const m of seo.metas) {
    if (m.attr === 'name' && (m.key === 'title' || m.key === 'description')) continue;
    tags.push(`<meta ${m.attr}="${escapeHtml(m.key)}" content="${escapeHtml(m.content)}" data-filled />`);
  }
  tags.push(`<script type="application/ld+json" data-filled>${jsonForScript(seo.jsonLd)}</script>`);
  tags.push(`<style data-filled>${FILLED_STYLE}</style>`);
  tags.push(`<noscript data-filled><style>${NOSCRIPT_STYLE}</style></noscript>`);
  return tags.join('\n    ');
}

function metaContent(seo: SeoHeadValues, key: string): string {
  const m = seo.metas.find((x) => x.attr === 'name' && x.key === key);
  if (!m) throw new Error(`missing meta ${key}`);
  return m.content;
}

function checkPage(input: FillInput): SeoHeadValues {
  const { name, path, seo, bodyHtml } = input;
  if (!seo) throw new Error(`[prerender] ${name}: the page handed over no SEO values`);
  const expected = BASE_URL + path;
  if (seo.canonical !== expected) throw new Error(`[prerender] ${name}: canonical is ${String(seo.canonical)}, expected ${expected}`);
  if (seo.robots !== 'index, follow') throw new Error(`[prerender] ${name}: robots is "${seo.robots}", expected "index, follow"`);
  if (/<!--\$[?!]-->/.test(bodyHtml)) throw new Error(`[prerender] ${name}: the page rendered a loading or failed section`);
  // Counted on what will be inserted, not on what was rendered: removed media and frames add nothing.
  const chars = visibleText(sanitizeBodyHtml(bodyHtml)).length;
  const floor = input.minChars ?? MIN_TEXT_CHARS;
  if (chars < floor) throw new Error(`[prerender] ${name}: only ${chars} characters of visible text, need ${floor}`);
  return seo;
}

/** The filled copy of `plainHtml` (the built index.html) for one page. */
export function fillIndexHtml(plainHtml: string, input: FillInput): string {
  const seo = checkPage(input);
  const { name, path } = input;
  let html = plainHtml;
  html = replaceOnce(html, /<title>[^<]*<\/title>/, () => `<title data-filled>${escapeHtml(seo.title)}</title>`, '<title>', name);
  html = replaceOnce(
    html,
    /<meta name="title" content="[^"]*"\s*\/?>/,
    () => `<meta name="title" content="${escapeHtml(metaContent(seo, 'title'))}" data-filled />`,
    'meta title',
    name,
  );
  html = replaceOnce(
    html,
    /<meta name="description" content="[^"]*"\s*\/?>/,
    () => `<meta name="description" content="${escapeHtml(metaContent(seo, 'description'))}" data-filled />`,
    'meta description',
    name,
  );
  html = replaceOnce(html, /<\/head>/, (m) => `    ${headTags(seo, path)}\n  ${m}`, '</head>', name);
  html = replaceOnce(
    html,
    /<div id="root"><\/div>/,
    () => `<div id="root" data-filled>${sanitizeBodyHtml(input.bodyHtml)}</div>`,
    '<div id="root"></div>',
    name,
  );
  return html;
}

/** Scripts that run (everything but JSON-LD data), as written in the file. */
export function executableScripts(html: string): string[] {
  return [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)]
    .map((m) => m[0])
    .filter((s) => !/^<script\b[^>]*type\s*=\s*["']application\/ld\+json["']/i.test(s));
}

export function appBuildMeta(html: string): string[] {
  return [...html.matchAll(/<meta\b[^>]*name="app-build"[^>]*>/gi)].map((m) => m[0]);
}

/** Throws unless the filled copy runs exactly the scripts the plain index.html runs. */
export function assertHeadUntouched(plainHtml: string, filledHtml: string, name: string): void {
  const a = executableScripts(plainHtml);
  const b = executableScripts(filledHtml);
  if (a.length !== b.length || a.some((s, i) => s !== b[i])) throw new Error(`[prerender] ${name}: the filled page's scripts differ from index.html`);
  const m1 = appBuildMeta(plainHtml);
  const m2 = appBuildMeta(filledHtml);
  if (m1.length !== m2.length || m1.some((s, i) => s !== m2[i])) throw new Error(`[prerender] ${name}: the filled page's app-build meta differs from index.html`);
}
