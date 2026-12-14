/**
 * @file p1794-pricing-plans.test.tsx
 * P1794: the three-plan pricing section. Env links are read at import time, so each case
 * stubs them and re-imports the module (same approach as p1087).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const captureMessage = vi.fn();
vi.mock('@sentry/react', () => ({ captureMessage: (...a: unknown[]) => captureMessage(...a) }));

let mockUser: { id: string } | null = null;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
// P1822 D2: a signed-in checkout is created on the server for the logged-in account.
const createCheckoutUrl = vi.fn();
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a) }));

// P1841: the cards read the signed-in person's plan; here it stays unknown (p1841 tests cover the known ones).
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => Promise.resolve(null) }));

const MONTHLY = 'https://buy.stripe.com/test_monthly123';
const YEARLY = 'https://buy.stripe.com/test_yearly123';

async function renderPlans({ monthly = MONTHLY, yearly = YEARLY, url = '/pricing' } = {}) {
  vi.stubEnv('VITE_STRIPE_SUBSCRIPTION_MONTHLY_URL', monthly);
  vi.stubEnv('VITE_STRIPE_SUBSCRIPTION_YEARLY_URL', yearly);
  vi.resetModules();
  const { PlansSection } = await import('@/app/components/landing/plans-section');
  return render(
    <MemoryRouter initialEntries={[url]}>
      <PlansSection />
    </MemoryRouter>
  );
}

describe('PlansSection (P1794)', () => {
  beforeEach(() => {
    mockUser = null;
    captureMessage.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('orders the cards Free, Premium, Custom', async () => {
    await renderPlans();
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Free', 'Premium', 'Custom']);
  });

  it('has exactly one filled primary, the subscription CTA', async () => {
    await renderPlans();
    expect(screen.getByTestId('plan-subscription-cta').className).toContain('bg-blue-600');
    expect(screen.getByTestId('plan-free-cta').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('plan-custom-cta').className).not.toContain('bg-blue-600');
    // The period toggle never adds a second filled button, in either state.
    for (const name of [/^Monthly/, /^Yearly/]) {
      expect(screen.getByRole('button', { name }).className).not.toContain('bg-blue-600');
    }
  });

  it('defaults to monthly and switches to yearly on click', async () => {
    await renderPlans();
    expect(screen.getByText('$29')).toBeInTheDocument();
    expect(screen.getByText('/month')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Yearly/ }));
    expect(screen.getByText('$290')).toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toHaveTextContent('Subscribe for $290/year');
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute(
      'href',
      '/login?redirect=%2Fpricing%3Fperiod%3Dyearly'
    );
  });

  it('selects Yearly from ?period=yearly', async () => {
    await renderPlans({ url: '/pricing?period=yearly' });
    expect(screen.getByRole('button', { name: /^Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('signed in (P1822 D2): opens a server-created checkout for the logged-in account, never a Payment Link', async () => {
    mockUser = { id: 'user-id-1234' };
    createCheckoutUrl.mockResolvedValueOnce({ kind: 'failed' });
    await renderPlans();
    const cta = screen.getByTestId('plan-subscription-cta');
    expect(cta).not.toHaveAttribute('href');
    fireEvent.click(cta);
    expect(createCheckoutUrl).toHaveBeenCalledWith('month');
    expect(await screen.findByTestId('plan-checkout-error')).toHaveTextContent("Checkout didn't open");
  });

  it('signed out: links to sign-in that returns to /pricing', async () => {
    await renderPlans();
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute('href', '/login?redirect=%2Fpricing');
  });

  it('fails loud and alerts when a link is blank', async () => {
    await renderPlans({ monthly: '' });
    expect(screen.getByText('Checkout temporarily unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: /subscribe for/i })).not.toBeInTheDocument();
    expect(captureMessage).toHaveBeenCalledWith(
      'P1794: Stripe subscription payment link unset/invalid on /pricing',
      expect.objectContaining({ level: 'error' })
    );
  });

  it('does not alert when both links are valid', async () => {
    await renderPlans();
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('routes the free and custom CTAs', async () => {
    await renderPlans();
    expect(screen.getByTestId('plan-free-cta')).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Book 15 minutes' })).toHaveAttribute('href', '/intro');
  });

  it('sends a signed-in person to /chats from the free CTA', async () => {
    mockUser = { id: 'user-id-1234' };
    await renderPlans();
    expect(screen.getByTestId('plan-free-cta')).toHaveAttribute('href', '/chats');
  });

  it('shows the thank-you line only with ?subscribed=1', async () => {
    const { unmount } = await renderPlans({ url: '/pricing?subscribed=1' });
    expect(screen.getByRole('link', { name: 'Manage or cancel your subscription' }).getAttribute('href')).toMatch(/^https:\/\/billing\.stripe\.com\/p\/login\//);
    expect(screen.getByTestId('pricing-subscribed')).toHaveAttribute('role', 'status');
    unmount();
    await renderPlans();
    expect(screen.queryByTestId('pricing-subscribed')).not.toBeInTheDocument();
  });
  it('rejects a scheme-confused link and fails loud', async () => {
    await renderPlans({ monthly: 'javascript://buy.stripe.com/x' });
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute('aria-disabled', 'true');
    expect(captureMessage).toHaveBeenCalled();
  });

  it('signed in on yearly (P1822 D2): asks the server for the yearly checkout', async () => {
    mockUser = { id: 'user-id-1234' };
    createCheckoutUrl.mockResolvedValueOnce({ kind: 'failed' });
    await renderPlans({ url: '/pricing?period=yearly' });
    fireEvent.click(screen.getByTestId('plan-subscription-cta'));
    expect(createCheckoutUrl).toHaveBeenCalledWith('year');
  });

  it('keeps the chosen period in the URL', async () => {
    await renderPlans();
    fireEvent.click(screen.getByRole('button', { name: /^Yearly/ }));
    expect(screen.getByRole('button', { name: /^Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('plan-subscription-cta').getAttribute('href')).toContain(encodeURIComponent('/pricing?period=yearly'));
  });
  it('rejects a Stripe link with no slug', async () => {
    await renderPlans({ monthly: 'https://buy.stripe.com/' });
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute('aria-disabled', 'true');
  });
  it('accepts a pasted link with a hyphen or trailing slash', async () => {
    await renderPlans({ monthly: 'https://buy.stripe.com/test-monthly_1/' });
    expect(screen.getByTestId('plan-subscription-cta')).not.toHaveAttribute('aria-disabled');
  });
  it('lists the same rows on Free and Premium, marking what Free lacks', async () => {
    await renderPlans();
    expect(screen.getAllByText('Group calls')).toHaveLength(2);
    // Free lacks group calls and video recording; Premium has every row.
    expect(screen.getAllByText('(not included)', { exact: false })).toHaveLength(2);
    expect(screen.getByText('up to 45 min')).toBeTruthy();
    expect(screen.getByText('up to 30 people')).toBeTruthy();
    expect(screen.getByText('500/mo')).toBeTruthy();
  });

  it('shows the transcription footnote and the VAT note once, below the plans', async () => {
    await renderPlans();
    expect(screen.getAllByText(/counted per microphone/)).toHaveLength(1);
    expect(screen.getAllByText(/Prices exclude VAT/)).toHaveLength(1);
    expect(screen.getAllByText('(see note below the plans)', { exact: false })).toHaveLength(2);
  });
});
