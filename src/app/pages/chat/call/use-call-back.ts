/**
 * @file use-call-back.ts
 * @description P1946: what the page behind the request email shows. It shows itself only for a request that still stands: the other
 * person of a one-to-one chat asked, neither blocked the other, and a call can be made here. Everything else (withdrawn, not
 * this person's chat, a read that failed) is the chat's to show, which has its own words for each.
 */
import { useContext, useEffect, useState } from 'react';
import { useRoomCall } from '@/app/contexts/call-context';
import { getCallRequestFrom } from '@/app/data/chat-call-requests';
import type { ChatSummary } from '@/app/data/chat-service';
import { isIOSDevice } from '@/lib/device/is-ios';
import { whenVisible } from '@/lib/visible-poll';
import { ChatContext } from '../chat-state';
import { readOffer } from './call-offer-reads';
import { isRequestText, requestLine } from './call-request';
import { useKeptOffer } from './use-call-action';

export type CallBack =
  | { show: 'loading' }
  | { show: 'chat' }
  | { show: 'page'; person: NonNullable<ChatSummary['other']>; topic: string; calls: boolean };

const LOADING: CallBack = { show: 'loading' };
const CHAT: CallBack = { show: 'chat' };

/** The topic of the other person's standing request; null when there is none (or it could not be read), undefined until known. */
function useRequestTopic(conversationId: string, from: string | null): string | null | undefined {
  const [read, setRead] = useState<{ key: string; topic: string | null }>();
  const key = `${conversationId}|${from}`;
  useEffect(() => {
    if (!from) return;
    let live = true;
    const stop = whenVisible(() => {
      getCallRequestFrom(conversationId, from).then(
        (m) => { if (live) setRead({ key, topic: m && isRequestText(m.body) ? requestLine(m.body) : null }); },
        () => { if (live) setRead({ key, topic: null }); },
      );
    });
    return () => { live = false; stop(); };
  }, [key, conversationId, from]);
  return read?.key === key ? read.topic : undefined;
}

/** Whether a call can be made here: true or false, null when the question failed, undefined until known. Asked only about a person. */
function useOffered(conversationId: string, person: boolean): boolean | null | undefined {
  const account = useRoomCall()?.account ?? null;
  const offered = useKeptOffer(conversationId, account);
  useEffect(() => {
    if (person && account) return whenVisible(() => void readOffer(conversationId, account));
  }, [person, conversationId, account]);
  return offered;
}

/** The other person of a one-to-one chat nobody blocked; null when there is none, undefined until the chats are here. */
function usePerson(conversationId: string): ChatSummary['other'] | undefined {
  const chat = useContext(ChatContext);
  const summary = chat?.chats.find((c) => c.conversationId === conversationId);
  if (!summary) return !chat || chat.status === 'loading' ? undefined : null;
  return summary.kind === 'dm' && summary.canSend && summary.other?.id ? summary.other : null;
}

export function useCallBack(conversationId: string): CallBack {
  const calls = !isIOSDevice();
  const person = usePerson(conversationId);
  const topic = useRequestTopic(conversationId, person?.id ?? null);
  const asked = useOffered(conversationId, calls && !!person);
  const offered = calls ? asked : true; // on an iPhone the page says itself that calls are not there yet

  if (person === null || topic === null || offered === null || offered === false) return CHAT;
  if (!person || topic === undefined || offered === undefined) return LOADING;
  return { show: 'page', person, topic, calls };
}
