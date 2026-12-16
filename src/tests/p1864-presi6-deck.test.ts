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

describe('P1864 /presi6 deck', () => {
  it('opens on the roundtable title, with the /roundtable link', () => {
    expect(p6[0].querySelector('h1')!.textContent).toBe('How to keep your high-stakes meetings from getting stuck');
    expect(p6[0].querySelector('.t-sub')).toBeNull();
    expect(p6[0].querySelector('.url')!.textContent).toBe('claritypledge.com/roundtable');
    expect(p6[0].querySelector('.qr')!.getAttribute('aria-label')).toBe('QR code to claritypledge.com/roundtable');
  });

  it('shows the four agenda lines of the event page word for word', () => {
    expect([...p6[1].querySelectorAll('.ritual-lab')].map((e) => e.textContent)).toEqual([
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
    const before = p5.filter((s) => !isHostScreen(s) && !isMoved(s));
    const after = p6.filter((s) => !isMoved(s));
    expect(after).toHaveLength(before.length);
    // Speaker notes are compared too, except on Q & A, which gained the film link.
    const changed = after.flatMap((s, i) => (s.outerHTML === before[i].outerHTML ? [] : [i]));
    const qa = after.findIndex((s) => head(s) === 'Q&A');
    expect(changed).toEqual([0, 1, 2, after.findIndex((s) => s.querySelector('iframe')), qa]);
    expect(after[qa].textContent).toBe(before[qa].textContent);
  });

  it('embeds the roundtable page and names no other event', () => {
    expect(p6.flatMap((s) => [...s.querySelectorAll('iframe')]).map((f) => f.getAttribute('src'))).toEqual([
      'https://claritypledge.com/roundtable',
    ]);
    expect(html).not.toMatch(/mastermind|\/sales\b|slash sales/i);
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
