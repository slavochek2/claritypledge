/**
 * @file p1841-pricing-current-plan.test.tsx
 * P1841: who each plan is for, and which plan the signed-in person has. The buy button may only disappear for a
 * confirmed Premium answer (P1894 renamed the plan; its stored value stays 'premium').
 */
import { StrictMode } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, useLocation } from 'react-router-dom';

const captureException = vi.fn();
vi.mock('@sentry/react', () => ({
  captureMessage: vi.fn(),
  captureException: (...a: unknown[]) => captureException(...a),
}));
const track = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));
let mockUser: { id: string } | null = null;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
const createCheckoutUrl = vi.fn();
const createPortalUrl = vi.fn();
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a), createPortalUrl: () => createPortalUrl() }));
const fetchMyPlan = vi.fn();
const fetchBilling = vi.fn();
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => fetchMyPlan(), fetchBilling: (id: string) => fetchBilling(id) }));

import { PlansSection } from '@/app/components/landing/plans-section';
import { PricingPage } from '@/app/pages/pricing-page';

const tree = (url = '/pricing') => (
  <MemoryRouter initialEntries={[url]}>
    <PlansSection />
  </MemoryRouter>
);
const card = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('.rounded-2xl') as HTMLElement;

beforeEach(() => {
  mockUser = null;
  for (const mock of [captureException, track, createCheckoutUrl, fetchMyPlan, fetchBilling]) mock.mockReset();
  fetchBilling.mockResolvedValue(null);
});

describe('P1841 copy', () => {
  it('has the approved headline and subline', () => {
    render(
      <HelmetProvider>
        <MemoryRouter>
          <PricingPage />
        </MemoryRouter>
      </HelmetProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("Keep your high-stakes meetings from getting stuck");
    expect(screen.getByText('Reveal gaps in understanding before they turn into rework, mistakes or mistrust.')).toBeInTheDocument();
  });

  it('says who each plan is for (P1894 D5 wording)', () => {
    render(tree());
    expect(within(card('Free')).getByText('Try it in your next one-on-one')).toBeInTheDocument();
    expect(within(card('Guided start')).getByText('Make it normal in your team to admit “I don’t understand”')).toBeInTheDocument();
    expect(within(card('Premium')).getByText('For hosts of group meetings')).toBeInTheDocument();
    expect(within(card('Custom')).getByText('For companies training whole teams')).toBeInTheDocument();
  });

  it('says VAT once, below the cards, not on them (P1894)', () => {
    render(tree());
    for (const name of ['Free', 'Guided start', 'Premium']) expect(card(name).textContent).not.toMatch(/VAT|\$996 a year|\$1,800/i);
    expect(screen.getAllByText(/Prices exclude VAT/)).toHaveLength(1);
  });

  it('names cancelling only where Premium starts to cost later (P1894 D12), and explains the Mirror on both cards', () => {
    render(tree());
    expect(screen.getAllByText(/cancel/i)).toEqual([within(card('Guided start')).getByTestId('guided-start-then')]);
    expect(screen.getAllByText('an AI that helps you put your thinking into words')).toHaveLength(2);
  });
});

describe('P1841 current plan', () => {
  it('signed out: never reads the plan and marks nothing', () => {
    render(tree());
    expect(fetchMyPlan).not.toHaveBeenCalled();
    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-free-cta')).toHaveTextContent('Start free');
  });

  it("Premium member (stored 'premium', P1894): marks Premium and swaps Subscribe for a blue-bordered Manage subscription", async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'premium' });
    render(tree());
    const manage = await screen.findByTestId('plan-manage-cta');
    expect(manage).toHaveTextContent('Manage subscription');
    expect(manage.className).not.toContain('bg-blue-600');
    expect(screen.queryByTestId('plan-subscription-cta')).not.toBeInTheDocument();
    expect(within(card('Premium')).getByText('Your plan')).toBeInTheDocument();
    expect(screen.getAllByText('Your plan')).toHaveLength(1);
    fireEvent.click(manage);
    expect(track).toHaveBeenCalledWith('offers_cta_clicked', { tier: 'subscription', destination: 'portal', placement: 'plans' });
  });

  it('Manage subscription opens the person\'s own page without asking for an email; Stripe\'s sign-in is only the way out (P1894 D14)', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'premium' });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      render(tree());
      const manage = await screen.findByTestId('plan-manage-cta');
      createPortalUrl.mockResolvedValueOnce(null);
      fireEvent.click(manage);
      expect(manage).toBeDisabled();
      const error = await screen.findByTestId('plan-manage-error');
      expect(within(error).getByRole('link').getAttribute('href')).toMatch(/^https:\/\/billing\.stripe\.com\/p\/login\//);
      expect(assign).not.toHaveBeenCalled();
      createPortalUrl.mockResolvedValueOnce('https://billing.stripe.com/p/session/x');
      fireEvent.click(manage);
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/x'));
      expect(screen.queryByTestId('plan-manage-error')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('an answer that comes after they left the page opens nothing', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'premium' });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      let answer: (url: string) => void = () => {};
      createPortalUrl.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      const { unmount } = render(tree());
      fireEvent.click(await screen.findByTestId('plan-manage-cta'));
      unmount();
      await act(async () => answer('https://billing.stripe.com/p/session/x'));
      expect(assign).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Free: marks Free, and Subscribe still opens checkout', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    createCheckoutUrl.mockResolvedValue({ kind: 'failed' });
    render(tree());
    await screen.findByText('Your plan');
    expect(within(card('Free')).getByText('Your plan')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-free-cta')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('plan-subscription-cta'));
    // P1894: the page opens on yearly, and checkout is told the amount shown.
    expect(createCheckoutUrl).toHaveBeenCalledWith({ period: 'year', amount: 99600, currency: 'usd' });
    expect(await screen.findByTestId('plan-checkout-error')).toBeInTheDocument();
  });

  it('while loading: marks nothing and keeps Subscribe', () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockReturnValue(new Promise(() => {}));
    render(tree());
    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toBeEnabled();
    expect(screen.queryByTestId('plan-free-cta')).not.toBeInTheDocument();
  });

  it('when the read fails: marks nothing, keeps Subscribe, and reports it', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockRejectedValue(new Error('down'));
    render(tree());
    await vi.waitFor(() => expect(captureException).toHaveBeenCalled());
    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toBeEnabled();
  });

  it('never shows one account the plan of the account before it', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValueOnce({ plan: 'premium' });
    const { rerender } = render(tree());
    await screen.findByTestId('plan-manage-cta');
    mockUser = { id: 'user-id-5678' };
    fetchMyPlan.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => rerender(tree()));
    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toBeInTheDocument();
  });
});

describe('P1894: back from sign-in, checkout opens without a second click', () => {
  const Address = () => <output data-testid="address">{useLocation().search}</output>;
  const back = (url: string) => (
    <StrictMode>
      <MemoryRouter initialEntries={[url]}>
        <PlansSection />
        <Address />
      </MemoryRouter>
    </StrictMode>
  );

  it.each([
    ['yearly', { period: 'year', amount: 99600, currency: 'usd' }],
    ['monthly', { period: 'month', amount: 11900, currency: 'usd' }],
  ])('%s: opens once, and refresh or Back does not open it again', async (period, shown) => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    createCheckoutUrl.mockResolvedValue({ kind: 'failed' });
    render(back(`/pricing?period=${period}&checkout=1`));
    expect(await screen.findByTestId('plan-checkout-error')).toBeInTheDocument();
    expect(createCheckoutUrl.mock.calls).toEqual([[shown]]);
    expect(screen.getByTestId('address')).toHaveTextContent(`?period=${period}`);
    expect(screen.getByTestId('address').textContent).not.toContain('checkout');
    expect(screen.getByTestId('plan-subscription-cta')).toBeEnabled();
  });

  it('signed out, or without the mark, nothing opens by itself', async () => {
    const { unmount } = render(back('/pricing?period=yearly&checkout=1'));
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute('href');
    unmount();
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    render(back('/pricing?period=yearly'));
    await screen.findByText('Your plan');
    expect(createCheckoutUrl).not.toHaveBeenCalled();
  });

  it('someone already on Premium is not sent to pay', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'premium' });
    createCheckoutUrl.mockResolvedValue({ kind: 'already_premium' });
    render(back('/pricing?period=yearly&checkout=1'));
    expect(await screen.findByTestId('plan-manage-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-checkout-error')).not.toBeInTheDocument();
  });
});
