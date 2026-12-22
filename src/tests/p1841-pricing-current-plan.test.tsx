/**
 * @file p1841-pricing-current-plan.test.tsx
 * P1841: who each plan is for, and which plan the signed-in person has. The buy button may only disappear for a
 * confirmed Premium answer.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';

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
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a) }));
const fetchMyPlan = vi.fn();
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => fetchMyPlan() }));

import { PlansSection } from '@/app/components/landing/plans-section';
import { PricingPage } from '@/app/pages/pricing-page';

const tree = (url = '/pricing') => (
  <MemoryRouter initialEntries={[url]}>
    <PlansSection />
  </MemoryRouter>
);
const card = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('.rounded-2xl') as HTMLElement;
const NOTE = 'Cancel any time. Your guests join free, up to 30.';

beforeEach(() => {
  mockUser = null;
  for (const mock of [captureException, track, createCheckoutUrl, fetchMyPlan]) mock.mockReset();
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
    expect(screen.getByText('Make sure everyone is understood the way they mean it. Start with the founder as your guide, then carry on by yourself.')).toBeInTheDocument();
  });

  it('says who each plan is for (P1866 wording)', () => {
    render(tree());
    expect(within(card('Free')).getByText('For short one-on-one calls')).toBeInTheDocument();
    expect(within(card('Premium')).getByText('Keep going after Guided start')).toBeInTheDocument();
    expect(within(card('Custom')).getByText('For companies training whole teams')).toBeInTheDocument();
  });

  it('shows the monthly equivalent on Yearly only', () => {
    render(tree());
    expect(screen.queryByText('about $24 a month')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'or $290 a year, 2 months free' }));
    expect(within(card('Premium')).getByText('about $24 a month')).toBeInTheDocument();
  });

  it('mentions cancelling once, under Subscribe, and explains the Mirror on both cards', () => {
    render(tree());
    expect(within(card('Premium')).getByText(NOTE)).toBeInTheDocument();
    expect(screen.getAllByText(/cancel/i)).toHaveLength(1);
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

  it('Premium: marks Premium and swaps Subscribe for a blue-bordered Manage subscription', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'premium' });
    render(tree());
    const manage = await screen.findByTestId('plan-manage-cta');
    expect(manage).toHaveTextContent('Manage subscription');
    expect(manage.getAttribute('href')).toMatch(/^https:\/\/billing\.stripe\.com\//);
    expect(manage.className).not.toContain('bg-blue-600');
    expect(screen.queryByTestId('plan-subscription-cta')).not.toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(within(card('Premium')).getByText('Your plan')).toBeInTheDocument();
    expect(screen.getAllByText('Your plan')).toHaveLength(1);
    fireEvent.click(manage);
    expect(track).toHaveBeenCalledWith('offers_cta_clicked', { tier: 'subscription', destination: 'portal', placement: 'plans' });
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
    expect(createCheckoutUrl).toHaveBeenCalledWith('month');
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
