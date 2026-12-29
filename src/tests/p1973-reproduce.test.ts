/**
 * P1973: a profile's link preview gives its picture as a site-relative address, and a role that ends
 * with a full stop reads "..".
 *
 * An app that builds a link preview fetches the picture from the address in the tags. It has no page
 * to resolve "/banners/x.jpg" against, so a relative address most likely shows no picture. The tags are
 * written in two places: `api/og.ts` (what preview crawlers are served) and the in-app page metadata
 * (`buildSeoHead`, what a search engine that runs the page reads). Both pass a stored value through as is.
 *
 * No database and no browser: a stubbed fetch only, the pattern of p1108-pledge-claim.test.ts.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { buildSeoHead } from '@/app/components/seo-values';
import { fullImageUrl } from '@/lib/site-image-url';

const SITE = 'https://claritypledge.com';
const STORAGE = 'https://storage.googleapis.com/claritypledge-story-images/banners/one.jpg';

function ogRes() {
  let statusCode = 0;
  let body = '';
  const res = {
    setHeader: () => {},
    status: (code: number) => {
      statusCode = code;
      return { send: (html: string) => { body = html; } };
    },
  } as unknown as VercelResponse;
  return { res, getBody: () => body, getStatus: () => statusCode };
}

function stubOgFetch(row: Record<string, unknown>) {
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => [row] } as unknown as Response)) as unknown as typeof fetch;
}

/** The value of one tag in the served HTML, exactly as a preview crawler reads it. */
function tag(html: string, name: string): string | null {
  const m = html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`));
  return m ? m[1] : null;
}

async function card(path: string, row: Record<string, unknown>) {
  stubOgFetch(row);
  const { default: handler } = await import('../../api/og');
  const { res, getBody, getStatus } = ogRes();
  await handler({ query: { path } } as unknown as VercelRequest, res);
  expect(getStatus()).toBe(200);
  const html = getBody();
  return { image: tag(html, 'og:image'), twitter: tag(html, 'twitter:image'), description: tag(html, 'og:description') };
}

const profileRow = (over: Record<string, unknown>) =>
  ({ name: 'A Member', role: 'Engineer', avatar_url: null, banner_url: null, has_pledged: true, ...over });

describe('P1973: the picture in a link preview is a full address', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it('a profile banner stored as a site path is served with the site address in front, in both tags', async () => {
    const c = await card('/p/a-member', profileRow({ banner_url: '/banners/a-member-desktop.jpg' }));
    expect(c.image).toBe(`${SITE}/banners/a-member-desktop.jpg`);
    expect(c.twitter).toBe(`${SITE}/banners/a-member-desktop.jpg`);
  });

  it('a profile photo stored as a site path, with no banner, is served the same way', async () => {
    const c = await card('/p/a-member', profileRow({ avatar_url: '/avatars/a-member.png' }));
    expect(c.image).toBe(`${SITE}/avatars/a-member.png`);
    expect(c.twitter).toBe(`${SITE}/avatars/a-member.png`);
  });

  it('an event, a story and a point with a site path get the same treatment', async () => {
    const event = await card('/events/an-event', { title: 'An Event', banner_url: '/banners/an-event.jpg' });
    expect(event.image).toBe(`${SITE}/banners/an-event.jpg`);
    const phone = await card('/events/an-event', { title: 'An Event', banner_url: '/banners/an-event.jpg', banner_mobile_url: '/banners/an-event-phone.jpg' });
    expect(phone.image).toBe(`${SITE}/banners/an-event-phone.jpg`);
    const story = await card('/story/s1', { content: 'A story.', banner_url: '/banners/a-story.jpg', video_url: null, profiles: { name: 'A Member' } });
    expect(story.image).toBe(`${SITE}/banners/a-story.jpg`);
    const point = await card('/point/p1', { statement: 'A point.', banner_url: '/banners/a-point.jpg', profiles: { name: 'A Member' } });
    expect(point.image).toBe(`${SITE}/banners/a-point.jpg`);
    expect(point.twitter).toBe(`${SITE}/banners/a-point.jpg`);
  });

  it('a full address is served unchanged, for a profile, an event, a story and a point', async () => {
    const own = `${SITE}/banners/a-member-desktop.jpg`;
    expect((await card('/p/a-member', profileRow({ banner_url: own }))).image).toBe(own);
    expect((await card('/p/a-member', profileRow({ banner_url: STORAGE }))).image).toBe(STORAGE);
    expect((await card('/p/a-member', profileRow({ avatar_url: STORAGE }))).twitter).toBe(STORAGE);
    expect((await card('/events/an-event', { title: 'An Event', banner_url: STORAGE })).image).toBe(STORAGE);
    expect((await card('/story/s1', { content: 'A story.', banner_url: STORAGE, video_url: null, profiles: { name: 'A Member' } })).image).toBe(STORAGE);
    expect((await card('/point/p1', { statement: 'A point.', banner_url: STORAGE, profiles: { name: 'A Member' } })).image).toBe(STORAGE);
  });

  it('a profile with no picture still gets the site icon', async () => {
    const c = await card('/p/a-member', profileRow({}));
    expect(c.image).toBe(`${SITE}/clarity-pledge-icon.png`);
  });

  it('an address that begins with two slashes names another host and is not given the site address', async () => {
    const c = await card('/p/a-member', profileRow({ banner_url: '//cdn.example.com/banner.jpg' }));
    expect(c.image).toBe('//cdn.example.com/banner.jpg');
    expect(c.image?.startsWith(SITE)).toBe(false);
  });

  it('the in-app page metadata gives a site path the site address too', () => {
    const metas = buildSeoHead({ title: 'A Member', url: '/p/a-member', image: '/banners/a-member-desktop.jpg' }).metas;
    const value = (key: string) => metas.find((m) => m.key === key)?.content;
    expect(value('og:image')).toBe(`${SITE}/banners/a-member-desktop.jpg`);
    expect(value('twitter:image')).toBe(`${SITE}/banners/a-member-desktop.jpg`);
    // A banner is still recognised as the wide picture.
    expect(value('og:image:width')).toBe('1200');
  });

  it("the in-app page metadata gives an article's search data the full address too", () => {
    const article = { headline: 'A story', author: 'A Member', datePublished: '2026-01-01' };
    const picture = (image: string) => {
      const jsonLd = buildSeoHead({ title: 'A story', url: '/story/s1', image, article }).jsonLd;
      const schemas = (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) as Array<Record<string, unknown>>;
      return schemas.find((s) => s['@type'] === 'Article')?.image;
    };
    expect(picture('/banners/a-story.jpg')).toBe(`${SITE}/banners/a-story.jpg`);
    expect(picture(STORAGE)).toBe(STORAGE);
  });

  it("P1980: an article's author is given by a full address in its search data", () => {
    const author = (authorUrl?: string) => {
      const article = { headline: 'A story', author: 'A Member', datePublished: '2026-01-01', authorUrl };
      const jsonLd = buildSeoHead({ title: 'A story', url: '/story/s1', article }).jsonLd;
      const schemas = (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) as Array<Record<string, unknown>>;
      return schemas.find((s) => s['@type'] === 'Article')?.author;
    };
    expect(author('/p/a-member')).toEqual({ '@type': 'Person', name: 'A Member', url: `${SITE}/p/a-member` });
    expect(author('https://example.com/a-member')).toMatchObject({ url: 'https://example.com/a-member' });
    expect(author()).toEqual({ '@type': 'Person', name: 'A Member' });
  });

  it('the in-app page metadata leaves a full address and a two-slash address alone', () => {
    const value = (image: string) => buildSeoHead({ title: 'A Member', image }).metas.find((m) => m.key === 'og:image')?.content;
    expect(value(STORAGE)).toBe(STORAGE);
    expect(value('//cdn.example.com/banner.jpg')).toBe('//cdn.example.com/banner.jpg');
    expect(buildSeoHead({ title: 'A Member' }).metas.find((m) => m.key === 'og:image')?.content).toBe(`${SITE}/clarity-pledge-icon.png`);
  });
});

describe('P1973: a role that ends with a full stop does not read ".."', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it('a pledger: one full stop before "Signed the Clarity Pledge."', async () => {
    const c = await card('/p/a-member', profileRow({ role: 'I help teams.' }));
    expect(c.description).toBe('A Member — I help teams. Signed the Clarity Pledge.');
  });

  it('a pledger whose role ends with a full stop and spaces', async () => {
    const c = await card('/p/a-member', profileRow({ role: 'I help teams.  ' }));
    expect(c.description).toBe('A Member — I help teams. Signed the Clarity Pledge.');
  });

  it('someone who has not signed: the line ends with one full stop', async () => {
    const c = await card('/p/a-member', profileRow({ role: 'I help teams.', has_pledged: false }));
    expect(c.description).toBe('A Member — I help teams.');
  });

  it('a role with no full stop reads as before', async () => {
    expect((await card('/p/a-member', profileRow({ role: 'Engineer' }))).description).toBe('A Member — Engineer. Signed the Clarity Pledge.');
    expect((await card('/p/a-member', profileRow({ role: 'Engineer', has_pledged: false }))).description).toBe('A Member — Engineer.');
  });

  it('a role that ends with an ellipsis keeps it and gets no fourth full stop', async () => {
    expect((await card('/p/a-member', profileRow({ role: 'Still learning...' }))).description).toBe('A Member — Still learning... Signed the Clarity Pledge.');
    expect((await card('/p/a-member', profileRow({ role: 'Still learning…', has_pledged: false }))).description).toBe('A Member — Still learning…');
  });

  it('a role that ends with a question or an exclamation mark gets no full stop after it', async () => {
    expect((await card('/p/a-member', profileRow({ role: 'Why guess?' }))).description).toBe('A Member — Why guess? Signed the Clarity Pledge.');
    expect((await card('/p/a-member', profileRow({ role: 'Why guess?', has_pledged: false }))).description).toBe('A Member — Why guess?');
    expect((await card('/p/a-member', profileRow({ role: 'Clear teams!' }))).description).toBe('A Member — Clear teams! Signed the Clarity Pledge.');
  });

  it('a role that ends with a full-width full stop, question or exclamation mark gets no full stop after it', async () => {
    expect((await card('/p/a-member', profileRow({ role: '明確なチーム。' }))).description).toBe('A Member — 明確なチーム。 Signed the Clarity Pledge.');
    expect((await card('/p/a-member', profileRow({ role: 'なぜ推測する？', has_pledged: false }))).description).toBe('A Member — なぜ推測する？');
    expect((await card('/p/a-member', profileRow({ role: '明確なチーム！', has_pledged: false }))).description).toBe('A Member — 明確なチーム！');
  });

  it('a role that typed the pledge phrase itself: the phrase is stripped (P1108) and no stop is added to what is left', async () => {
    // Known limit, written in the spec: what is left of the role ends "Engineer. ." and is not tidied further.
    const c = await card('/p/a-member', profileRow({ role: 'Engineer. Signed the Clarity Pledge.', has_pledged: false }));
    expect(c.description).toBe('A Member — Engineer. .');
    expect(c.description).not.toContain('..');
  });

  it('a profile with no role reads as before', async () => {
    expect((await card('/p/a-member', profileRow({ role: null }))).description).toBe('A Member signed the Clarity Pledge — a public commitment to clear communication.');
    expect((await card('/p/a-member', profileRow({ role: '', has_pledged: false }))).description).toBe('A Member on ClarityPledge.');
  });
});

describe('P1973: the one rule for a picture address', () => {
  it.each([
    ['/banners/x.jpg', `${SITE}/banners/x.jpg`],
    ['/x', `${SITE}/x`],
    ['/', `${SITE}/`],
    ['//cdn.example.com/x.jpg', '//cdn.example.com/x.jpg'],
    ['https://claritypledge.com/x.jpg', 'https://claritypledge.com/x.jpg'],
    ['http://example.com/x.jpg', 'http://example.com/x.jpg'],
    ['banners/x.jpg', 'banners/x.jpg'],
    ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'],
    ['', ''],
  ])('%j becomes %j', (given, expected) => {
    expect(fullImageUrl(given, SITE)).toBe(expected);
  });
});

/**
 * P1201's check reads the import lines of `api/*.ts` only. Vercel serves those files transpiled, not bundled, so a
 * file they import is loaded by Node's own resolver as well: an extensionless or `@/` import INSIDE it fails the
 * function at load, and every link preview answers 500. This follows the imports, so the helper this fix adds
 * (and any file added to that chain later) is held to the same rule.
 */
describe('P1973: every file the preview functions load can be loaded by Node', () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  /**
   * Every module a file can load once its types are erased: static imports, re-exports, import() and require().
   * TypeScript reads the file, so a comment, a string, a line break or missing spaces can neither hide an import
   * nor fake one. `import type` loads nothing and is left out. An import that names only types inline
   * (`import { type A } from`) is kept: whether it is erased depends on the transpiler, so it is held to the rule.
   */
  const TEMPLATE_IMPORT = /\b(?:import|require)\s*\(\s*`([^`]+)`/g;
  const specifiers = (source: string, fileName = 'file.ts'): string[] => {
    const js = ts.transpileModule(source, {
      fileName,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
        verbatimModuleSyntax: true,
        removeComments: true,
        jsx: ts.JsxEmit.Preserve,
      },
    }).outputText;
    const read = ts.preProcessFile(js, true, true).importedFiles.map((f) => f.fileName);
    // A specifier in backticks with a ${} in it is not a string to TypeScript's reader; Node still resolves the result.
    const inTemplates = [...js.matchAll(TEMPLATE_IMPORT)].map((m) => m[1] as string);
    return [...new Set([...read, ...inTemplates])];
  };
  /** Every source file under a folder, at any depth: Vercel serves `api/v2/x.ts`, and a `.tsx` or `.js` function, the same way. */
  const isFunctionSource = (name: string) => /\.(?:ts|tsx|js|mjs)$/.test(name) && !name.endsWith('.d.ts');
  const functionFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? functionFiles(join(dir, e.name)) : isFunctionSource(e.name) ? [join(dir, e.name)] : [],
    );
  /** The source file a `.js` import names: `.ts`, then `.tsx`, then a real `.js`. Null when there is none. */
  const sourceOf = (from: string, spec: string): string | null => {
    const base = resolve(dirname(from), spec);
    return [base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), base].find((p) => existsSync(p)) ?? null;
  };
  /** Why Node could not load this import, or null when it can. A bare package name is Node's to find. */
  const fault = (spec: string): string | null => {
    if (spec.startsWith('@/')) return `"${spec}" is a build alias Node does not know`;
    if (spec.startsWith('.') && !/\.m?js$/.test(spec)) return `"${spec}" has no .js extension`;
    return null;
  };

  function loadedFiles(): Map<string, string[]> {
    const faults = new Map<string, string[]>();
    const queue = functionFiles(join(ROOT, 'api'));
    const seen = new Set<string>();
    while (queue.length > 0) {
      const file = queue.pop() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      const found: string[] = [];
      for (const spec of specifiers(readFileSync(file, 'utf8'), file)) {
        const why = fault(spec);
        if (why) found.push(why);
        else if (spec.startsWith('.')) {
          const target = sourceOf(file, spec);
          if (target) queue.push(target);
          else found.push(`"${spec}" names no file`);
        }
      }
      faults.set(file.slice(ROOT.length + 1), found);
    }
    return faults;
  }

  it('follows the imports out of api/ and finds the files this fix relies on', () => {
    const files = [...loadedFiles().keys()];
    expect(files).toContain('api/og.ts');
    expect(files).toContain('src/lib/site-image-url.ts');
    expect(files).toContain('src/lib/video.ts');
  });

  it('the shared rule imports nothing at all', () => {
    const source = readFileSync(join(ROOT, 'src/lib/site-image-url.ts'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\bfrom\s+['"]/);
    expect(source).not.toMatch(/\b(?:require|import)\s*\(/);
  });

  it('no loaded file has an import Node cannot resolve', () => {
    const broken = [...loadedFiles()].filter(([, found]) => found.length > 0).map(([file, found]) => `${file}: ${found.join('; ')}`);
    expect(broken).toEqual([]);
  });

  it('the check sees each kind of import that would break the function (control)', () => {
    expect(specifiers(`import { a } from './a';`).map(fault)).toEqual(['"./a" has no .js extension']);
    expect(specifiers(`import { BASE_URL } from "@/app/components/seo-head";`).map(fault)).toEqual(['"@/app/components/seo-head" is a build alias Node does not know']);
    expect(specifiers(`export { a } from '../a';`).map(fault)).toEqual(['"../a" has no .js extension']);
    expect(specifiers(`import { a } from './a.js';\nimport type { B } from './b';\nimport { c } from 'node:fs';`).map(fault)).toEqual([null, null]);
    // Loaded while the function runs, so P1201's load-time check cannot see these either.
    expect(specifiers(`const { t } = await import('@/lib/video');`).map(fault)).toEqual(['"@/lib/video" is a build alias Node does not know']);
    expect(specifiers(`  return import("../src/lib/video");`).map(fault)).toEqual(['"../src/lib/video" has no .js extension']);
    expect(specifiers(`const v = require('./a');`).map(fault)).toEqual(['"./a" has no .js extension']);
    expect(specifiers(`const v = await import('./a.js');`).map(fault)).toEqual([null]);
    expect(specifiers('const v = await import(`@/lib/video`);').map(fault)).toEqual(['"@/lib/video" is a build alias Node does not know']);
    expect(specifiers('const v = await import(`./locales/${lang}`);').map(fault)).toEqual(['"./locales/${lang}" has no .js extension']);
    expect(specifiers(`import { a } from './a.mjs';`).map(fault)).toEqual([null]);
  });

  it('a comment, a line break or missing spaces cannot hide an import, and a quoted import is not one (control)', () => {
    // An apostrophe in a comment inside the braces: a pattern that stops at the first quote reads nothing here.
    expect(specifiers("import {\n  // caller's helper\n  foo,\n} from '@/bad';").map(fault)).toEqual(['"@/bad" is a build alias Node does not know']);
    expect(specifiers("import{a}from'./a'").map(fault)).toEqual(['"./a" has no .js extension']);
    expect(specifiers("/* c */ import { a } from './a'; export*from'./b'").map(fault)).toEqual(['"./a" has no .js extension', '"./b" has no .js extension']);
    expect(specifiers("// import x from '@/y'\nconst s = \"import z from '@/w'\";\n/*\nimport q from './q'\n*/")).toEqual([]);
    expect(specifiers("import type { B } from './b';\nexport type { C } from './c';")).toEqual([]);
    expect(specifiers("import { type B } from './b';").map(fault)).toEqual(['"./b" has no .js extension']);
    expect(specifiers('const V = () => <div />;\nimport { a } from "./a";', 'view.tsx').map(fault)).toEqual(['"./a" has no .js extension']);
  });

  it('a function in a folder under api/ is found, and a .js import is followed to a .tsx or a real .js file (control)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'p1973-'));
    try {
      mkdirSync(join(dir, 'v2'));
      writeFileSync(join(dir, 'top.ts'), '');
      writeFileSync(join(dir, 'types.d.ts'), '');
      writeFileSync(join(dir, 'v2', 'og.ts'), '');
      writeFileSync(join(dir, 'v2', 'view.tsx'), '');
      writeFileSync(join(dir, 'v2', 'plain.js'), '');
      writeFileSync(join(dir, 'v2', 'mod.mjs'), '');
      writeFileSync(join(dir, 'readme.md'), '');
      expect(functionFiles(dir).map((f) => f.slice(dir.length + 1)).sort()).toEqual(['top.ts', 'v2/mod.mjs', 'v2/og.ts', 'v2/plain.js', 'v2/view.tsx']);
      expect(sourceOf(join(dir, 'top.ts'), './v2/mod.mjs')).toBe(join(dir, 'v2', 'mod.mjs'));
      expect(sourceOf(join(dir, 'top.ts'), './v2/og.js')).toBe(join(dir, 'v2', 'og.ts'));
      expect(sourceOf(join(dir, 'top.ts'), './v2/view.js')).toBe(join(dir, 'v2', 'view.tsx'));
      expect(sourceOf(join(dir, 'top.ts'), './v2/plain.js')).toBe(join(dir, 'v2', 'plain.js'));
      expect(sourceOf(join(dir, 'top.ts'), './v2/gone.js')).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

