/**
 * @file p1794-pricing-plans.test.tsx
 * P1794: the three-plan pricing section. P1894: the paid plan is Premium, priced per host, and the page opens on yearly.
 * Env links are read at import time, so each case stubs them and re-imports the module (same approach as p1087).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';


let mockUser: { id: string } | null = null;
let mockAuthLoading = false;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser, isLoading: mockAuthLoading }) }));
// P1822 D2: a signed-in checkout is created on the server for the logged-in account.
const createCheckoutUrl = vi.fn();
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a), createPortalUrl: async () => null }));

// P1841: the cards read the signed-in person's plan; here it stays unknown (p1841 tests cover the known ones).
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => Promise.resolve(null) }));

let mockSupport = { visible: false, aiEnabled: false, loaded: false };
vi.mock('@/app/hooks/use-support-access', () => ({ useSupportAccess: () => mockSupport }));

const TO_MONTHLY = 'Switch to monthly billing ($119\u00a0/\u00a0month)';
const TO_YEARLY = 'Switch to annual billing ($83\u00a0/\u00a0month)';

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

async function renderPlans({ url = '/pricing' } = {}) {
  vi.resetModules();
  const { PlansSection } = await import('@/app/components/landing/plans-section');
  return render(
    <MemoryRouter initialEntries={[url]}>
      <PlansSection />
      <Address />
    </MemoryRouter>
  );
}

const card = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('div.rounded-2xl') as HTMLElement;
const cta = () => screen.getByTestId('plan-subscription-cta');
const expectBefore = (first: Node, second: Node) =>
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

describe('PlansSection (P1794)', () => {
  beforeEach(() => {
    mockUser = null;
    mockAuthLoading = false;
    mockSupport = { visible: false, aiEnabled: false, loaded: false };
    createCheckoutUrl.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('orders the cards Free, Premium, Guided start, Custom (P1866, P1894)', async () => {
    await renderPlans();
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Free', 'Premium', 'Guided start', 'Custom']);
  });

  it('has exactly one filled primary, Guided start (P1866)', async () => {
    await renderPlans();
    expect(screen.getByTestId('guided-start-cta').className).toContain('bg-blue-600');
    expect(screen.getByTestId('plan-subscription-cta').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('plan-free-cta').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('plan-custom-cta').className).not.toContain('bg-blue-600');
    // The period link never adds a second filled button.
    expect(screen.getByTestId('plan-period-switch').className).not.toContain('bg-blue-600');
  });

  it('defaults to yearly and switches to monthly on click (P1894 D3)', async () => {
    await renderPlans();
    expect(screen.getByText('$83')).toBeInTheDocument();
    expect(screen.getByText('billed annually')).toBeInTheDocument();
    expect(cta().textContent).toBe('Subscribe');
    expect(cta()).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dyearly%26checkout%3D1');
    fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
    expect(screen.getByText('$119')).toBeInTheDocument();
    expect(screen.getByText('billed monthly')).toBeInTheDocument();
    expect(cta().textContent).toBe('Subscribe');
    expect(cta()).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dmonthly%26checkout%3D1');
  });

  it('selects Monthly from ?period=monthly, and offers yearly back (P1894)', async () => {
    await renderPlans({ url: '/pricing?period=monthly' });
    expect(screen.getByText('$119')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: TO_YEARLY }));
    expect(screen.getByText('$83')).toBeInTheDocument();
  });

  it('shows none of the old prices or their lines on either period (P1894)', async () => {
    await renderPlans();
    const old = /2 months free|about \$24|\$29(?!\d)|\$290/;
    expect(document.body.textContent).not.toMatch(old);
    fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
    expect(document.body.textContent).not.toMatch(old);
  });

  it('says how it is billed under each price, before the button (P1894)', async () => {
    await renderPlans();
    const price = () => within(card('Premium')).getByTestId('premium-price');
    expect(price().textContent).toBe(
      '$83 / month billed annually' + TO_MONTHLY,
    );
    expect(cta().textContent).toBe('Subscribe');
    expectBefore(price(), cta());
    fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
    expect(price().textContent).toBe('$119 / month billed monthly' + TO_YEARLY);
    expect(cta().textContent).toBe('Subscribe');
    expectBefore(price(), cta());
    const guided = within(card('Guided start')).getByTestId('guided-start-price');
    expect(guided.textContent).toBe('$600 / month paid upfront for 3 months, then Premium at $119\u00a0/\u00a0month until you cancel');
    expectBefore(guided, screen.getByTestId('guided-start-cta'));
  });

  it.each([
    ['yearly', '/pricing', '$83 / month billed annually', { period: 'year', amount: 99600, currency: 'usd' }],
    ['monthly', '/pricing?period=monthly', '$119 / month billed monthly', { period: 'month', amount: 11900, currency: 'usd' }],
  ])(
    'signed in on %s (P1822 D2, P1894): asks the server for exactly the amount of the price shown, never a Payment Link',
    async (_period, url, price, sent) => {
      mockUser = { id: 'user-id-1234' };
      createCheckoutUrl.mockResolvedValueOnce({ kind: 'failed' });
      await renderPlans({ url });
      expect(screen.getByTestId('premium-price')).toHaveTextContent(price);
      expect(cta()).not.toHaveAttribute('href');
      fireEvent.click(cta());
      expect(createCheckoutUrl).toHaveBeenCalledTimes(1);
      expect(createCheckoutUrl).toHaveBeenCalledWith(sent);
      expect(await screen.findByTestId('plan-checkout-error')).toHaveTextContent("Checkout didn't open");
    },
  );

  it('signed in: the amount sent follows the period switch (P1894)', async () => {
    mockUser = { id: 'user-id-1234' };
    createCheckoutUrl.mockResolvedValue({ kind: 'failed' });
    await renderPlans();
    fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
    fireEvent.click(cta());
    expect(createCheckoutUrl).toHaveBeenCalledTimes(1);
    expect(createCheckoutUrl).toHaveBeenCalledWith({ period: 'month', amount: 11900, currency: 'usd' });
    expect(await screen.findByTestId('plan-checkout-error')).toBeInTheDocument();
  });

  it('switching period while checkout opens does not open the other period (P1894)', async () => {
    mockUser = { id: 'user-id-1234' };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      const url = 'https://checkout.stripe.com/yearly';
      let answer!: (r: { kind: 'url'; url: string }) => void;
      createCheckoutUrl.mockReturnValueOnce(new Promise((r) => { answer = r; }));
      await renderPlans();
      fireEvent.click(cta());
      fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
      await act(async () => answer({ kind: 'url', url }));
      expect(assign).not.toHaveBeenCalled();
      // Control: without the switch, the same answer does open Stripe.
      createCheckoutUrl.mockResolvedValueOnce({ kind: 'url', url });
      await act(async () => { fireEvent.click(cta()); });
      expect(assign).toHaveBeenCalledWith(url);
      // The browser's Back restores the page as it was left: the button works again.
      expect(cta()).toBeDisabled();
      act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
      expect(cta()).toBeEnabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says the price has changed when the server refuses the amount shown (P1894)', async () => {
    mockUser = { id: 'user-id-1234' };
    createCheckoutUrl.mockResolvedValueOnce({ kind: 'price_changed' });
    await renderPlans();
    fireEvent.click(cta());
    const alert = await screen.findByTestId('plan-checkout-price-changed');
    expect(alert.textContent).toBe('The price has changed. Reload the page.');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(within(alert).getByRole('button', { name: 'Reload the page.' })).toBeEnabled();
    expect(screen.queryByTestId('plan-checkout-error')).not.toBeInTheDocument();
    expect(cta()).toBeEnabled();
  });

  it('tells a person who already pays that they are on Premium (P1894)', async () => {
    mockUser = { id: 'user-id-1234' };
    createCheckoutUrl.mockResolvedValueOnce({ kind: 'already_premium' });
    await renderPlans();
    fireEvent.click(cta());
    expect(await screen.findByTestId('plan-already-premium')).toHaveTextContent("You're already on Premium. Manage your subscription");
  });

  it('signed out: links to sign-in that returns to /pricing with the period named (P1894)', async () => {
    await renderPlans();
    expect(cta()).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dyearly%26checkout%3D1');
  });


  it('routes the free and custom CTAs', async () => {
    await renderPlans();
    expect(screen.getByTestId('plan-free-cta')).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Book a 15-min call' })).toHaveAttribute('href', '/intro');
  });

  it('shows a signed-in person no Free button: they already have Free (P1866)', async () => {
    mockUser = { id: 'user-id-1234' };
    await renderPlans();
    expect(screen.queryByTestId('plan-free-cta')).not.toBeInTheDocument();
  });


  it('shows the thank-you line only with ?subscribed=1', async () => {
    const { unmount } = await renderPlans({ url: '/pricing?subscribed=1' });
    fireEvent.click(screen.getByRole('button', { name: 'Manage or cancel your subscription' }));
    // Opened by our server (P1894 D14); when it cannot, Stripe's own sign-in is offered.
    expect((await screen.findByRole('link', { name: 'Open it with your email' })).getAttribute('href')).toMatch(/^https:\/\/billing\.stripe\.com\/p\/login\//);
    expect(screen.getByTestId('pricing-subscribed')).toHaveAttribute('role', 'status');
    unmount();
    await renderPlans();
    expect(screen.queryByTestId('pricing-subscribed')).not.toBeInTheDocument();
  });

  it('switching writes ?period=monthly, and back ?period=yearly (P1894)', async () => {
    await renderPlans();
    const address = () => screen.getByTestId('address').textContent;
    expect(address()).toBe('/pricing');
    fireEvent.click(screen.getByRole('button', { name: TO_MONTHLY }));
    expect(address()).toBe('/pricing?period=monthly');
    expect(cta()).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dmonthly%26checkout%3D1');
    fireEvent.click(screen.getByRole('button', { name: TO_YEARLY }));
    expect(address()).toBe('/pricing?period=yearly');
    expect(cta()).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dyearly%26checkout%3D1');
  });
  it('lists the same rows on Free and Premium, marking what Free lacks (P1894)', async () => {
    await renderPlans();
    expect(screen.getAllByText('Group calls')).toHaveLength(2);
    expect(screen.getAllByText('Priority support')).toHaveLength(2);
    // Free lacks group calls, breakout rooms, video recording and priority support; Premium has every row.
    expect(screen.getAllByText('(not included)', { exact: false })).toHaveLength(4);
    // Breakout rooms split a group call, so they stand right after it (P1908).
    const [free, premium] = screen.getAllByTestId('plan-includes').map((card) => [...card.querySelectorAll('li')].map((li) => li.textContent));
    for (const rows of [free, premium]) {
      const calls = rows.findIndex((r) => r?.startsWith('Group calls'));
      expect(calls).toBeGreaterThanOrEqual(0);
      expect(rows[calls + 1]).toMatch(/^Breakout rooms/);
    }
    expect(free).toContain('Breakout rooms (not included)');
    expect(premium).toContain('Breakout rooms');
    expect(screen.getByText('up to 45 min')).toBeTruthy();
    expect(screen.getByText('up to 14 people')).toBeTruthy();
    expect(screen.getByText('5 hours')).toBeTruthy();
    expect(screen.getByText('30 hours')).toBeTruthy();
    expect(screen.getByText('500/mo')).toBeTruthy();
  });

  it('shows the transcription footnote and the VAT note once, below the plans', async () => {
    await renderPlans();
    expect(screen.getAllByText(/Only the host's hours are used/)).toHaveLength(1);
    expect(screen.getAllByText(/Prices exclude VAT/)).toHaveLength(1);
    expect(screen.getAllByText('(see note below the plans)', { exact: false })).toHaveLength(2);
  });

  it('asks by email when signed out', async () => {
    await renderPlans();
    expect(screen.getByRole('link', { name: 'Ask us' })).toHaveAttribute(
      'href',
      'mailto:support@claritypledge.com?subject=Pricing%20question'
    );
  });

  it('asks in Support when the signed-in person can see it', async () => {
    mockUser = { id: 'user-id-1234' };
    mockSupport = { visible: true, aiEnabled: true, loaded: true };
    await renderPlans();
    expect(screen.getByRole('link', { name: 'Ask us' })).toHaveAttribute('href', '/support');
  });

  it('offers no link until a signed-in person\'s access is known', async () => {
    mockUser = { id: 'user-id-1234' };
    await renderPlans();
    expect(screen.queryByRole('link', { name: 'Ask us' })).toBeNull();
  });

  it('asks by email when the signed-in person cannot see Support', async () => {
    mockUser = { id: 'user-id-1234' };
    mockSupport = { visible: false, aiEnabled: false, loaded: true };
    await renderPlans();
    expect(screen.getByRole('link', { name: 'Ask us' }).getAttribute('href')).toMatch(/^mailto:/);
  });

  it('offers no link while the session is still loading', async () => {
    mockAuthLoading = true;
    await renderPlans();
    expect(screen.queryByRole('link', { name: 'Ask us' })).toBeNull();
    expect(screen.getByTestId('pricing-questions')).toHaveTextContent('Ask us');
  });
});
