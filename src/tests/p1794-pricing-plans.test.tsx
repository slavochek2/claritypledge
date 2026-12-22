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
let mockAuthLoading = false;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser, isLoading: mockAuthLoading }) }));
// P1822 D2: a signed-in checkout is created on the server for the logged-in account.
const createCheckoutUrl = vi.fn();
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: (...a: unknown[]) => createCheckoutUrl(...a) }));

// P1841: the cards read the signed-in person's plan; here it stays unknown (p1841 tests cover the known ones).
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => Promise.resolve(null) }));

let mockSupport = { visible: false, aiEnabled: false, loaded: false };
vi.mock('@/app/hooks/use-support-access', () => ({ useSupportAccess: () => mockSupport }));

const MONTHLY = 'https://buy.stripe.com/test_monthly123';
const YEARLY = 'https://buy.stripe.com/test_yearly123';
const GUIDED = 'https://buy.stripe.com/test_guided123';

async function renderPlans({ monthly = MONTHLY, yearly = YEARLY, guided = GUIDED, url = '/pricing' } = {}) {
  vi.stubEnv('VITE_STRIPE_SUBSCRIPTION_MONTHLY_URL', monthly);
  vi.stubEnv('VITE_STRIPE_SUBSCRIPTION_YEARLY_URL', yearly);
  vi.stubEnv('VITE_STRIPE_GUIDED_START_URL', guided);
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
    mockAuthLoading = false;
    mockSupport = { visible: false, aiEnabled: false, loaded: false };
    captureMessage.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('orders the cards Free, Guided start, Premium, Custom (P1866)', async () => {
    await renderPlans();
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Free', 'Guided start', 'Premium', 'Custom']);
  });

  it('has exactly one filled primary, Guided start (P1866)', async () => {
    await renderPlans();
    expect(screen.getByTestId('guided-start-cta').className).toContain('bg-blue-600');
    expect(screen.getByTestId('plan-subscription-cta').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('plan-free-cta').className).not.toContain('bg-blue-600');
    expect(screen.getByTestId('plan-custom-cta').className).not.toContain('bg-blue-600');
    // The yearly link never adds a second filled button.
    expect(screen.getByTestId('plan-period-switch').className).not.toContain('bg-blue-600');
  });

  it('defaults to monthly and switches to yearly on click', async () => {
    await renderPlans();
    expect(screen.getByText('$29')).toBeInTheDocument();
    expect(screen.getByText('/month')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'or $290 a year, 2 months free' }));
    expect(screen.getByText('$290')).toBeInTheDocument();
    expect(screen.getByTestId('plan-subscription-cta')).toHaveTextContent('Subscribe for $290/year');
    expect(screen.getByTestId('plan-subscription-cta')).toHaveAttribute(
      'href',
      '/login?redirect=%2Fpricing%3Fperiod%3Dyearly'
    );
  });

  it('selects Yearly from ?period=yearly, and offers monthly back', async () => {
    await renderPlans({ url: '/pricing?period=yearly' });
    expect(screen.getByText('$290')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'or $29 a month' }));
    expect(screen.getByText('$29')).toBeInTheDocument();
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
    expect(screen.getByTestId('plan-subscription-cta')).toHaveTextContent('Checkout temporarily unavailable');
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
    expect(screen.getByRole('link', { name: 'Book a 15-min call' })).toHaveAttribute('href', '/intro');
  });

  it('shows a signed-in person no Free button: they already have Free (P1866)', async () => {
    mockUser = { id: 'user-id-1234' };
    await renderPlans();
    expect(screen.queryByTestId('plan-free-cta')).not.toBeInTheDocument();
  });

  it('fails loud and alerts when the Guided start link is blank (P1866)', async () => {
    await renderPlans({ guided: '' });
    expect(screen.getByTestId('guided-start-cta')).toHaveTextContent('Checkout temporarily unavailable');
    expect(screen.getByTestId('guided-start-cta')).toHaveAttribute('aria-disabled', 'true');
    expect(captureMessage).toHaveBeenCalledWith(
      'P1866: Guided start payment link unset/invalid on /pricing',
      expect.objectContaining({ level: 'error' })
    );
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
    fireEvent.click(screen.getByRole('button', { name: 'or $290 a year, 2 months free' }));
    expect(screen.getByText('$290')).toBeInTheDocument();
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
    expect(screen.getAllByText('Priority support')).toHaveLength(2);
    // Free lacks group calls, video recording and priority support; Premium has every row.
    expect(screen.getAllByText('(not included)', { exact: false })).toHaveLength(3);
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
