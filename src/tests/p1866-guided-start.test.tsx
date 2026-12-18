/**
 * @file p1866-guided-start.test.tsx
 * P1866: /pricing shows Free, Guided start in the middle, then Premium; Custom is a strip below.
 * Guided start sells directly through Stripe, shows the money-back guarantee as a badge, and holds the only filled button.
 * A signed-in person sees "Your plan" on Free and no button there.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';

const track = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
let mockUser: { id: string } | null = null;
vi.mock('@/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('@/app/data/checkout-service', () => ({ createCheckoutUrl: vi.fn() }));
const fetchMyPlan = vi.fn();
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => fetchMyPlan() }));

const LINK = 'https://buy.stripe.com/test_guided';
const config = vi.hoisted(() => ({ url: 'https://buy.stripe.com/test_guided' }));
vi.mock('@/app/components/landing/plans-config', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/app/components/landing/plans-config')>();
  return {
    ...real,
    get GUIDED_START_URL() {
      return config.url;
    },
  };
});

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
  config.url = LINK;
  track.mockReset();
  fetchMyPlan.mockReset();
});

describe('P1866 Guided start on /pricing', () => {
  it('orders the plans Free, Guided start, Premium, with Custom below', () => {
    show();
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual(['Free', 'Guided start', 'Premium', 'Custom']);
  });

  it('shows the approved copy, with the guarantee as a badge', () => {
    show();
    const guided = within(card('Guided start'));
    expect(guided.getByText('For leaders of high-stakes meetings')).toBeInTheDocument();
    expect(guided.getByTestId('guided-start-price')).toHaveTextContent('$1,200 for 3 months');
    // The † has its own spoken hint, so screen readers do not read out "dagger".
    expect(guided.getByText(/^100% money-back guarantee/)).toHaveTextContent('100% money-back guarantee† (conditions below the plans)');
    // The long note runs full width under the row, not inside the label column.
    expect(guided.getByText(/^For you and your team/).tagName).toBe('P');
    // Premium is said once above the rows, not listed as a feature.
    const includes = guided.getByText('Everything in Premium included');
    const rows = card('Guided start').querySelector('ul')!;
    expect(includes.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...rows.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      "Sessions with the founder6 x 60 minFor you and your team (up to 6 people), to use within 3 months. Make checking understanding your team's habit: get past the awkward start, and see why it pays off for each of you and for the team.",
      'All course materialto read before and after',
      'Questions by text between sessions',
    ]);
    // P1881: the guarantee's conditions sit in a † note under the plans; the * transcription note stays.
    expect(screen.getByText('† Full refund if you ask before your second session, within 3 months of purchase.')).toBeInTheDocument();
    expect(screen.getByText(/^\* Transcription is counted per microphone/)).toBeInTheDocument();
    // P1878: no group training, no fixed rhythm.
    expect(card('Guided start').textContent).not.toMatch(/Group training|every two weeks/);
    expect(within(card('Premium')).getByText('Keep going after Guided start')).toBeInTheDocument();
    expect(within(card('Premium')).getByText('Cancel any time. Your guests join free, up to 30.')).toBeInTheDocument();
  });

  it('lists Custom simply, without "Everything in Premium"', () => {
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

  it('the button goes to Stripe checkout, is tracked, and is the only filled button', () => {
    show();
    const cta = screen.getByRole('link', { name: 'Work with the founder' });
    expect(cta).toHaveAttribute('href', LINK);
    expect(filled()).toEqual([cta]);
    fireEvent.click(cta);
    expect(track).toHaveBeenCalledWith('offers_cta_clicked', {
      tier: 'guided_start',
      destination: 'stripe',
      placement: 'plans',
    });
  });

  it('carries a signed-in buyer\'s id to Stripe', async () => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan: 'free' });
    show();
    await screen.findByText('Your plan');
    expect(screen.getByRole('link', { name: 'Work with the founder' })).toHaveAttribute(
      'href',
      `${LINK}?client_reference_id=user-id-1234`,
    );
  });

  it('says checkout is unavailable when the link is not set, instead of a dead link', () => {
    config.url = '';
    show();
    expect(screen.queryByRole('link', { name: 'Work with the founder' })).toBeNull();
    expect(screen.getByTestId('guided-start-cta')).toHaveTextContent('Checkout temporarily unavailable');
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

  it.each(['free', 'premium'])('Guided start stays the only filled button for a person on %s', async (plan) => {
    mockUser = { id: 'user-id-1234' };
    fetchMyPlan.mockResolvedValue({ plan });
    show();
    await screen.findByText('Your plan');
    expect(filled()).toEqual([screen.getByRole('link', { name: 'Work with the founder' })]);
  });
});

describe('P1866 Terms', () => {
  it('give a full refund before the second session and within three months (P1878), and mention no free session', () => {
    const text = tos.replace(/\s+/g, ' ');
    expect(text).toContain(
      'For Guided start, the six sessions can be used within three months of purchase. If it is not for you, you can ask for a full refund any time before your second session and within three months of purchase. A refund also ends the Premium included with Guided start.',
    );
    expect(text).not.toMatch(/free session before you pay/);
    // P1878: the Guided start paragraph names neither the old two-week window nor personal sessions.
    const start = text.indexOf('For Guided start');
    const end = text.indexOf('Nothing here limits');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const guided = text.slice(start, end);
    expect(guided).not.toMatch(/two weeks|personal sessions/);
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
