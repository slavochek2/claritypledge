/**
 * @file p1945-overflow.spec.ts
 * @description P1945: no translated word is cut off or pushed out of a control. The screens open once and change language in place, so every
 * language is measured on the same content; what is cut in English already counts only where it is worse. The call is a real meeting on TEST with one person.
 *
 * Opt-in for the call (a few call-engine participant-minutes): P1945_CALL=1
 *   npx playwright test --project=chromium e2e/p1945-overflow.spec.ts
 *   P1945_LANGUAGES=de,my,fil   other languages than the pseudo-language, those with the most long labels, and one each of the scripts drawn differently
 */
import fs from 'node:fs';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { createTestStory } from './helpers/test-story';
import { ok, purgeChatFor, signIn } from './helpers/test-chat';

const WIDTHS = [[320, 640], [375, 700], [1280, 800]] as const;
const LANGUAGES = (process.env.P1945_LANGUAGES ?? 'en-XA,fr,fil,pl,de,my,th,ja').split(',');
const SHOTS = 'test-results/p1945-shots';

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

/** What does not fit, and by how many px. `room`: the px that words ended by … or a field's hint have. */
type Found = Record<string, { what: string; by: number; room?: number }>;

/** Where words do not fit: cut inside or above and below, wider than their control, past the edge of the window, ended by …, or on another control. */
const cut = (page: Page): Promise<Found> => page.evaluate(() => {
  const found: Record<string, { what: string; by: number; room?: number }> = {};
  const note = (where: string, what: string, by: number, room?: number) => { if (!(found[where]?.by >= by)) found[where] = { what, by, room }; };
  const controls = [...document.querySelectorAll<HTMLElement>('button, a, select, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=switch], h1')];
  const place = (e: Element): string => {
    const own = e.closest('[data-testid]');
    const way: string[] = [];
    for (let n: Element | null = e; n && n !== own && way.length < 14; n = n.parentElement) way.unshift(`${n.tagName.toLowerCase()}${n.parentElement ? [...n.parentElement.children].indexOf(n) : ''}`);
    return `${own?.getAttribute('data-testid') ?? 'page'} ${way.join('>')}`;
  };
  const scrolls = (e: Element) => { for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth) return true; return false; };
  for (const e of controls) {
    const box = e.getBoundingClientRect();
    if (box.width < 3 || box.height < 3 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const words = (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!words || e.closest('[data-testid=chat-list-scroll]')) continue; // a chat row ends its name and last message with … on purpose
    const parts = [e, ...e.querySelectorAll<HTMLElement>('*')].filter((x) => x.clientWidth > 2 && !x.closest('svg') && !x.classList.contains('sr-only'));
    const tight = parts.find((x) => x.scrollWidth > x.clientWidth + 1);
    if (tight) note(place(e), `"${words}" needs ${tight.scrollWidth} px, has ${tight.clientWidth}`, tight.scrollWidth - tight.clientWidth);
    else if ((box.right > innerWidth + 1 || box.left < -1) && !scrolls(e)) note(place(e), `"${words}" reaches from ${Math.round(box.left)} to ${Math.round(box.right)} px of ${innerWidth}`, Math.max(box.right - innerWidth, -box.left));
    // Lines that stand out of the control above or below. The letters themselves, not the line's own space: a tight line is taller than its box.
    if (e.tagName === 'SELECT') continue;
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const own = t.parentElement!;
      if (!t.nodeValue!.trim() || own.closest('.sr-only, svg') || !own.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange(); range.selectNodeContents(t);
      const lines = range.getBoundingClientRect(); const size = parseFloat(getComputedStyle(own).fontSize);
      const spare = Math.max(0, range.getClientRects()[0] ? (range.getClientRects()[0].height - size) / 2 : 0);
      const out = Math.max(lines.bottom - spare - box.bottom, box.top - lines.top - spare);
      if (lines.height && out > 1) note(`${place(e)} height`, `"${words}" stands ${Math.round(out)} px out of its control, above or below`, out);
    }
  }
  // Words that end in …, wherever they stand, and a field's hint that is longer than the field.
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('[data-testid=chat-list-scroll]');
  for (const e of document.querySelectorAll<HTMLElement>('span, p, div, h1, h2, h3, label, button, a')) {
    if (getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 2 && shown(e)) note(place(e), `"${e.innerText.trim().slice(0, 60)}" needs ${e.scrollWidth} px, has ${e.clientWidth}`, e.scrollWidth - e.clientWidth, e.clientWidth);
    // Lines cut off below: more of them than the box or its line clamp shows.
    if (/hidden|clip/.test(getComputedStyle(e).overflowY) && e.clientHeight > 2 && e.scrollHeight > e.clientHeight + 4 && e.innerText.trim() && !e.closest('.sr-only') && shown(e)) note(`${place(e)} height`, `"${e.innerText.trim().slice(0, 60)}" needs ${e.scrollHeight} px of height, has ${e.clientHeight}`, e.scrollHeight - e.clientHeight);
  }
  const pen = document.createElement('canvas').getContext('2d')!;
  for (const e of document.querySelectorAll<HTMLInputElement>('input[placeholder]')) {
    const style = getComputedStyle(e);
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const needs = pen.measureText(e.placeholder).width;
    // Not clientWidth: some browsers leave a field's padding out of it, others do not.
    const has = e.offsetWidth - [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((n, s) => n + parseFloat(s), 0);
    if (!e.value && has > 2 && needs > has + 1 && shown(e)) note(place(e), `the hint "${e.placeholder}" needs ${Math.round(needs)} px, has ${Math.round(has)}`, needs - has, pen.measureText(e.placeholder.split(' ')[0]).width > has ? has : Infinity); // the first word alone says what the field is for
  }
  // Two controls of one layer that touch or lie on each other.
  const layer = (e: Element) => { for (let n: Element | null = e; n; n = n.parentElement) if (/fixed|sticky|absolute/.test(getComputedStyle(n).position)) return n; return document.body; };
  const boxes = controls.filter((e) => e.tagName !== 'H1' && shown(e)).map((e) => ({ e, r: e.getBoundingClientRect(), layer: layer(e) })).filter(({ r }) => r.width > 3 && r.height > 3);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.layer !== b.layer || a.e.contains(b.e) || b.e.contains(a.e) || getComputedStyle(a.e).display === 'inline' || getComputedStyle(b.e).display === 'inline') return;
    const wide = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
    const high = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (wide > -1 && high > 4) note(`${place(a.e)} + ${place(b.e)}`, `"${a.e.innerText.trim().slice(0, 40)}" touches "${b.e.innerText.trim().slice(0, 40)}"`, wide);
  }));
  if (document.documentElement.scrollWidth > innerWidth + 1) note('page', `the page scrolls sideways: ${document.documentElement.scrollWidth} px of ${innerWidth}`, document.documentElement.scrollWidth - innerWidth);
  return found;
});

/** Words that end in … in English too are meant to; they are worse only where they get much less room. Anything else is worse by its px. */
const worse = (now: Found[string], english?: Found[string]) => !english || (now.room !== undefined && english.room !== undefined ? now.room < english.room * 0.75 : now.by > english.by + 2);

async function speak(page: Page, tag: string) {
  await page.evaluate(async (t) => {
    const store = await import(/* @vite-ignore */ '/src/i18n/language-store.ts' as string) as { showLanguage: (tag: string) => Promise<boolean> };
    if (!await store.showLanguage(t)) throw new Error(`${t} was not shown`);
    await document.fonts.ready;
  }, tag);
  await expect(page.locator('html')).toHaveAttribute('lang', tag);
}

/** Every language on this screen; reports what English does not have, or has less of. */
async function measure(page: Page, screen: string, problems: string[]) {
  const [width] = [page.viewportSize()!.width];
  expect(await page.evaluate(() => innerWidth)).toBe(width);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' }); // a size still on its way is not the size
  await speak(page, 'en');
  const english = await cut(page);
  await page.screenshot({ path: `${SHOTS}/${screen}-${width}-en.png` });
  for (const tag of LANGUAGES) {
    await speak(page, tag);
    await page.evaluate(() => new Promise((go) => { requestAnimationFrame(() => requestAnimationFrame(go)); }));
    await expect(page.getByTestId('app-error'), `${screen} in ${tag} shows the app, not the error page`).toHaveCount(0);
    const seen = await cut(page);
    // Pseudo-words are a third longer whatever the place; a translator can choose a shorter one for a field's hint or a tab's name.
    const spared = ([where, what]: [string, string]) => tag === 'en-XA' && (what.startsWith('the hint') || /nav\d>div\d>div\d>a\d$|nav\d>div\d>a\d/.test(where));
    for (const [where, what] of Object.entries(seen).filter(([at, f]) => !spared([at, f.what]))) if (worse(what, english[where])) problems.push(`${screen} ${width} ${tag}: ${what.what} (${where})`);
    await page.screenshot({ path: `${SHOTS}/${screen}-${width}-${tag}.png` });
  }
  await speak(page, 'en');
}

async function open(browser: Browser, path: string, [width, height]: readonly [number, number], user?: TestUser) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US' });
  await context.addInitScript(() => localStorage.setItem('cp_languages_preview', '1'));
  const page = await context.newPage();
  if (user) await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

function report(problems: string[], name: string) {
  fs.writeFileSync(`${SHOTS}/${name}.txt`, `${problems.join('\n')}\n`);
  expect(problems, problems.join('\n')).toEqual([]);
}

let member: TestUser;
let org: TestOrganization;
let code = '';
test.beforeAll(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  member = await createTestUser({ name: 'Overflow Member' });
  org = await createTestOrganization({ name: 'P1945 overflow' });
  await createTestMembership(org.id, member.user.id);
  code = (await ok<{ code: string }>((await signIn(member)).client.rpc('circle_create', {}), 'circle_create')).code;
  await createTestStory(member.user.id, { content: 'We checked it and found the gap.' });
});
test.afterAll(async () => {
  const calls = await admin.from('chat_conversations').select('id').eq('created_by', member.user.id);
  const chats = (calls.data ?? []).map((c) => c.id as string);
  if (chats.length) {
    await admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).in('conversation_id', chats).is('ended_at', null);
    await admin.from('chat_calls').delete().in('conversation_id', chats);
  }
  await admin.from('chat_call_allow').delete().eq('user_id', member.user.id);
  await purgeChatFor([member.user.id], chats);
  await admin.from('chat_conversations').delete().eq('org_id', org.id);
  await admin.from('organization').delete().eq('id', org.id);
  await deleteTestUsers([member.user.id]);
});

test('the check finds a word that does not fit', async ({ browser }) => {
  const page = await open(browser, '/login', WIDTHS[0]);
  await expect(page.getByRole('button').first()).toBeVisible();
  const before = await cut(page);
  // One of every kind, each in a box of its own, and one of each that fits.
  await page.evaluate(() => {
    const plant = (name: string, html: string) => { const box = document.createElement('div'); box.dataset.testid = name; box.style.cssText = 'position:relative;width:200px;height:60px;overflow:visible'; box.innerHTML = html; document.querySelector('#root')!.prepend(box); };
    plant('fits', '<button style="width:190px">Benachrichtigungen</button><input placeholder="Name" style="width:150px">');
    plant('inside', '<button style="width:60px;overflow:hidden;white-space:nowrap">Benachrichtigungen</button>');
    plant('dots', '<p style="width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Benachrichtigungen</p>');
    plant('hint', '<input placeholder="Benachrichtigungen durchsuchen" style="width:60px">');
    plant('touching', '<button style="display:block;width:150px;height:30px">Anruf</button><button style="display:block;width:150px;height:30px;margin-top:-12px">Ende</button>');
    plant('two-lines', '<button style="display:block;width:100px;height:18px;font-size:16px;line-height:24px;padding:0">Anruf jetzt verlassen</button>');
    plant('clamped', '<p style="width:70px;height:20px;overflow:hidden;font-size:16px;line-height:20px">Anruf jetzt verlassen</p>');
    plant('edge', `<button style="position:absolute;left:${innerWidth - 60}px;width:150px">Benachrichtigungen</button>`);
  });
  const after = Object.keys(await cut(page)).filter((k) => !before[k]).map((k) => k.replace(/ (?!height).*?( height)?$/, '$1')).sort();
  expect([...new Set(after)]).toEqual(['clamped height', 'dots', 'edge', 'hint', 'inside', 'page', 'touching', 'two-lines height']);
  await page.context().close();
});

for (const size of WIDTHS) {
  test(`signed out and feed at ${size[0]} px`, async ({ browser }) => {
    test.setTimeout(240_000);
    const problems: string[] = [];
    // `ready` is something only this screen shows once it has loaded: a header, a skeleton or a sign-in page is not enough.
    const look = async (name: string, path: string, ready: (page: Page) => Locator, user?: TestUser) => {
      const page = await open(browser, path, size, user);
      await expect(ready(page).first(), `${name} has loaded`).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await measure(page, name, problems);
      await page.context().close();
    };
    const heading = (page: Page) => page.locator('main h1:visible, h1:visible');
    await Promise.all([
      look('landing', '/', heading), look('about', '/about', heading), look('pricing', '/pricing', heading),
      look('login', '/login', (p) => p.getByRole('heading', { name: 'Welcome Back' })),
      look('sign', '/sign-pledge', (p) => p.locator('#name')),
      look('join', `/m/${code}`, (p) => p.getByRole('button', { name: 'Join as guest' })),
    ]);
    await Promise.all([
      look('feed', '/feed', (p) => p.getByText('We checked it and found the gap.'), member),
      look('points', '/feed?tab=points', (p) => p.getByRole('tab', { name: /Points/, selected: true }), member),
      look('chats', '/chats', (p) => p.getByRole('button', { name: 'Meeting', exact: true }), member),
      look('settings', '/settings', (p) => p.getByTestId('language-select'), member),
    ]);
    report(problems, `pages-${size[0]}`);
  });

  test(`the call at ${size[0]} px`, async ({ browser }) => {
    test.skip(process.env.P1945_CALL !== '1', 'opt-in: spends call-engine minutes (P1945_CALL=1)');
    test.setTimeout(240_000);
    await ok(admin.from('chat_call_allow').upsert({ user_id: member.user.id }), 'allow');
    const problems: string[] = [];
    const page = await open(browser, '/chats', size, member);
    await page.getByRole('button', { name: 'Meeting', exact: true }).click({ timeout: 45_000 });
    await measure(page, 'meeting-start', problems);
    await page.getByRole('button', { name: 'Start an instant meeting' }).click();
    await expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
    await measure(page, 'call', problems);
    await page.getByTestId('call-more').click();
    await measure(page, 'call-more', problems);
    await page.context().close();
    report(problems, `call-${size[0]}`);
  });
}
