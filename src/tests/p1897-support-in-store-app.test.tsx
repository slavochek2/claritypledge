/** P1897 Part A: inside the Android store app Support never says how to buy a plan; a browser is unchanged. */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ store: false, invoke: vi.fn() }));
vi.mock('@/lib/store-app', () => ({ isStoreApp: () => h.store }));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: h.invoke } } }));

import { GUIDED_START, SUBSCRIPTION_PLAN } from '@/app/components/landing/plans-config';
import { SupportSays } from '@/app/components/support/support-messages';
import { askSupport } from '@/app/data/support';
import { buildSupportRequest, cleanAnswer, parseSupportAnswer, SUPPORT_RULES } from '../../supabase/functions/_shared/support-agent';
import { SUPPORT_GUIDE } from '../../supabase/functions/_shared/support-guide.generated';
import { appGuide, speaksOfPlans, STORE_APP_PLAN_LINE } from '../../supabase/functions/_shared/support-store-app';

const APP = { question: 'Hi', inApp: true };
const EARLIER = "Plans can't be bought in the app. You can manage your plan on our website."; // still in saved chats
const LINE = "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.";
const reply = (answer: string, links: string[] = []) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answer, links, offer_team: true }) }] } }] });
const BUYING = [
  'To buy it, open the plans page and press "Work with the founder".', 'Group calls need Premium.', 'Um Guided start zu kaufen, öffne die Seite.',
  'You can upgrade any time.', 'It costs $29 a month.', 'Buy a plan on our website.', 'Manage your subscription there.',
  'You need a paid plan. Get one on our website.', 'Open our website in Chrome and choose a paid plan there.',
  'Switch to a paid plan on the website to host group calls.', 'Open the page with the plans and pay by card.',
  'Du brauchst einen kostenpflichtigen Tarif. Kaufe ihn auf unserer Website.', 'Чтобы купить платный тариф, откройте наш сайт в браузере.',
  'Compra un plan de pago en nuestra web.',
  'You can buy it at claritypledge.com/pricing.', 'You can buy plans online.', 'Sign up for a paid plan.', 'You can buy a subscription there.', 'Subscribe to a plan online.', 'Plans start at $29.',
  'You can see the plans on our website.', 'Visit our website to buy it.', 'Go to claritypledge.com to purchase it.', 'Upgrade to a paid plan there.', 'The paid tier is bought on our website.', 'On our website you can see the paid tiers.',
];
const ORDINARY = ['Open a chat and press "Call".', 'Group calls depend on the host\'s plan.', 'Plan the meeting first.', 'Get buy-in from the team.', 'The host needs a paid plan.',
  'Ask your co-founder to explain the pricing decision back to you.', 'People buy into this when they try it once.',
  'Upgrade your browser, then allow the microphone.', 'You can subscribe to the event in your calendar.',
  'Ask what the purchase was for, and explain the plan back.', 'Write down why you disagree about the subscription price of your product.',
  'Pick a time and write the plan in the agenda.', 'Never compromise on clarity when you plan a meeting.', 'Make a comprehensive plan.', 'Upgrade your OS and try again.', 'Your Chrome is old. Upgrade, then try the call again.', 'Share the agenda and the plan on the site before the call.', 'Upgrade to the newest Chrome.', 'You can sign up online for the next event.',
  'Pregunta para qué es la compra y explica el plan en tus propias palabras.', 'Get the pledge text on our site.', 'You can plan your meetings on our site.', 'Share the plan on our website before the call.',
  'Every participant needs to sign up to plan a call.', 'Check if your browser needs an upgrade.', 'Subscribe to the event on our website.', 'Sign up on our website for the next event.',
  'Read the notes and see the plans the host shared.', 'In order to check the plan, ask them to explain it.', 'Change your plan together if the numbers are low.',
  'Erkläre den Plan in eigenen Worten zurück.', 'Choose one plan with your team and check it.', 'To cancel, open the event and press "Can\'t make it".',
];

beforeEach(() => { h.store = false; h.invoke.mockReset().mockResolvedValue({ data: { state: 'done' }, error: null }); });
afterEach(cleanup);

it('the approved words, exactly, and they pass their own check', () => {
  expect(STORE_APP_PLAN_LINE).toBe(LINE);
  expect(speaksOfPlans(LINE)).toBe(false);
});

describe('the server', () => {
  it.each(BUYING)('in the app replaces: %s', (s) => {
    expect(parseSupportAnswer(reply(s), APP)).toMatchObject({ ok: true, text: LINE, links: [], offerTeam: true });
  });
  it.each(ORDINARY)('in the app keeps: %s', (s) => expect(parseSupportAnswer(reply(s, ['prepare']), APP)).toMatchObject({ text: s, links: ['prepare'] }));
  it('in the app the link to the plans alone is enough, and other links stay', () => {
    expect(parseSupportAnswer(reply('Alles steht hier.', ['pricing', 'prepare']), APP)).toMatchObject({ text: LINE, links: ['prepare'] });
  });
  it.each(['How much is Premium?', 'How do I buy Guided start?', 'Where can I upgrade?', 'How do I cancel my plan?', 'Can I upgrade my plan?', 'Can I buy at claritypledge.com?', 'Is it $29 a month?'])('in the app the question alone is enough, whatever the model says: %s', (question) => {
    expect(parseSupportAnswer(reply('Sure, here is how.'), { question, inApp: true })).toMatchObject({ text: LINE });
  });
  it.each(['How do I upgrade my browser?', 'How do I upgrade my iPhone?', 'How do I stop the subscription emails?', 'How do I export my subscription list from the calendar?', 'We disagree about our pricing.', 'My co-founder wants to buy a subscription tool and I do not. Help?'])('in the app an ordinary question keeps its answer: %s', (question) => {
    expect(parseSupportAnswer(reply('Sure, here is how.'), { question, inApp: true })).toMatchObject({ text: 'Sure, here is how.' });
  });
  it('in the app a question about money already paid always offers the team', () => {
    const plain = { candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'x', links: [], offer_team: false, about_plans: true }) }] } }] };
    expect(parseSupportAnswer(plain, { question: 'I was overcharged', inApp: true })).toMatchObject({ text: LINE, offerTeam: true });
    expect(parseSupportAnswer(plain, { question: 'Was I refunded?', inApp: true })).toMatchObject({ offerTeam: true });
    expect(parseSupportAnswer(plain, { question: 'I think I was billed twice', inApp: true })).toMatchObject({ offerTeam: true });
    expect(parseSupportAnswer(plain, APP)).toMatchObject({ offerTeam: false });
  });
  it('in the app the model can flag an answer the words do not show, and only there', () => {
    const flagged = { candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'Hier geht es.', links: [], offer_team: false, about_plans: true }) }] } }] };
    expect(parseSupportAnswer(flagged, APP)).toMatchObject({ text: LINE });
    expect(parseSupportAnswer(flagged, { question: 'How do I buy Guided start?' })).toMatchObject({ text: 'Hier geht es.' });
    const schema = (inApp: boolean) => JSON.stringify(buildSupportRequest({ question: 'Hi', name: null, history: [], inApp }).generationConfig);
    expect(schema(true)).toContain('about_plans');
    expect(schema(false)).not.toContain('about_plans');
  });
  it('nothing the app guide says would itself be replaced', () => {
    const lines = (g: string) => g.split(/\n|(?<=[.?!]) /).filter((s) => speaksOfPlans(s));
    expect(lines(SUPPORT_GUIDE).length).toBeGreaterThan(3);
    expect(lines(appGuide(SUPPORT_GUIDE))).toEqual([]);
    expect(appGuide(SUPPORT_GUIDE)).not.toMatch(/\bPricing\b/);
  });
  it.each([LINE, EARLIER])('a browser question does not carry the line the app was given: %s', (line) => {
    const history = [{ role: 'agent' as const, body: line }, { role: 'member' as const, body: 'kept' }];
    const text = buildSupportRequest({ question: 'Hi', name: null, history }).contents[0]!.parts[0]!.text;
    expect(text).not.toContain("bought in the app");
    expect(text).toContain('kept');
  });
  it('in a browser the answer and its link are untouched', () => {
    expect(parseSupportAnswer(reply(BUYING[0]!, ['pricing']))).toMatchObject({ text: BUYING[0], links: ['pricing'] });
  });
  it('in the app the model sees no plan by name, no way to buy and no earlier answer about it', () => {
    const run = { question: 'Hi', name: 'Ann', history: [{ role: 'agent' as const, body: BUYING[0]! }, { role: 'member' as const, body: 'earlier question' }] };
    const app = buildSupportRequest({ ...run, inApp: true });
    const guide = app.systemInstruction.parts[0]!.text.split('\nGUIDE\n')[1]!;
    for (const word of [SUBSCRIPTION_PLAN.name, GUIDED_START.name, 'Work with the founder', '[pricing]', 'pricing:']) {
      expect(SUPPORT_GUIDE).toContain(word); // the full guide has it, so its absence below means something
      expect(guide).not.toContain(word);
    }
    expect(app.contents[0]!.parts[0]!.text).not.toContain('Work with the founder');
    expect(app.contents[0]!.parts[0]!.text).toContain('earlier question');
    expect(guide.length).toBeGreaterThan(SUPPORT_GUIDE.length * 0.85);
    const web = buildSupportRequest(run);
    expect(web.systemInstruction.parts[0]!.text).toBe(`${SUPPORT_RULES}\n\nGUIDE\n${SUPPORT_GUIDE}`);
    expect(web.contents[0]!.parts[0]!.text).toContain('Work with the founder');
  });
  it('a renamed plan fails here until the check knows its name', () => {
    for (const name of [SUBSCRIPTION_PLAN.name, GUIDED_START.name]) expect(speaksOfPlans(`Try ${name} now`)).toBe(true);
    expect(appGuide('A call needs Premium.')).toBe('A call needs a paid plan.');
  });
});

describe('the page', () => {
  const show = (body: string, links: string[] = []) => render(<MemoryRouter><SupportSays body={body} links={links} /></MemoryRouter>);
  it.each(BUYING)('store app: an old answer reads as the approved line: %s', (s) => {
    h.store = true;
    show(cleanAnswer(s)); // as it was saved, and no link to give it away
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.queryByText(s)).toBeNull();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });
  it.each([EARLIER, LINE])('store app: a saved plan line reads as the current one, with nothing to tap (P1899): %s', (s) => {
    h.store = true;
    show(s);
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });
  it('store app keeps other answers, a browser keeps all', () => {
    h.store = true;
    show(ORDINARY[0]!);
    expect(screen.getByText(ORDINARY[0]!)).toBeTruthy();
    cleanup();
    h.store = false;
    show(BUYING[0]!, ['pricing']);
    expect(screen.getByText(BUYING[0]!)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the plans' })).toBeTruthy();
  });
  it('tells the server only when it is the app', async () => {
    await askSupport('c', 'Hi');
    expect(h.invoke).toHaveBeenLastCalledWith('support-agent', { body: { ask: { client_id: 'c', text: 'Hi' } } });
    h.store = true;
    await askSupport('c', 'Hi');
    expect(h.invoke).toHaveBeenLastCalledWith('support-agent', { body: { ask: { client_id: 'c', text: 'Hi' }, in_app: true } });
  });
});
