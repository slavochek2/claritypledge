/**
 * P1765: turning the built index.html into one page's filled copy. Runs against the repo's real
 * index.html, so an anchor that moves there breaks this test before it breaks a build.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  assertHeadUntouched, executableScripts, fillIndexHtml, jsonForScript, replaceOnce, sanitizeBodyHtml, visibleText,
} from '../../scripts/prerender/fill';
import { buildSeoHead } from '@/app/components/seo-values';

// The built file also carries the app-build tag and the PWA registration; add both to the source.
const PLAIN = readFileSync('index.html', 'utf8')
  .replace('</head>', '<meta name="app-build" content="abc123" /><link rel="manifest" href="/m.webmanifest"><script id="reg" src="/registerSW.js" defer></script></head>');

const LONG = `<h1>Heading</h1><p>${'Plain readable words. '.repeat(30)}</p>`;
const seo = (over: Parameters<typeof buildSeoHead>[0] = {}) =>
  buildSeoHead({ title: 'Page', description: 'A description', url: '/page', ...over });
const input = (over: Partial<Parameters<typeof fillIndexHtml>[1]> = {}) => ({
  name: 'page', path: '/page', seo: seo(), bodyHtml: LONG, ...over,
});

describe('fillIndexHtml', () => {
  it('replaces title and description and adds canonical, preview tags and site data, all marked', () => {
    const html = fillIndexHtml(PLAIN, input());
    expect(html).toContain('<title data-filled>Page | Clarity Pledge</title>');
    expect(html).toContain('<meta name="title" content="Page | Clarity Pledge" data-filled />');
    expect(html).toContain('<meta name="description" content="A description" data-filled />');
    expect(html).toContain('<link rel="canonical" href="https://claritypledge.com/page" data-filled />');
    expect(html).toContain('<meta property="og:url" content="https://claritypledge.com/page" data-filled />');
    expect(html).toContain('<meta name="twitter:title" content="Page | Clarity Pledge" data-filled />');
    expect(html).toContain('<script type="application/ld+json" data-filled>');
    expect(html).toContain('<div id="root" data-filled>');
    expect(html.match(/<title/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html).toContain('<meta name="robots" content="index, follow" />');
  });

  it('keeps every running script and the app-build tag byte for byte', () => {
    const html = fillIndexHtml(PLAIN, input());
    expect(executableScripts(html)).toEqual(executableScripts(PLAIN));
    expect(executableScripts(PLAIN).length).toBeGreaterThan(2);
    expect(() => assertHeadUntouched(PLAIN, html, 'page')).not.toThrow();
    expect(html).toContain('<meta name="app-build" content="abc123" />');
  });

  it('assertHeadUntouched fails when a script or the app-build tag differs', () => {
    const filled = fillIndexHtml(PLAIN, input());
    expect(() => assertHeadUntouched(PLAIN, filled.replace('/registerSW.js', '/other.js'), 'page')).toThrow(/scripts differ/);
    expect(() => assertHeadUntouched(PLAIN, filled.replace('abc123', 'zzz'), 'page')).toThrow(/app-build/);
    expect(() => assertHeadUntouched(PLAIN, filled.replace('</body>', '<script>x()</script></body>'), 'page')).toThrow();
  });

  it('inserts text containing $& and other replacement patterns unchanged', () => {
    const tricky = "price $& $1 $` $' $$ done";
    const html = fillIndexHtml(
      PLAIN,
      input({ seo: seo({ title: tricky, description: tricky }), bodyHtml: `${LONG}<p>${tricky}</p>` }),
    );
    expect(html).toContain(`<p>${tricky}</p>`);
    expect(html).toContain(`content="${tricky.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}" data-filled />`);
    expect(html).not.toContain(PLAIN.slice(0, 40) + PLAIN.slice(0, 40)); // nothing duplicated by a pattern
    expect(html.length).toBeLessThan(PLAIN.length + 20_000);
  });

  it('escapes attribute and text values', () => {
    const html = fillIndexHtml(PLAIN, input({ seo: seo({ title: 'A "q" <b> & \'s\'', description: '"><script>alert(1)</script>' }) }));
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" data-filled');
    expect(html).toContain('<title data-filled>A &quot;q&quot; &lt;b&gt; &amp; &#39;s&#39; | Clarity Pledge</title>');
  });

  it('escapes < in site data so no value can close the script tag', () => {
    const s = seo({ article: { headline: '</script><img src=x onerror=1>', author: 'A', datePublished: '2026-01-01' } });
    const html = fillIndexHtml(PLAIN, input({ seo: s }));
    const m = /<script type="application\/ld\+json" data-filled>([\s\S]*?)<\/script>/.exec(html);
    expect(m).not.toBeNull();
    expect(m![1]).not.toContain('<');
    expect(JSON.parse(m![1])).toEqual(JSON.parse(JSON.stringify(s.jsonLd)));
    expect(jsonForScript({ a: '</script>' })).toBe('{"a":"\\u003c/script>"}');
  });

  it('removes handlers inside tags only, never the words of the page', () => {
    expect(sanitizeBodyHtml('<a onclick="x()">Turn oncall=enabled on</a>')).toBe('<a>Turn oncall=enabled on</a>');
    expect(sanitizeBodyHtml('<div title="a > b" onclick="x()">hi</div>')).toBe('<div title="a > b">hi</div>');
  });

  it('strips scripts, frames, media, links and event handlers from the body, keeps images lazy', () => {
    const dirty =
      `${LONG}<script>alert(1)</script><iframe src="https://e.x"></iframe><video src="a.mp4"></video><audio src="a.mp3"></audio>` +
      '<link rel="stylesheet" href="x.css"><a href="/x" onclick="steal()">go</a><img src="/a.png" alt="a"><img src="/b.png" loading="eager">';
    const out = sanitizeBodyHtml(dirty);
    for (const bad of ['<script', '<iframe', '<video', '<audio', '<link', 'onclick', 'steal']) expect(out).not.toContain(bad);
    expect(out).toContain('<a href="/x">go</a>');
    expect(out).toContain('<img loading="lazy" src="/a.png" alt="a">');
    expect(out).toContain('<img src="/b.png" loading="eager">');
    expect(executableScripts(fillIndexHtml(PLAIN, input({ bodyHtml: dirty })))).toEqual(executableScripts(PLAIN));
  });
});

describe('the build refuses a page that is not good enough', () => {
  it('fails under 300 characters of visible text, naming the page', () => {
    expect(() => fillIndexHtml(PLAIN, input({ name: 'thin', bodyHtml: `<style>${'x'.repeat(900)}</style><p>${'a'.repeat(299)}</p>` }))).toThrow(/thin.*299 characters/);
    expect(() => fillIndexHtml(PLAIN, input({ bodyHtml: `<p>${'a'.repeat(300)}</p>` }))).not.toThrow();
  });

  it('counts decoded text, not markup', () => {
    expect(visibleText('<div class="long-class-name">a&amp;b &lt;c&gt; &#65;&#x42; &nbsp;<script>zzz</script><style>p{}</style></div>')).toBe('a&b <c> AB');
    expect(() => fillIndexHtml(PLAIN, input({ bodyHtml: `<div class="${'c'.repeat(500)}">short</div>` }))).toThrow(/characters of visible text/);
  });

  it('counts the text that is left after the body is cleaned, not the text that was rendered', () => {
    const hidden = (tag: string) => `<p>${'a'.repeat(100)}</p><${tag}>${'b'.repeat(400)}</${tag}>`;
    for (const tag of ['video', 'iframe', 'audio', 'object', 'embed', 'title']) {
      expect(() => fillIndexHtml(PLAIN, input({ name: 'thin', bodyHtml: hidden(tag) })), tag).toThrow(/thin.*only 100 characters/);
    }
    expect(() => fillIndexHtml(PLAIN, input({ bodyHtml: `<p>${'a'.repeat(350)}</p><video>x</video>` }))).not.toThrow();
  });

  it('lets a page lower its own floor (the /cm list)', () => {
    expect(() => fillIndexHtml(PLAIN, input({ bodyHtml: '<main><h1>Short</h1></main>', minChars: 0 }))).not.toThrow();
  });

  it('fails when the page handed over no SEO values', () => {
    expect(() => fillIndexHtml(PLAIN, input({ name: 'noseo', seo: null }))).toThrow(/noseo.*no SEO/);
  });

  it('fails when the canonical is not the page, or the page is noindex', () => {
    expect(() => fillIndexHtml(PLAIN, input({ name: 'wrong', seo: seo({ url: '/other' }) }))).toThrow(/wrong.*canonical/);
    expect(() => fillIndexHtml(PLAIN, input({ name: 'hidden', seo: seo({ noIndex: true }) }))).toThrow(/hidden/);
  });

  it('fails on a loading or failed section', () => {
    expect(() => fillIndexHtml(PLAIN, input({ name: 'loading', bodyHtml: `${LONG}<!--$?--><template id="B:0"></template><!--/$-->` }))).toThrow(/loading.*loading or failed/);
    expect(() => fillIndexHtml(PLAIN, input({ bodyHtml: `${LONG}<!--$!--><!--/$-->` }))).toThrow();
  });

  it('fails when an anchor is missing or appears twice', () => {
    expect(() => fillIndexHtml(PLAIN.replace('<div id="root"></div>', '<div id="root"><!-- x --></div>'), input({ name: 'a' }))).toThrow(/a:.*<div id="root"><\/div>.*found 0/);
    expect(() => fillIndexHtml(PLAIN.replace('</head>', '<title>x</title></head>'), input())).toThrow(/found 2/);
    expect(() => fillIndexHtml(PLAIN.replace('<meta name="description"', '<meta name="x"'), input())).toThrow(/meta description.*found 0/);
    expect(() => fillIndexHtml(PLAIN.replace('</head>', '</head></head>'), input())).toThrow(/<\/head>.*found 2/);
  });

  it('replaceOnce never reads $ patterns from its replacement', () => {
    expect(replaceOnce('a<x>b', /<x>/, () => '$&$1', 'x', 'p')).toBe('a$&$1b');
  });
});

describe('the filled text cannot be painted or focused before the app takes over', () => {
  const html = fillIndexHtml(PLAIN, input());
  const headEnd = html.indexOf('</head>');

  it('hides the filled root in a style that sits in the head, before the root', () => {
    const style = /<style data-filled>([^<]*)<\/style>/.exec(html);
    expect(style, 'a filled-only style').not.toBeNull();
    expect(style![1]).toMatch(/#root\[data-filled\]\{[^}]*visibility:hidden/);
    expect(html.indexOf(style![0])).toBeLessThan(headEnd);
    expect(html.indexOf(style![0])).toBeLessThan(html.indexOf('<div id="root"'));
  });

  it('shows the text again with JavaScript off, in a noscript style that also sits in the head', () => {
    const ns = /<noscript data-filled><style>([^<]*)<\/style><\/noscript>/.exec(html);
    expect(ns, 'a noscript style').not.toBeNull();
    expect(ns![1]).toMatch(/#root\[data-filled\]\{[^}]*visibility:visible!important/);
    expect(ns![1]).toMatch(/#root\[data-filled\] \*\{[^}]*visibility:visible!important/);
    expect(ns![1]).toContain('#app-shell-loader{display:none!important}');
    expect(html.indexOf(ns![0])).toBeLessThan(headEnd);
  });
});
