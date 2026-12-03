// @vitest-environment jsdom
/** P1529 D13: the sentence reaches the terms, the policy, the notice and every consent in this flow; other flows' consent stays as it was. */
import { readFileSync } from 'node:fs';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUND_UPDATE_CONSENT } from '@/app/components/session/capture-copy';
import { TERMS_CHANGES } from '@/app/content/terms-changes';

const room = vi.hoisted(() => ({ eventId: 'e1' as string | null, row: { flow: null as string | null, series_slug: null as string | null } as object | null, fail: false }));
vi.mock('@/app/data/transcribe-service', () => ({ getRoomByCode: async () => ({ eventId: room.eventId }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ phase: 'idle', isCapturingForEvent: () => false, startCapture: vi.fn(), subscribeLevel: () => () => {} }),
}));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: false }), useOfflineStripShown: () => false }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: async () => (room.fail ? { data: null, error: { message: 'no' } } : { data: room.row, error: null }) }) }) }) }) },
}));

import { TranscribeJoinForm } from '@/app/pages/transcribe-join-form';
import { RoomTranscribeIdleBar } from '@/app/components/session/room-capture-bar';

const SENTENCE = ROUND_UPDATE_CONSENT;
const show = (code: string) => render(<TranscribeJoinForm urlCode={code} joinError={null} joining={false} onJoin={() => undefined} />);

describe('P1529 D13: the sentence', () => {
  beforeEach(() => { room.eventId = 'e1'; room.fail = false; });
  it('the terms and the privacy policy say so', () => {
    for (const f of ['src/app/content/tos.md', 'src/app/content/privacy.md']) expect(readFileSync(f, 'utf8')).toMatch(/Clarity Canvas owner's AI mirror to draft their next/);
  });
  // v1.8 is the notice that announced it; v1.9 (P1631) and v2.0 (the public attendee list) came after it.
  it('the v1.8 terms notice says so without internal words', () => {
    expect(TERMS_CHANGES['v1.8']?.headline).toContain("Clarity Canvas owner's AI mirror to draft their next version");
  });
  it('is the reviewed text without its links line, and the room\'s Transcribe text says it too', () => {
    expect(SENTENCE).toBe('At the event each participant uses a microphone to capture their conversations with peers. Google Gemini turns audio into text that all attendees can access. Peers gain value by using transcribed content to improve their Clarity Canvas with AI.');
    render(<RoomTranscribeIdleBar eventId="ev-1" displayName="Ana" roundUpdates onFailed={() => {}} />);
    expect(screen.getByTestId('room-transcribe-start')).toHaveAccessibleDescription(expect.stringContaining(SENTENCE));
  });
  it('shows in a mastermind room\'s consent, once the lookup is settled', async () => {
    room.row = { flow: null, series_slug: 'sales-mastermind' };
    show('MM1');
    await waitFor(() => expect(screen.getByTestId('transcribe-consent-intro').textContent).toContain(SENTENCE));
  });
  it('does not show on a Clarity Night or a plain room', async () => {
    room.row = { flow: null, series_slug: 'clarity-night' };
    show('CN1');
    await waitFor(() => expect(screen.getByTestId('transcribe-join-button')).toBeEnabled());   // Join opens only when every lookup has completed
    expect(screen.getByTestId('transcribe-consent-intro').textContent).not.toContain(SENTENCE);
  });
  it('a failed events lookup shows no wording and renders no Join, with a retry', async () => {
    room.fail = true;
    show('XX1');
    await waitFor(() => expect(screen.getByTestId('transcribe-consent-intro').textContent).toBe('Could not check this room. Try again.'));
    expect(screen.queryByTestId('transcribe-join-button')).toBeNull();
    expect(screen.getByTestId('transcribe-room-retry')).toBeInTheDocument();
  });
});
