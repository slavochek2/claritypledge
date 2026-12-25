/**
 * @file p1866-guided-start.test.tsx
 * P1866: /pricing shows Free, Premium, then Guided start, so the price grows (P1894); Custom is a strip below.
 * Guided start sells through our own checkout (P1894), shows the money-back guarantee as a badge, and holds the only filled button.
 * A signed-in person sees "Your plan" on Free and no button there.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';

const track = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
let mockUser: { id: string } | null = null;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
const createCheckoutUrl = vi.fn();
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a) }));
const fetchMyPlan = vi.fn();
const fetchBilling = vi.fn();
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => fetchMyPlan(), fetchBilling: (id: string) => fetchBilling(id) }));

import { PricingPage } from '@/app/pages/pricing-page';
import tos from '@/app/content/tos.md?raw';

const show = (url = '/pricing') =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[url]}>
        <PricingPage />
      </MemoryRouter>
    </HelmetProvider>,
  );
const filled = () =>
  [...document.querySelectorAll('a, button')].filter((el) => /(^|\s)bg-blue-600(\s|$)/.test(el.className));
const card = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('div.rounded-2xl') as HTMLElement;

beforeEach(() => {
  mockUser = null;
  track.mockReset();
  createCheckoutUrl.mockReset();
  fetchMyPlan.mockReset();
  fetchBilling.mockReset();
  fetchBilling.mockResolvedValue(null);
});

describe('P1866 Guided start on /pricing', () => {
  it('orders the plans Free, Premium, Guided start, with Custom below (P1894)', () => {
    show();
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Free', 'Premium', 'Guided start', 'Custom']);
  });

  it('shows the approved copy, with the guarantee as a badge (P1894 wording)', () => {
    show();
    const guided = within(card('Guided start'));
    expect(guided.getByText('Make it normal in your team to admit “I don’t understand”')).toBeInTheDocument();
    expect(guided.getByTestId('guided-start-price').textContent).toBe(
      '$600 / month paid upfront for 3 months, then Premium at $119\u00a0/\u00a0month until you cancel',
    );
    // P1894 D4, D12: what is paid now and what follows are equally readable, not grey.
    expect(guided.getByTestId('guided-start-then').parentElement).toBe(guided.getByText('paid upfront for 3 months,').parentElement);
    expect(guided.getByTestId('guided-start-price').querySelectorAll('.text-muted-foreground')).toHaveLength(1);
    // The * has its own spoken hint, so screen readers do not read out the star.
    expect(guided.getByText(/^100% money-back guarantee/)).toHaveTextContent('100% money-back guarantee** (conditions below the plans)');
    // The long note runs full width under the row, not inside the label column.
    expect(guided.getByText(/^For you and your team/).tagName).toBe('P');
    // Premium is said once above the rows, not listed as a feature (P1894).
    const includes = guided.getByText('Premium for you included');
    const rows = card('Guided start').querySelector('ul')!;
    expect(includes.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...rows.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Coaching sessions6 x 60 minFor you and your team (up to 6 people). Spread them over the 3 months as you like.',
      'All course material',
      'Questions by text between sessions',
    ]);
    // P1894: the hours note comes first, marked *; the guarantee's conditions are **.
    expect(screen.getByText('** Full refund if you ask before your second session, within 3 months of purchase.')).toBeInTheDocument();
    expect(screen.getByText(/^\* Only the host's hours are used\. Transcription is included\./)).toBeInTheDocument();
    // P1878: no group training, no fixed rhythm.
    expect(card('Guided start').textContent).not.toMatch(/Group training|every two weeks/);
    expect(within(card('Premium')).getByText('For hosts of group meetings')).toBeInTheDocument();
  });

  it('lists Custom simply, without "Everything in Premium" (P1894)', () => {
    show();
    const custom = screen.getByTestId('plan-custom');
    expect([...custom.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Training',
      'Coaching',
      'Custom features and integrations',
      'Certification',
    ]);
    expect(custom.textContent).not.toMatch(/Everything in Premium/);
  });

  it('signed out: the button leads through sign-in to its own checkout, is tracked, and is the only filled button', () => {
    show('/pricing?period=monthly');
    const cta = screen.getByRole('link', { name: 'Work with the founder' });
    expect(cta).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dmonthly%26checkout%3Dguided_start');
    expect(filled()).toEqual([cta]);
    fireEvent.click(cta);
    expect(track).toHaveBeenCalledWith('offers_cta_clicked', { tier: 'guided_start', destination: 'sign-in', placement: 'plans' });
  });

  it('signed in on Free: asks for Guided start at the amounts shown, $600 for each of 3 months and $119 a month after', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    createCheckoutUrl.mockResolvedValue({ kind: 'price_changed' });
    show();
    await screen.findByText('Your plan');
    fireEvent.click(screen.getByRole('button', { name: 'Work with the founder' }));
    expect(createCheckoutUrl.mock.calls).toEqual([[{ plan: 'guided_start', period: 'year', amount: 3 * 600 * 100, currency: 'usd', then: 11900 }]]);
    expect(track).toHaveBeenCalledWith('offers_cta_clicked', { tier: 'guided_start', destination: 'stripe', placement: 'plans' });
    // The answer shows on the card that was pressed.
    expect(await within(card('Guided start')).findByTestId('plan-checkout-price-changed')).toBeInTheDocument();
  });

  it('back from sign-in: opens Guided start once, never Premium', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    createCheckoutUrl.mockResolvedValue({ kind: 'failed' });
    show('/pricing?period=yearly&checkout=guided_start');
    expect(await within(card('Guided start')).findByTestId('plan-checkout-error')).toBeInTheDocument();
    expect(createCheckoutUrl.mock.calls).toEqual([[{ plan: 'guided_start', period: 'year', amount: 180000, currency: 'usd', then: 11900 }]]);
  });

  it('shows no discount or code on the page', () => {
    show();
    expect(document.body.textContent).not.toMatch(/promo|discount|coupon|% off/i);
    expect(document.querySelector('s, del, .line-through')).toBeNull();
  });

  it('thanks a Guided start buyer coming back from Stripe', () => {
    show('/pricing?subscribed=1&plan=guided_start');
    expect(screen.getByTestId('pricing-subscribed')).toHaveTextContent(
      'Thank you for starting Guided start. The founder will email you to book your first session.',
    );
  });
});

describe('P1866 signed-in Free card', () => {
  it('shows "Your plan" on Free and no button there', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    show();
    const free = within(card('Free'));
    expect(await free.findByText('Your plan')).toBeInTheDocument();
    expect(free.queryByRole('link')).toBeNull();
    expect(free.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Open chats')).toBeNull();
  });

  it('keeps "Start free" for a visitor who is not signed in', () => {
    show();
    expect(within(card('Free')).getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/signup');
  });

  it('Guided start stays the only filled button for a person on Free', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    show();
    await screen.findByText('Your plan');
    expect(filled()).toEqual([screen.getByRole('button', { name: 'Work with the founder' })]);
  });
});

describe('P1894 D12: after buying', () => {
  const buyer = (plan: string, guided: unknown = null) => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan });
    fetchBilling.mockResolvedValue(guided);
  };
  const buyButtons = () => [screen.queryByTestId('guided-start-cta'), screen.queryByTestId('plan-subscription-cta')];

  it.each([
    [true, 'monthly', 'Premium is included until March 24, 2027, then $119\u00a0/\u00a0month'],
    [true, 'yearly', 'Premium is included until March 24, 2027, then $83\u00a0/\u00a0month, billed annually'],
    [false, 'monthly', 'Premium is included until March 24, 2027. It then ends.'],
  ])('Guided start is "Your plan", with its end (continues: %s, %s), and nothing can be bought again', async (continues, period, line) => {
    buyer('premium', { until: '2027-03-24T11:00:00Z', continues, guided: true, period });
    show();
    // Under the price, where the visitor reads what follows.
    await screen.findByTestId('guided-start-until');
    expect(within(screen.getByTestId('guided-start-price')).getByTestId('guided-start-until').textContent).toBe(line);
    expect(within(card('Guided start')).getByText('Your plan')).toBeInTheDocument();
    expect(within(card('Guided start')).getByTestId('plan-manage-cta')).toBeInTheDocument();
    expect(within(card('Premium')).getByTestId('premium-in-guided-start')).toHaveTextContent('Included in your Guided start');
    expect(screen.getAllByText('Your plan')).toHaveLength(1);
    expect(buyButtons()).toEqual([null, null]);
    expect(screen.queryByTestId('guided-start-then')).toBeNull();
  });

  it.each([
    ['monthly', true, '$119 / month billed monthlyRenews January 24, 2027'],
    ['yearly', true, '$83 / month billed annuallyRenews January 24, 2027'],
    ['yearly', false, '$83 / month billed annuallyEnds January 24, 2027'],
  ])('a Premium subscriber (%s, continues: %s) sees the price they pay and the day, whatever the address says', async (period, continues, text) => {
    buyer('premium', { until: '2027-01-24T11:00:00Z', continues, guided: false, period });
    show('/pricing?period=yearly');
    await screen.findByTestId('premium-renews');
    expect(screen.getByTestId('premium-price').textContent).toBe(text);
    expect(screen.queryByTestId('plan-period-switch')).toBeNull();
    expect(within(card('Premium')).getByText('Your plan')).toBeInTheDocument();
    expect(screen.queryByTestId('guided-start-until')).toBeNull();
  });

  it('someone on Premium writes to us instead of paying for Premium twice', async () => {
    buyer('premium');
    show();
    expect(await screen.findByTestId('guided-start-ask')).toHaveAttribute('href', expect.stringMatching(/^mailto:.*Guided%20start$/));
    expect(within(card('Premium')).getByText('Your plan')).toBeInTheDocument();
    expect(buyButtons()).toEqual([null, null]);
  });

  it('does not call Premium "Your plan" before it knows whether it is part of Guided start', async () => {
    buyer('premium');
    let answer: (v: unknown) => void = () => {};
    fetchBilling.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    show();
    await vi.waitFor(() => expect(fetchBilling).toHaveBeenCalledWith('user-id-1234'));
    expect(screen.queryByText('Your plan')).toBeNull();
    await act(async () => answer({ until: '2027-03-24T11:00:00Z', continues: true, guided: true, period: 'monthly' }));
    expect(within(card('Guided start')).getByText('Your plan')).toBeInTheDocument();
  });

  it('when that read fails, Premium is still shown as the plan', async () => {
    buyer('premium');
    fetchBilling.mockRejectedValue(new Error('down'));
    show();
    expect(await within(card('Premium')).findByText('Your plan')).toBeInTheDocument();
  });

  it('a member refused by the server is told to ask us, not to manage their subscription', async () => {
    buyer('free');
    createCheckoutUrl.mockResolvedValue({ kind: 'already_premium' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Work with the founder' }));
    expect(await screen.findByRole('link', { name: 'Ask us to add Guided start' })).toHaveAttribute('href', expect.stringMatching(/^mailto:/));
  });

  it('just paid: no buy button while the plan is being confirmed, then the plan appears by itself', async () => {
    vi.useFakeTimers();
    try {
      buyer('free', { until: '2027-03-24T11:00:00Z', continues: true, guided: true, period: 'monthly' });
      show('/pricing?subscribed=1&plan=guided_start&period=yearly');
      await act(() => vi.advanceTimersByTimeAsync(4_100));
      expect(buyButtons()).toEqual([null, null]);
      expect(screen.getAllByTestId('plan-setting-up')).toHaveLength(2);
      fetchMyPlan.mockResolvedValue({ plan: 'premium' });
      await act(() => vi.advanceTimersByTimeAsync(2_100));
      expect(screen.getByTestId('guided-start-until')).toBeInTheDocument();
      expect(screen.queryByTestId('plan-setting-up')).toBeNull();
      const reads = fetchMyPlan.mock.calls.length;
      for (let i = 0; i < 10; i++) await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(fetchMyPlan.mock.calls.length).toBe(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a plan that is late: the page stops asking after half a minute, says so, and still sells nothing twice', async () => {
    vi.useFakeTimers();
    try {
      buyer('free');
      show('/pricing?subscribed=1&period=yearly');
      // In steps: React schedules each next read only after it has rendered the last one.
      for (let i = 0; i < 20; i++) await act(() => vi.advanceTimersByTimeAsync(2_000));
      expect(fetchMyPlan).toHaveBeenCalledTimes(16);
      expect(buyButtons()).toEqual([null, null]);
      expect(screen.getAllByText('Your payment is still being confirmed. Reload the page in a few minutes.')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('P1866 Terms', () => {
  it('give a full refund before the second session and within three months (P1878), and mention no free session', () => {
    const text = tos.replace(/\s+/g, ' ');
    expect(text).toContain(
      'For Guided start, the six sessions can be used within three months of purchase. If it is not for you, you can ask for a full refund any time before your second session and within three months of purchase. A refund also ends the Premium plan included with Guided start. Guided start includes Premium for three months from the day of purchase. After that, Premium continues at $119 a month, plus VAT where it applies, until you cancel. If you cancel before the three months end, you are not charged for Premium.',
    );
    expect(text).not.toMatch(/free session before you pay/);
    // P1878: the Guided start paragraph names neither the old two-week window nor personal sessions.
    const start = text.indexOf('For Guided start');
    const end = text.indexOf('Premium is a subscription');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const guided = text.slice(start, end);
    expect(guided).not.toMatch(/two weeks|personal sessions/);
  });
});

describe('P1894 Terms for Premium', () => {
  it('name the price, both rhythms, VAT, renewal, cancelling and refunds, with the amounts the page charges', async () => {
    const { SUBSCRIPTION_PLAN } = await import('@/app/components/landing/plans-config');
    const text = tos.replace(/\s+/g, ' ');
    const terms = text.slice(text.indexOf('Premium is a subscription'), text.indexOf('Nothing here limits'));
    const usd = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`;
    const { yearly, monthly } = SUBSCRIPTION_PLAN.prices;
    expect(terms).toContain(`${yearly.amount} a month when paid yearly, charged as ${usd(yearly.cents)} once a year, or ${usd(monthly.cents)} when paid monthly`);
    for (const part of ['priced per host', 'plus VAT', 'renews', 'cancel any time', 'refund']) expect(terms).toContain(part);
  });
});

describe('P1878 regression', () => {
  it('no source file under src/ still sells Group training', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== 'tests') walk(path);
        } else if (/\.(tsx?|md|json|html)$/.test(name) && /group training/i.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    walk(join(process.cwd(), 'src'));
    expect(hits).toEqual([]);
  });
});
