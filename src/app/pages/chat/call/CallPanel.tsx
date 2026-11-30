/**
 * @file CallPanel.tsx
 * @description P1711 D25: under a group or event chat's header, while a call runs there that this tab is not in:
 * "Call in progress · {n} in call" and Join. D24 replaced D8's panel (the call itself is on the call screen now, and the
 * strip is on every page), so nothing shows here for this tab's own call or for direct chats.
 */
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import type { ChatSummary } from '@/app/data/chat-service';
import { GROUP_BAR_COPY } from './call-screen-copy';

/** `visible` is false while the chat's pane is hidden (a thread covers it on a narrow screen). */
export function CallPanel({ chat, visible = true }: { chat: ChatSummary; visible?: boolean }) {
  const ctx = useRoomCall();
  if (!ctx || !visible || chat.kind === 'dm' || chat.kind === 'mirror') return null;
  const id = chat.conversationId;
  const running = ctx.running.get(id);
  if (!running) return null;
  if (ctx.conversationId === id && callBusy(ctx.call.status)) return null;
  return (
    <div data-testid="chat-call-join-bar" className="flex min-h-12 shrink-0 items-center gap-3 border-b bg-muted/40 px-3 py-1 text-sm">
      <Phone className="h-4 w-4 shrink-0 text-green-700" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate">{GROUP_BAR_COPY.inProgress(running.people ?? null)}</p>
      <Button data-testid="chat-call-join" className="min-h-10 shrink-0" onClick={() => void ctx.start(id)}>{GROUP_BAR_COPY.join}</Button>
    </div>
  );
}
