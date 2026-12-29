/**
 * P1711 (founder, 2026-11-27): in a call, one person starts transcribing for everyone. This part joins and stops for this
 * tab, once, for as long as the call is up, whether its screen is open or minimised (review round 115, Gemini 3: run from
 * the screens, it stopped while the screen was minimised and ran twice when the chat and the screen were both up).
 */
import { useLanguage } from '@/i18n/use-language';
import { lazy, Suspense, useContext, useEffect, useRef } from 'react';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { claimCallState, forgetCallStint } from '@/app/contexts/call-auto-transcribe';
import { useAuth } from '@/auth';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CallPartBoundary } from './call-part-boundary';

const CallAutoTranscribePart = lazy(() => import('@/app/pages/chat/ChatTranscribe').then((m) => ({ default: m.CallAutoTranscribePart })));

export function CallAutoTranscribe() {
  useLanguage();
  const ctx = useRoomCall();
  const chats = useContext(ChatContext)?.chats;
  const conversationId = ctx && callBusy(ctx.call.status) ? ctx.conversationId : null;
  const chat = conversationId ? chats?.find((c) => c.conversationId === conversationId) : undefined;
  // The call ending ends its stint: a later call may join its rooms again (round 118, Opus 1). Watched here, where it
  // survives the part below mounting again mid-call.
  // The session's account, as the call and chat providers read it: the cached profile can stay the last person's across a
  // switch of account (round 127, Opus R1).
  const me = useAuth().session?.user?.id ?? null;
  useEffect(() => claimCallState(me), [me]);   // a sign-out forgets the call (round 126, Opus M1)
  const was = useRef(conversationId);
  useEffect(() => {
    if (was.current && was.current !== conversationId) forgetCallStint();
    was.current = conversationId;
  }, [conversationId]);
  if (!chat) return null;
  return (
    <CallPartBoundary key={chat.conversationId} part="call-auto-transcribe">
      <Suspense fallback={null}>
        <CallAutoTranscribePart chat={chat} />
      </Suspense>
    </CallPartBoundary>
  );
}
