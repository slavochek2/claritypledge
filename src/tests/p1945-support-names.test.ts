/** P1945 Part C: Support names the buttons as the member's app shows them. English members' requests do not change. */
import { readFileSync } from 'node:fs';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { describe, expect, it, vi } from 'vitest';
import { estimateTokens } from '../../supabase/functions/_shared/mirror-agent';
import { buildSupportRequest, MAX_IN_TOKENS, MAX_NAMES_TOKENS, requestTokens } from '../../supabase/functions/_shared/support-agent';
import { SUPPORT_GUIDE } from '../../supabase/functions/_shared/support-guide.generated';
import { appGuide } from '../../supabase/functions/_shared/support-store-app';
import { supportNames } from '../../supabase/functions/_shared/support-names';
import { SUPPORT_NAMES } from '../../supabase/functions/_shared/support-names.generated';
// @ts-expect-error plain .mjs without types
import { GENERATED, guideNames, readGuide, supportNamesFile } from '../../scripts/i18n/support-names.mjs';
import { readTranslations } from '../../scripts/i18n/catalogs.ts';

const mocked = vi.hoisted(() => ({ names: {} as Record<string, Record<string, string>> }));
vi.mock('../../supabase/functions/_shared/support-names.generated', async (original) => {
  const real = (await original<{ SUPPORT_NAMES: Record<string, Record<string, string>> }>()).SUPPORT_NAMES;
  return { SUPPORT_NAMES: new Proxy(real, {
    get: (t, k) => mocked.names[k as string] ?? t[k as string],
    getOwnPropertyDescriptor: (t, k) => (k in mocked.names ? { configurable: true, enumerable: true, writable: true, value: mocked.names[k as string] } : Object.getOwnPropertyDescriptor(t, k)),
  }) };
});

const run = { question: 'Hi', name: 'Ann', history: [] };
const told = (over: object) => buildSupportRequest({ ...run, ...over }).systemInstruction.parts[0]!.text;

describe('the list of names', () => {
  it('is what the catalogs and the guide give now (else: npm run i18n:push)', () => {
    expect(readFileSync(GENERATED, 'utf8')).toBe(supportNamesFile(readGuide(), readTranslations));
  });
  it('holds the buttons of the guide, and nothing the store-app filter matches', () => {
    const names = guideNames(readGuide());
    expect(names).toEqual(expect.arrayContaining(['Chats', 'Seal & Send', 'Start recording', 'Save Changes', 'Send letter']));
    expect(names).not.toContain('Work with the founder');
    expect(guideNames('open the "Pricing page", press "Pay by card" or "Upgrade", then "Leave".')).toEqual(expect.arrayContaining(['Leave']));
    expect(guideNames('open the "Pricing page", press "Pay by card" or "Upgrade".')).not.toEqual(expect.arrayContaining(['Pricing page']));
    expect(guideNames('press "Pay by card" or "Upgrade".').some((n: string) => /pay|upgrade/i.test(n))).toBe(false);
  });
  it('takes over what is translated, also for a button that ends in an arrow', () => {
    const made = supportNamesFile('press "Send letter", "Leave" or "Not a button"', (tag: string) => (tag === 'de'
      ? { [generateMessageId('Send letter →')]: 'Brief senden →', [generateMessageId('Leave')]: 'Verlassen', [generateMessageId('Chats')]: 'Chats' } : {}));
    expect(new Function(`return ${made.slice(made.indexOf('= {') + 2)}`)()).toEqual({ de: { Leave: 'Verlassen', 'Send letter': 'Brief senden' } });
  });
  it('no language says more than its room', () => {
    for (const tag of Object.keys(SUPPORT_NAMES)) expect(estimateTokens(supportNames(tag, SUPPORT_GUIDE)!), tag).toBeLessThanOrEqual(MAX_NAMES_TOKENS);
  });
});

describe('what Support is told', () => {
  it('names the Pricing page in English, and not at all to the store app, whose guide has none', () => {
    expect(supportNames('de', SUPPORT_GUIDE)).toContain('"Pricing"');
    expect(supportNames('de', appGuide(SUPPORT_GUIDE))).not.toMatch(/pricing|plans/i);
  });

  const de = { de: { 'Save Changes': 'Änderungen speichern', 'Not in the guide': 'x' } };
  it('names the buttons that are in the guide it is given', () => {
    const text = supportNames('de', SUPPORT_GUIDE, de)!;
    expect(text).toContain('their app is in German');
    expect(text).toContain('Save Changes = Änderungen speichern');
    expect(text).not.toContain('Not in the guide');
  });
  it.each([[null], [undefined], ['en'], ['ru'], ['constructor']])('says nothing for %s', (language) => {
    expect(supportNames(language, SUPPORT_GUIDE, de)).toBeNull();
  });
  it('an English member gets the same request as before, another one gets the names', () => {
    mocked.names = de;
    expect(told({ language: 'en' })).toBe(told({}));
    expect(told({ language: null })).toBe(told({}));
    expect(told({ language: 'de' })).toContain('Save Changes = Änderungen speichern');
  });
  it('the rules of the store app stay last, so they win', () => {
    mocked.names = de;
    const text = told({ language: 'de', inApp: true });
    expect(text.indexOf('These rules come before the ones above')).toBeGreaterThan(text.indexOf('Save Changes = '));
  });
  it('the names push no chat out, and a longest question still fits', () => {
    mocked.names = { th: Object.fromEntries(guideNames(SUPPORT_GUIDE).map((n: string) => [n, 'ก'.repeat(n.length)])) };
    const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'member' as const : 'agent' as const, body: 'ก'.repeat(500) }));
    const chat = (language: string | null, question = 'Hi') => buildSupportRequest({ ...run, history, question, language }).contents[0]!.parts[0]!.text;
    expect(chat('th')).toBe(chat(null));
    expect(chat('th', 'ก'.repeat(2000))).toBe(chat(null, 'ก'.repeat(2000)));
    expect(requestTokens(buildSupportRequest({ ...run, language: 'th' }))).toBeLessThanOrEqual(MAX_IN_TOKENS + MAX_NAMES_TOKENS);
  });
});
