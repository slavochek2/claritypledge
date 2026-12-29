// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() }, from: vi.fn() } }));

import { callLineText, formatCallDuration, isMissedForReader, parseCallLine } from '@/app/pages/chat/call/call-line';
import { countsAsUnread } from '@/app/data/chat-unread';
import { listPreview } from '@/app/pages/chat/chat-preview';
import { messageSummary } from '@/app/pages/chat/chat-text';
import { CallLineRow } from '@/app/pages/chat/call/CallLineRow';
import { CallContext } from '@/app/contexts/call-context';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { i18n } from '@/i18n/i18n';
import type { ChatSummary } from '@/app/data/chat-service';

const body = (o: string, s = 0, v = false) => JSON.stringify({ o, s, v, c: 'call-id-1' });
const text = (o: string, mine: boolean, s = 0, name = 'Anna') => callLineText(parseCallLine(body(o, s)), { viewerIsAuthor: mine, authorName: name });

describe('D26 table, both readers', () => {
  it.each([
    ['answered', 725, 'Outgoing call · 12 min', 'Incoming call · 12 min'],
    ['declined', 0, 'Call declined', 'Declined call'],
    ['cancelled', 0, 'Cancelled call', 'Missed call'],
    ['missed', 0, 'No answer', 'Missed call'],
    ['busy', 0, 'Busy', 'Missed call'],
    ['started', 0, 'You started a call', 'Anna started a call'],
    ['ended', 14, 'Call ended · 14 sec', 'Call ended · 14 sec'],
  ])('%s', (o, s, caller, called) => {
    expect(text(o, true, s)).toBe(caller);
    expect(text(o, false, s)).toBe(called);
  });
  it('red only for the Missed call wording', () => {
    const red = (o: string, mine: boolean) => isMissedForReader(parseCallLine(body(o))!, mine);
    expect(['cancelled', 'missed', 'busy'].map((o) => red(o, false))).toEqual([true, true, true]);
    expect(['cancelled', 'missed', 'busy', 'answered', 'declined', 'started'].map((o) => red(o, true))).toEqual([false, false, false, false, false, false]);
    expect(red('declined', false)).toBe(false);
  });
});

describe('duration', () => {
  it.each([[0, '0 sec'], [14, '14 sec'], [59, '59 sec'], [60, '1 min'], [61, '1 min'], [725, '12 min']])('%s s', (s, out) => {
    expect(formatCallDuration(s)).toBe(out);
  });
});

describe('unparseable body', () => {
  it.each([null, '', 'not json', '{"o":"weird"}', '[]', 'null'])('%s reads as a neutral Call, never the raw body', (b) => {
    expect(parseCallLine(b)).toBeNull();
    expect(callLineText(parseCallLine(b), { viewerIsAuthor: false })).toBe('Call');
  });
});

describe('the one unread rule', () => {
  it('own line, call, call_unread, ordinary, null author', () => {
    expect(countsAsUnread({ authorId: 'me', systemKind: 'call_unread' }, 'me')).toBe(false);
    expect(countsAsUnread({ authorId: 'other', systemKind: 'call' }, 'me')).toBe(false);
    expect(countsAsUnread({ authorId: 'other', systemKind: 'call_unread' }, 'me')).toBe(true);
    expect(countsAsUnread({ authorId: 'other', systemKind: null }, 'me')).toBe(true);
    expect(countsAsUnread({ authorId: 'other' }, 'me')).toBe(true);
    expect(countsAsUnread({ authorId: null, systemKind: 'call' }, 'me')).toBe(false);
    expect(countsAsUnread({ authorId: null, systemKind: 'round_thread' }, 'me')).toBe(true);
  });
});

describe('preview and summary', () => {
  const chat = (authorId: string | null, o: string): ChatSummary =>
    ({ lastMessage: { id: 'm', authorId, authorName: 'Anna', body: body(o, 61), kind: 'message', isDeleted: false, createdAt: '2026-01-01T00:00:00Z', systemKind: 'call' } }) as unknown as ChatSummary;
  it('reads in the reader wording, never JSON', () => {
    expect(listPreview(chat('me', 'answered'), 'me').text).toBe('Outgoing call · 1 min');
    expect(listPreview(chat('other', 'answered'), 'me').text).toBe('Incoming call · 1 min');
    expect(listPreview(chat('other', 'missed'), 'me').text).toBe('Missed call');
  });
  it('a quote or forward summary never shows the JSON', () => {
    expect(messageSummary({ body: body('missed'), isDeleted: false, attachmentKind: null, kind: 'message', audio: null, systemKind: 'call_unread' })).toBe('Call');
  });
});

describe('CallLineRow', () => {
  const props = { id: 'm1', conversationId: 'conv-1', authorId: 'other', authorName: 'Anna', createdAt: '2026-01-01T10:00:00Z', viewerId: 'me' };
  const mount = (direct: boolean, b: string, ring = vi.fn()) => {
    render(createElement(CallContext.Provider, { value: { ring } as never }, createElement('ul', null, createElement(CallLineRow, { ...props, chatName: 'Anna Example', body: b, direct }))));
    return ring;
  };
  // P1953: a press asks first; only the box's Call rings.
  it('a direct line calls back with the same video flag, after the box', () => {
    const ring = mount(true, body('missed', 0, true));
    fireEvent.click(screen.getByRole('button'));
    expect(ring).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Want to video call Anna back?' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Cancel'); // a stray Enter or Space rings no one
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    expect(ring.mock.calls).toEqual([['conv-1', true]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('an audio line calls back as audio, after the box', () => {
    const ring = mount(true, body('answered', 30, false));
    fireEvent.click(screen.getByRole('button'));
    expect(ring).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Want to call Anna back?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    expect(ring.mock.calls).toEqual([['conv-1', false]]);
  });
  it('P1953: a deleted account keeps its whole placeholder name in the title', () => {
    render(createElement(CallContext.Provider, { value: { ring: vi.fn() } as never },
      createElement(CallLineRow, { ...props, chatName: 'Deleted user', body: body('missed'), direct: true })));
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('dialog', { name: 'Want to call Deleted user back?' })).toBeTruthy();
  });
  it.each([
    ['a deleted account', 'Deleted user', 'Gelöschtes Konto', 'Gelöschtes Konto'],
    ['a deleted account under the server\'s English name', 'Deleted user', 'Gelöschtes Konto', 'Deleted user'],
    ['a person without a name', 'Someone', 'Ai đó', undefined],
  ])('P1945: in another language the placeholder of %s stays whole too', (_, english, translated, chatName) => {
    try {
      act(() => i18n.loadAndActivate({ locale: 'de', messages: { [generateMessageId(english)]: [translated] } }));
      render(createElement(CallContext.Provider, { value: { ring: vi.fn() } as never }, createElement(CallLineRow, { ...props, chatName, body: body('missed'), direct: true })));
      fireEvent.click(screen.getByRole('button'));
      expect(screen.getByRole('dialog', { name: `Want to call ${translated} back?` })).toBeTruthy();
    } finally {
      act(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));
    }
  });
  it('P1953: the title keeps the first name as written', () => {
    render(createElement(CallContext.Provider, { value: { ring: vi.fn() } as never },
      createElement(CallLineRow, { ...props, chatName: 'Anne-Marie DeWitt', body: body('missed'), direct: true })));
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('dialog', { name: 'Want to call Anne-Marie back?' })).toBeTruthy();
  });
  it.each(['answered', 'declined', 'cancelled', 'missed', 'busy'].flatMap((o) => [[o, 'me'], [o, 'other']]))(
    'P1953: pressing a %s line (author %s) opens the box and rings no one', (o, authorId) => {
      const ring = vi.fn();
      render(createElement(CallContext.Provider, { value: { ring } as never },
        createElement(CallLineRow, { ...props, authorId, chatName: 'Anna Example', body: body(o), direct: true })));
      fireEvent.click(screen.getByRole('button'));
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(ring).not.toHaveBeenCalled();
    });
  it.each([
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })],
    ['a press outside', () => fireEvent.pointerDown(document.body)],
  ])('P1953: %s closes the box without ringing', async (_how, close) => {
    const ring = mount(true, body('cancelled'));
    fireEvent.click(screen.getByRole('button'));
    await act(() => new Promise((done) => setTimeout(done, 0))); // the outside-press listener is added a tick later
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ring).not.toHaveBeenCalled();
  });
  it('a group line does nothing and has no controls', () => {
    const ring = mount(false, body('started'));
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByTestId('call-line'));
    expect(ring).not.toHaveBeenCalled();
    expect(screen.getByText('Anna started a call')).toBeTruthy();
  });
  // Review round 1 (Codex 12): an iPhone or iPad gets the notice only (D21), so the line is not a call-back there.
  it('on an iPhone the direct line is text only and cannot ring', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    try {
      const ring = mount(true, body('missed', 0, true));
      expect(screen.queryByRole('button')).toBeNull();
      fireEvent.click(screen.getByTestId('call-line'));
      expect(ring).not.toHaveBeenCalled();
    } finally {
      ua.mockRestore();
    }
  });
  it('has no message actions: no toolbar, menu, reaction picker', () => {
    mount(true, body('answered', 5));
    fireEvent.contextMenu(screen.getByTestId('call-line'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1); // the call-back press only; the box is closed
    expect(screen.queryByText(/Reply|Forward|React|Clarify/)).toBeNull();
  });
  it('never shows the raw JSON', () => {
    mount(true, '{"broken');
    expect(screen.getByText('Call')).toBeTruthy();
    expect(document.body.textContent).not.toContain('broken');
  });
});
