/**
 * P1864: /presi6, the online roundtable deck. /presi5 with the changes the founder named and
 * nothing else (2026-12-16). A static page under public/presi6/, outside the SPA router.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const html = read('public/presi6/index.html');
const parse = (s: string) => new DOMParser().parseFromString(s, 'text/html');
const slidesOf = (d: Document) => [...d.querySelectorAll('section.slide')];
const p6 = slidesOf(parse(html));
const p5 = slidesOf(parse(read('public/presi5/index.html')));
const isHostScreen = (s: Element) => /\/host\?/.test(s.querySelector('iframe')?.getAttribute('src') ?? '');
const head = (s: Element) => s.querySelector('h2,h1')?.textContent ?? '';
const isMoved = (s: Element) => /^Listen for the speaker|^When my hand goes up/.test(head(s));
const isDeleted = (s: Element) => /communication.activism/.test(head(s));

describe('P1864 /presi6 deck', () => {
  it('opens on the roundtable title, with the /roundtable link', () => {
    expect(p6[0].querySelector('h1')!.textContent).toBe('How to keep your high-stakes meetings from getting stuck');
    expect(p6[0].querySelector('.t-sub')).toBeNull();
    expect(p6[0].querySelector('.url')!.textContent).toBe('claritypledge.com/roundtable');
    expect(p6[0].querySelector('.badge')!.textContent!.trim()).toBe('Roundtable · Online');
    expect(p6[0].querySelector('.qr')).toBeNull();
  });

  it('shows the four agenda lines of the event page word for word', () => {
    expect(p6[1].querySelector('.kicker')!.textContent).toBe('The next 60 minutes');
    expect([...p6[1].querySelectorAll('.ritual-lab')].map((e) => e.textContent)).toEqual([
      'Welcome and introductions',
      'Your experience:',
      'Live example:',
      'Questions and what you take away',
    ]);
    expect([...p6[1].querySelectorAll('.agn-t')].map((e) => e.textContent)).toEqual(['(5 min)', '(20 min)', '(20 min)', '(15 min)']);
    expect([...p6[1].querySelectorAll('.ritual-h')].map((e) => e.textContent)).toEqual([
      'Welcome and introductions (5 min)',
      'Your experience: what made a past high-stakes meeting succeed or fail, and what it cost (20 min)',
      'Live example: the host and a partner use the app on something they really disagree about, so you see a hidden gap come up and get bridged (20 min)',
      'Questions and what you take away (15 min)',
    ]);
  });

  it('says on slide 3 what the founder chose', () => {
    expect([...p6[2].querySelectorAll('h2,p')].map((e) => e.textContent)).toEqual([
      'Why high-stakes discussions get stuck',
      "It's hard enough to be clear and to understand the other person. It's even harder to find out how big the gap is in their understanding of you. Without that, it's hard to bridge it.",
    ]);
  });

  it('has the cards and hands-up slides unchanged, first in the backup block', () => {
    const calendar = p6.findIndex((s) => /event calendar/.test(head(s)));
    expect(calendar).toBeGreaterThan(0);
    expect(p6.slice(calendar + 1, calendar + 3).map((s) => s.outerHTML)).toEqual(p5.filter(isMoved).map((s) => s.outerHTML));
    expect(p5.filter(isMoved)).toHaveLength(2);
  });

  it('differs from /presi5 in no other slide', () => {
    expect(p5.filter(isHostScreen)).toHaveLength(2);
    const before = p5.filter((s) => !isHostScreen(s) && !isMoved(s) && !isDeleted(s));
    const after = p6.filter((s) => !isMoved(s));
    expect(after).toHaveLength(before.length);
    // Speaker notes are compared too, except on Q & A, which gained the film link.
    const changed = after.flatMap((s, i) => (s.outerHTML === before[i].outerHTML ? [] : [i]));
    const qa = after.findIndex((s) => head(s) === 'Q&A');
    expect(changed).toEqual([0, 1, 2, after.findIndex((s) => s.querySelector('iframe')), qa]);
    expect(after[qa].textContent).toBe(before[qa].textContent);
  });

  it('has no community slide and no price, even in the notes', () => {
    expect(p6.some(isDeleted)).toBe(false);
    expect(html).not.toMatch(/€\s?\d+\s*\/\s*month|\$\d+ a month/);
  });

  it('embeds the roundtable page and names no other event', () => {
    expect(p6.flatMap((s) => [...s.querySelectorAll('iframe')]).map((f) => f.getAttribute('src'))).toEqual([
      'https://claritypledge.com/roundtable',
    ]);
    expect(html).not.toMatch(/mastermind|\/sales\b|slash sales/i);
  });

  it('keeps every slide a direct child of the deck, as in /presi5', () => {
    // A stray </div> closes the deck early, and the browser then moves later slides out of it.
    expect(p6.every((s) => s.parentElement?.id === 'deck')).toBe(true);
    const body = html.replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
    expect((body.match(/<div\b/g) ?? []).length).toBe((body.match(/<\/div>/g) ?? []).length);
  });

  it('ships the files it references', () => {
    const local = [...parse(html).querySelectorAll('[src]')]
      .map((el) => el.getAttribute('src')!)
      .filter((s) => !/^(https?:|data:)/.test(s));
    const css = [...html.matchAll(/url\('([^')#]+)'\)/g)].map((m) => m[1]);
    expect(local.length).toBeGreaterThan(0);
    expect(css.length).toBeGreaterThan(0);
    for (const s of [...local, ...css]) expect(existsSync(resolve(root, 'public/presi6', s)), s).toBe(true);
  });

  it('is reachable at /presi6 without a trailing slash', () => {
    const { redirects } = JSON.parse(read('vercel.json'));
    expect(redirects).toContainEqual({ source: '/presi6', destination: '/presi6/', permanent: false });
  });
});
