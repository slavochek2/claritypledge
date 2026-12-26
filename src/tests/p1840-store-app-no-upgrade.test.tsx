// P1840, P1899: the Android store app shows no upgrade button, and no upgrade wording but the one approved line; browsers
// keep both and never show that line. A new file that
// links to a payment page or uses the upgrade label must carry the store-app check (P1738 D7, D20).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const store = vi.hoisted(() => ({ inApp: false }));
vi.mock('@/lib/store-app', async (orig) => ({ ...(await orig<typeof import('@/lib/store-app')>()), isStoreApp: () => store.inApp }));
const fetchCallPlanState = vi.fn();
const FREE_USED_UP = { plan: 'free', enforced: true, mirror_used: 50, mirror_limit: 50, mirror_unlimited: false };
vi.mock('@/app/data/plan-service', () => ({ fetchCallPlanState: (...a: unknown[]) => fetchCallPlanState(...a), fetchMyPlan: () => Promise.resolve(FREE_USED_UP) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'a' } }) }));
vi.mock('@/app/pages/chat/mirror-state', () => ({
  useMirror: () => ({ statusFor: () => 'plan_limit', requestReply: vi.fn() }),
}));

import { CallPlanBanner } from '@/app/components/calls/CallPlanBanner';
import { STORE_APP_PLAN_LINE } from '../../supabase/functions/_shared/store-app-plan-line';
import { MirrorReplyState } from '@/app/pages/chat/MirrorReplyState';

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

async function showCall(graced: boolean, ending: boolean, isHost = true) {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  fetchCallPlanState.mockResolvedValue({
    is_host: isHost, host_limited: true,
    ends_at: ending ? at(540_000) : null,
    grace: graced ? [{ user_id: 'b', name: 'Ben', until: at(300_000) }] : [],
  });
  wrap(<CallPlanBanner conversationId="conv" userId={isHost ? 'a' : 'b'} active />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

const SURFACES: { name: string; show: () => Promise<void> | void; appText: string; browserText: string }[] = [
  {
    name: 'call line about the third person', show: () => showCall(true, false),
    appText: 'The call will end for Ben in 5:00.',
    browserText: 'To keep them in group calls, upgrade to Premium.',
  },
  {
    name: 'call length line', show: () => showCall(false, true),
    appText: 'This call ends in 9:00.',
    browserText: 'This call ends in 9:00.',
  },
  {
    name: 'Mirror monthly limit', show: async () => { await act(async () => { wrap(<MirrorReplyState messageId="m1" name="Mirror" />); }); },
    appText: "You've used this month's Mirror messages.",
    browserText: "You've used this month's Mirror messages.",
  },
];

beforeEach(() => { vi.useFakeTimers(); fetchCallPlanState.mockReset(); });
afterEach(() => { vi.useRealTimers(); store.inApp = false; });

/** The countdown's clock is an element of its own (P1892), so a line is found by the whole text of its paragraph. */
const says = (text: string) => (_: string, el: Element | null) => el?.tagName === 'P' && el.textContent === text;

describe('the call lines together, and the third person\'s own line', () => {
  it('host with both lines: no link or upgrade wording in the app, one button in a browser', async () => {
    store.inApp = true;
    await showCall(true, true);
    expect(screen.getByTestId('call-plan-banner').textContent).toBe(`This call ends in 9:00. Free calls end after 45\u00a0minutes.The call will end for Ben in 5:00. ${STORE_APP_PLAN_LINE}`);
    expect(screen.queryAllByRole('link')).toEqual([]);
    cleanup();
    store.inApp = false;
    await showCall(true, true);
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
  it('the third person sees only when their time ends', async () => {
    store.inApp = true;
    await showCall(true, false, false);
    expect(screen.getByTestId('call-plan-banner').textContent).toBe("Your time in this call ends in 5:00. The host's free plan allows one-on-one calls.");
    expect(screen.queryAllByRole('link')).toEqual([]);
  });
});

describe.each(SURFACES)('$name', ({ show, appText, browserText }) => {
  it('store app: says the limit and the approved line once, with no link and no other upgrade wording', async () => {
    store.inApp = true;
    await show();
    expect(screen.getByText(says(appText))).toBeTruthy();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(screen.getAllByText(STORE_APP_PLAN_LINE)).toHaveLength(1);
    expect(document.body.textContent!.replace(STORE_APP_PLAN_LINE, '')).not.toMatch(/upgrad|premium|pricing|website/i);
  });
  it('browser: with the Upgrade to Premium button (P1894)', async () => {
    await show();
    expect(screen.getByText(says(browserText))).toBeTruthy();
    expect(screen.queryByText(STORE_APP_PLAN_LINE)).toBeNull();
    expect(screen.getByRole('link', { name: 'Upgrade to Premium' }).getAttribute('href')).toBe('/pricing?period=yearly');
  });
});

/*
 * Guard. Every source file that leads to a payment (a pricing, offers or donate path, a Stripe address, the checkout
 * call, the upgrade button's parts, the menu data that holds Pricing, or words like "upgrade to") must call isStoreApp(), or be listed with its reason.
 * It reads files, so it cannot tell whether a file that already has the check also covers a second link added there.
 */
const PAYMENT = new RegExp([
  String.raw`['"\x60](https?://[^'"\x60\s]*)?/(pricing|offers|program|donate)(?![\w-])`,
  String.raw`['"\x60]/(subscribe|upgrade|checkout)(?![\w-])`,
  String.raw`(buy|billing|checkout)\.stripe\.com`,
  String.raw`\b(UPGRADE_LABEL|upgradeHref|PRICING_PATHS|PUBLIC_NAV_GROUPS|PlansSection|OffersSection|CUSTOMER_PORTAL_URL)\b`,
  String.raw`data/checkout-service`,
  String.raw`(?<![\w-])[Uu]pgrade(?![\w-])`,
  String.raw`\b([Gg]et|[Gg]o|[Tt]ry|[Bb]uy|[Ss]ubscribe to) Premium\b`,
].join('|'));
const CHECK = /\bisStoreApp\(\)/;
const NO_CHECK_NEEDED: Record<string, string> = {
  'src/App.tsx': 'route table only; each payment page checks for the app itself',
  'src/app/components/calls/breakout/BreakoutPanel.tsx': 'names the plan refusal; shows it with UpgradePrompt, which checks',
  'src/app/components/calls/breakout/breakout-copy.ts': 'the plan line and refusal names, links nowhere; shown by UpgradePrompt, which checks',
  'src/app/components/calls/room/CallMoreSheet.tsx': 'passes the plan answer to BreakoutPanel, links nowhere',
  'src/app/data/call-breakouts.ts': 'names the plan refusal the server sent, links nowhere',
  'src/lib/calls/host-controls.ts': 'reads the plan answer the server sent, links nowhere',
  'src/app/components/landing/checkout-cta.tsx': 'buy button used only by the plans on the guarded pricing page',
  'src/app/components/landing/manage-subscription.tsx': 'subscription page button used only by the plans on the guarded pricing page',
  'src/app/components/landing/plans-config.ts': 'addresses only; shown by PlansSection on the guarded pricing page',
  'src/app/components/landing/plans-section.tsx': 'shown only by PricingPage, which checks',
  'src/app/components/plans/upgrade-prompt-model.ts': 'label and address only; shown by UpgradePrompt, which checks',
  'src/app/components/layout/nav-links.ts': 'menu and path data only; every menu is drawn by NavigationMenuItems, which checks',
  'src/app/components/layout/simple-navigation.tsx': 'compares the current path, links nowhere',
  'src/app/components/layout/app-shell/shell-nav.ts': 'works out which menu items to leave out and compares the current path, links nowhere',
  'src/app/routes/landing-redirects.ts': 'redirects into the guarded pricing page',
  'src/app/pages/TreePage.tsx': 'index of design pages; names the upgrade prompt test page',
  'src/auth/redirect-allowlist.ts': 'paths allowed after sign-in, not links',
  'src/lib/donate-links.ts': 'addresses only; used by the donate page, which checks',
  'src/lib/stripe-links.ts': 'checks an address, links nowhere',
};

// The compiler removes the comments, so '/donate/*' inside a string never hides the code after it.
const stripComments = (code: string) => ts.transpileModule(code, {
  fileName: 'x.tsx',
  compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
}).outputText;
const paysWithoutCheck = (code: string) => {
  if (!PAYMENT.test(code)) return false;
  const c = stripComments(code);
  return PAYMENT.test(c) && !CHECK.test(c);
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return p === join(process.cwd(), 'src/tests') ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('a payment link outside the store-app check', () => {
  const unchecked = sourceFiles(join(process.cwd(), 'src'))
    .filter((p) => paysWithoutCheck(readFileSync(p, 'utf8')))
    .map((p) => relative(process.cwd(), p));

  it('exists only in the listed files, and the list has no stale entry', () => {
    expect(unchecked.sort()).toEqual(Object.keys(NO_CHECK_NEEDED).sort());
  });

  it.each([
    'src/app/components/plans/upgrade-prompt.tsx',
    'src/app/components/calls/call-plan-banner-model.ts',
    'src/app/pages/pricing-page.tsx',
    'src/app/components/layout/navigation-menu-items.tsx',
  ])('is caught when %s loses its check', (file) => {
    const code = readFileSync(join(process.cwd(), file), 'utf8');
    expect(paysWithoutCheck(code)).toBe(false);
    expect(paysWithoutCheck(code.replaceAll('isStoreApp()', 'false'))).toBe(true);
  });

  it.each([
    `<Link to="/pricing">Plans</Link>`,
    `<Link to='/pricing?period=yearly'>Plans</Link>`,
    'navigate(`/pricing`)',
    `<a href="https://claritypledge.com/pricing">Plans</a>`,
    `<a href="https://buy.stripe.com/abc">Pay</a>`,
    `<Link to="/donate/15">Give</Link>`,
    `<p>Upgrade to Premium</p>`,
    `<p>Get Premium</p>`,
    `<Button>Upgrade</Button>`,
    `const r = '/donate/*';\nconst a = <Link to="/pricing">Plans</Link>; /* note */`,
    `PUBLIC_NAV_GROUPS.map((g) => g.label)`,
    `// isStoreApp() is checked elsewhere\n<Link to="/pricing">Plans</Link>`,
  ])('is caught in a new file: %s', (code) => {
    expect(paysWithoutCheck(code)).toBe(true);
  });

  it('lets a checked link and an unrelated path through', () => {
    expect(paysWithoutCheck(`isStoreApp() ? null : <Link to="/pricing">Plans</Link>`)).toBe(false);
    expect(paysWithoutCheck(`<Link to="/events">Events</Link>`)).toBe(false);
  });
});
