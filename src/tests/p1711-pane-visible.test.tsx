/**
 * P1711 D8 (review round 7, Gemini 6): whether the chat's pane is on screen must reach the call panel, or the bar's
 * rule (hide only while the panel is shown) has nothing to go on. The CallPanel and CallBar tests drive `visible` and
 * `panelShown` by hand; this pins the step between: ConversationTop passes its pane's visibility to CallPanel.
 * Control: a visible pane passes true, so the assertion is not blind.
 */
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

const seen = vi.hoisted(() => ({ visible: [] as Array<boolean | undefined>, paused: [] as Array<boolean | undefined>, control: [] as Array<boolean | undefined> }));

vi.mock('@/app/pages/chat/call/CallPanel', () => ({
  CallPanel: ({ visible }: { visible?: boolean }) => {
    seen.visible.push(visible);
    return null;
  },
}));
vi.mock('@/app/pages/chat/call/CallControl', () => ({
  CallControl: ({ paused }: { paused?: boolean }) => {
    seen.control.push(paused);
    return null;
  },
}));
// The header renders only the call control it is given, so the control's props can be read.
vi.mock('@/app/pages/chat/ConversationHeader', () => ({ ConversationHeader: ({ callControl }: { callControl?: ReactNode }) => <>{callControl}</> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({
  ChatTranscribe: ({ children, paused }: { children: (t: () => void) => ReactNode; paused?: boolean }) => {
    seen.paused.push(paused);
    return <>{children(() => {})}</>;
  },
}));
vi.mock('@/app/pages/chat/use-my-round-threads', () => ({ useMyRoundThreads: () => [] }));
vi.mock('@/app/pages/chat/use-chat-points', () => ({ useChatPoints: () => ({ status: 'loading', rows: [] }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => () => {} }));

import { ConversationTop } from '@/app/pages/chat/MyRounds';
import type { ChatSummary } from '@/app/data/chat-service';

const summary = { conversationId: 'c1', kind: 'direct' } as unknown as ChatSummary;
const top = (paneVisible?: boolean) =>
  render(
    <MemoryRouter>
      <ConversationTop summary={summary} blocked={false} actions={{} as never} paneVisible={paneVisible} />
    </MemoryRouter>,
  );

beforeEach(() => {
  seen.visible.length = 0;
  seen.paused.length = 0;
  seen.control.length = 0;
});

describe('P1711 the pane visibility reaches the call panel', () => {
  it('a hidden pane (a thread covers the chat on a phone) passes visible=false', () => {
    top(false);
    expect(seen.visible.at(-1)).toBe(false);
    // Review round 12 (Codex 6): and the covered chat's transcribing line pauses, so only the bar reads it.
    expect(seen.paused.at(-1)).toBe(true);
    // Review round 14 (Codex 6): and its call control reads nothing on resync.
    expect(seen.control.at(-1)).toBe(true);
  });
  it('control: a visible pane passes visible=true', () => {
    top(true);
    expect(seen.visible.at(-1)).toBe(true);
    expect(seen.paused.at(-1)).toBe(false);
    expect(seen.control.at(-1)).toBe(false);
  });
});
