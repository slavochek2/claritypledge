/**
 * @file RequestCallMenuItem.tsx
 * @description P1946: "Request a call" in a one-to-one chat's menu. It asks the server when the menu opens (that is when it
 * mounts) and works before the answer: the server holds every rule. Asked in the last 7 days: it says when I can ask again and
 * goes to that request, while it exists.
 */
import { useEffect, useState } from 'react';
import { PhoneIncoming } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import type { ChatSummary } from '@/app/data/chat-service';
import { useLanguage } from '@/i18n/use-language';
import { getCallRequestState, type CallRequestState } from '@/app/data/chat-call-requests';
import { askAgainText, CALL_REQUEST_COPY } from './call-request';

interface Props {
  chat: ChatSummary;
  onRequest?: (state: CallRequestState | null) => void;
  onJumpTo?: (messageId: string) => void;
}

export function RequestCallMenuItem({ chat, onRequest, onJumpTo }: Props) {
  if (chat.kind !== 'dm' || !chat.canSend || !chat.other?.id || !onRequest) return null;
  return <Item conversationId={chat.conversationId} onRequest={onRequest} onJumpTo={onJumpTo} />;
}

function Item({ conversationId, onRequest, onJumpTo }: { conversationId: string; onRequest: NonNullable<Props['onRequest']>; onJumpTo: Props['onJumpTo'] }) {
  useLanguage();
  const [state, setState] = useState<CallRequestState | null>(null);
  useEffect(() => {
    let shown = true;
    getCallRequestState(conversationId).then(
      (s) => { if (shown) setState(s); },
      () => { /* the box reads again, and the server decides */ },
    );
    return () => { shown = false; };
  }, [conversationId]);
  if (state && !state.offered) return null;
  const lastId = state?.lastId;
  const waiting = state?.nextAt ? askAgainText(state.nextAt) : null;
  return (
    <DropdownMenuItem
      className="min-h-10"
      disabled={!!waiting && !lastId}
      onSelect={() => {
        if (!waiting) onRequest(state);
        else if (lastId) onJumpTo?.(lastId);
      }}
      data-testid="request-call-item"
    >
      <PhoneIncoming className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        {CALL_REQUEST_COPY.menu}
        {waiting && <span className="block text-xs text-muted-foreground">{waiting}</span>}
      </span>
    </DropdownMenuItem>
  );
}
