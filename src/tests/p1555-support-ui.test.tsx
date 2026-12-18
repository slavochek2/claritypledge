/** P1555: the support page, "Ask the team", the Help row's gate, the mirror's button and the account-setup links. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  user: { id: 'u1', name: 'Ann' } as { id: string; name: string } | null,
  access: { visible: true, ai_enabled: true },
  rows: [] as Array<Record<string, unknown>>,
  invoke: vi.fn(),
  store: false,
  stopRecording: vi.fn(),
}));

vi.mock('@/auth', () => ({ useAuth: () => ({ user: h.user, session: h.user && { user: { email: 'ann@example.com' } }, isLoading: false, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: h.stopRecording, track: vi.fn() } }));
vi.mock('@/lib/store-app', () => ({ isStoreApp: () => h.store }));
vi.mock('@/app/pages/not-found-page', () => ({ NotFoundPage: () => <p>not found</p> }));
vi.mock('../../supabase/functions/_shared/support-links.generated.ts', () => ({
  SUPPORT_LINKS: { prepare: { label: 'Prepare a conversation', to: '/prepare' }, pricing: { label: 'See the plans', to: '/pricing' } },
}));
vi.mock('@/lib/supabase', () => {
  const query = { select: () => query, order: () => query, limit: async () => ({ data: [...h.rows].reverse(), error: null }) };
  return {
    supabase: {
      from: () => query,
      rpc: (name: string) => (name === 'support_my_access'
        ? { maybeSingle: async () => ({ data: h.access, error: null }) }
        : Promise.resolve({ data: null, error: { message: 'not found' } })),
      functions: { invoke: h.invoke },
    },
  };
});

import { resetSupportAccess } from '@/app/data/support-access';
import { OpenSupport } from '@/app/components/support/open-support';
import { AdminSupportPage } from '@/app/pages/admin-support-page';
import { SupportPage } from '@/app/pages/support-page';
import { ContactSupportText } from '@/auth/contact-support-text';

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const row = (over: Record<string, unknown>) => ({ id: 'x', role: 'member', body: '', links: [], offer_team: false, client_id: null, state: null, started_at: null, created_at: at(1), ...over });
const show = () => render(<MemoryRouter initialEntries={['/support']}><SupportPage /></MemoryRouter>);
const refuse = (status: number, body: unknown) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });
const OPENING = "I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve.";

beforeEach(() => {
  resetSupportAccess();
  h.user = { id: 'u1', name: 'Ann' };
  h.access = { visible: true, ai_enabled: true };
  h.rows = [];
  h.store = false;
  h.invoke.mockReset();
  h.stopRecording.mockReset();
});

describe('the page', () => {
  it('shows the founder’s opening line, the agent label and the square mark before anything is written', async () => {
    show();
    expect(await screen.findByText(OPENING)).toBeTruthy();
    expect(screen.getByTestId('machine-chip')).toBeTruthy();
    expect(screen.getByTestId('support-mark').className).toContain('rounded-sm');
    expect(screen.getByRole('button', { name: /back/i })).toBeTruthy(); // the bottom bar is hidden here, so this is the way out
    expect(h.stopRecording).toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('is not found for someone who cannot see Support, and for a signed-out visitor', async () => {
    h.access = { visible: false, ai_enabled: false };
    const first = show();
    expect(await screen.findByText('not found')).toBeTruthy();
    first.unmount();
    h.user = null;
    show();
    expect(await screen.findByText('not found')).toBeTruthy();
  });

  it('asks once and shows the saved answer with its known links', async () => {
    h.invoke.mockImplementation(async (_: string, { body }: { body: { ask: { client_id: string; text: string } } }) => {
      h.rows = [
        row({ id: 'm1', body: body.ask.text, client_id: body.ask.client_id, state: 'done' }),
        row({ id: 'a1', role: 'agent', body: 'Prepare first.', links: ['prepare', 'gone'], created_at: at(2) }),
      ];
      return { data: { state: 'done' }, error: null };
    });
    show();
    fireEvent.change(await screen.findByLabelText('Ask ClarityPledge Support'), { target: { value: 'Where do I start?' } });
    const send = screen.getByRole('button', { name: 'Send' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(await screen.findByText('Prepare first.')).toBeTruthy();
    expect(screen.getAllByText('Where do I start?')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Prepare a conversation' }).getAttribute('href')).toBe('/prepare');
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it('hides the plans in the store app, also on an old answer, and shows them in a browser', async () => {
    h.rows = [row({ id: 'a1', role: 'agent', body: 'See the plans page.', links: ['pricing', 'prepare'] })];
    h.store = true;
    const first = show();
    expect(await screen.findByRole('link', { name: 'Prepare a conversation' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See the plans' })).toBeNull();
    first.unmount();
    h.store = false;
    show();
    expect(await screen.findByRole('link', { name: 'See the plans' })).toBeTruthy();
  });

  it('with the AI off there is no message box, and the team can still be asked', async () => {
    h.access = { visible: true, ai_enabled: false };
    show();
    expect(await screen.findByText(/The AI can't answer right now/)).toBeTruthy();
    expect(screen.queryByLabelText('Ask ClarityPledge Support')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Ask the team' }).length).toBeGreaterThan(0);
  });

  it('a failed question can be tried again with the same id', async () => {
    h.rows = [row({ id: 'm1', body: 'Hello?', client_id: 'c-1', state: 'failed' })];
    h.invoke.mockResolvedValue(refuse(502, { state: 'failed' }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(h.invoke).toHaveBeenCalledWith('support-agent', { body: { ask: { client_id: 'c-1', text: 'Hello?' } } }));
  });
});

describe('Ask the team', () => {
  const open = async () => fireEvent.click((await screen.findAllByRole('button', { name: 'Ask the team' }))[0]!);
  const box = () => screen.getByLabelText('Your message to the team') as HTMLTextAreaElement;

  it('starts with the unsent draft, else the last question, and never calls anything by opening', async () => {
    h.rows = [row({ id: 'm1', body: 'My old question', client_id: 'c', state: 'done' })];
    const first = show();
    await open();
    expect(box().value).toBe('My old question');
    first.unmount();
    show();
    fireEvent.change(await screen.findByLabelText('Ask ClarityPledge Support'), { target: { value: 'My draft' } });
    await open();
    expect(box().value).toBe('My draft');
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('sends the edited text once, then the chat shows the date and where the answer comes', async () => {
    h.invoke.mockImplementation(async () => {
      h.rows = [row({ id: 's1', role: 'sent', client_id: 'c' })];
      return { data: { state: 'sent' }, error: null };
    });
    show();
    await open();
    fireEvent.change(box(), { target: { value: 'Please help me' } });
    const send = screen.getAllByRole('button', { name: 'Send' }).at(-1)!;
    fireEvent.click(send);
    fireEvent.click(send);
    const receipt = await screen.findByTestId('support-sent');
    expect(receipt.textContent).toMatch(/2026.*ann@example\.com/);
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(h.invoke.mock.calls[0]![1].body.send.text).toBe('Please help me');
  });

  it.each([[429, { state: 'capped' }], [502, { state: 'failed' }]])('keeps the text and shows the address when not sent (%i)', async (status, body) => {
    h.invoke.mockResolvedValue(refuse(status, body));
    show();
    await open();
    fireEvent.change(box(), { target: { value: 'Please help me' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Send' }).at(-1)!);
    expect(await screen.findByRole('link', { name: 'support@claritypledge.com' })).toBeTruthy();
    expect(box().value).toBe('Please help me');
  });
});

it('the mirror’s button needs both the name in the answer and the right to see Support', async () => {
  const draw = (body: string, agent = true, deleted = false) => render(<MemoryRouter><OpenSupport agent={agent} server={{ isDeleted: deleted }} body={body} /></MemoryRouter>);
  const first = draw('Ask ClarityPledge Support about that.');
  expect((await screen.findByRole('link', { name: 'Open Support' })).getAttribute('href')).toBe('/support');
  first.unmount();
  const second = draw('Something else.');
  await Promise.resolve();
  expect(screen.queryByRole('link')).toBeNull();
  second.unmount();
  for (const other of [draw('Ask ClarityPledge Support.', false), draw('Ask ClarityPledge Support.', true, true)]) {
    await Promise.resolve();
    expect(screen.queryByRole('link')).toBeNull(); // a person's message, or a deleted answer
    other.unmount();
  }
  resetSupportAccess();
  h.access = { visible: false, ai_enabled: false };
  draw('Ask ClarityPledge Support about that.');
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByRole('link')).toBeNull();
});

it('the team page is not found for anyone the database refuses', async () => {
  render(<MemoryRouter><AdminSupportPage /></MemoryRouter>);
  expect(await screen.findByText('not found')).toBeTruthy();
});

it('the account-setup messages link "contact support" to an address that exists', () => {
  render(<ContactSupportText text="Error creating profile. Please contact support." />);
  expect(screen.getByRole('link', { name: 'contact support' }).getAttribute('href')).toBe('mailto:privacy@claritypledge.com');
});
