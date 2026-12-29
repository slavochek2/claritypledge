/** P894: who the results page says a letter went to, and where that name comes from. */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LetterResultsData } from '@/app/data/letters-service';

const getDeliveriesForLetter = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/letters-service', () => ({ getDeliveriesForLetter }));

import { LetterResultsIdentity } from '@/app/components/letters/letter-results-identity';
import { recipientWithoutAccount } from '@/app/data/letter-recipient';

const results = (over: Partial<LetterResultsData>) => ({
  perspective: 'sender', mode: 'one-to-one', receiverProfile: null,
  senderProfile: { id: 'a', name: 'Ada Author', slug: 'ada', hasPledged: false }, ...over,
}) as LetterResultsData;
const bob = { id: 'b', name: 'Bob', slug: 'bob', hasPledged: false } as LetterResultsData['receiverProfile'];

describe('recipientWithoutAccount', () => {
  beforeEach(() => {
    getDeliveriesForLetter.mockReset().mockResolvedValue([
      { id: 'd1', receiver_name: 'Anna', receiver_email: 'anna@example.com' },
      { id: 'd2', receiver_name: '  ', receiver_email: 'x@example.com' },
      { id: 'd3', receiver_name: null, receiver_email: null },
    ]);
  });

  it.each([
    ['name and email', 'd1', { name: 'Anna', email: 'anna@example.com' }],
    ['a blank name counts as none', 'd2', { name: null, email: 'x@example.com' }],
    ['neither', 'd3', null],
    ['not a delivery of this letter', 'zz', null],
  ])('%s', async (_what, id, expected) => {
    expect(await recipientWithoutAccount(results({}), 'letter', id)).toEqual(expected);
  });

  it('a failed read gives no name, and does not take the results with it', async () => {
    getDeliveriesForLetter.mockRejectedValue(new Error('offline'));
    expect(await recipientWithoutAccount(results({}), 'letter', 'd1')).toBeNull();
  });

  it('is not read for the recipient, for somebody with an account, or without a delivery', async () => {
    await recipientWithoutAccount(results({ perspective: 'receiver' }), 'letter', 'd1');
    await recipientWithoutAccount(results({ receiverProfile: bob }), 'letter', 'd1');
    await recipientWithoutAccount(results({}), 'letter', undefined);
    expect(getDeliveriesForLetter).not.toHaveBeenCalled();
  });
});

describe('LetterResultsIdentity', () => {
  const show = (r: LetterResultsData, recipient: Parameters<typeof LetterResultsIdentity>[0]['recipient'] = null) =>
    render(<MemoryRouter><LetterResultsIdentity results={r} recipient={recipient} /></MemoryRouter>);

  it.each([
    ['the reader sees the author', results({ perspective: 'receiver', receiverProfile: bob }), null, 'Letter from Ada Author'],
    ['the author sees a reader with an account', results({ receiverProfile: bob }), null, 'Letter to Bob'],
    ['the author sees the name they wrote to', results({}), { name: 'Anna', email: 'anna@example.com' }, 'Letter to Anna'],
    ['or the email', results({}), { name: null, email: 'x@example.com' }, 'Letter to x@example.com'],
    ['also on a public letter sent to somebody', results({ mode: 'one-to-many' }), { name: 'Anna', email: null }, 'Letter to Anna'],
    ['a public link letter says so', results({ mode: 'one-to-many' }), null, 'Public link letter'],
  ] as const)('%s', (_what, r, recipient, label) => {
    show(r, recipient);
    expect(screen.getByLabelText(label)).toBeInTheDocument();
  });

  it.each([['private', 'one-to-one'], ['unknown', null]] as const)('a %s letter without a known person says nothing', (_what, mode) => {
    expect(show(results({ mode })).container).toBeEmptyDOMElement();
  });
});
