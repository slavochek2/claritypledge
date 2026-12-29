/**
 * @file ChatListCallMark.tsx
 * @description P1711 D25: in the chat list, a small green phone beside the name of a chat with a running call I may see
 * (a group or event call, or an answered direct call). From D20's read and live events; it goes when the call ends.
 * A direct call still ringing is not marked: the incoming card already says so.
 */
import { useLanguage } from '@/i18n/use-language';
import { Phone } from 'lucide-react';
import { useRoomCall } from '@/app/contexts/call-context';
import { CALL_LIST_COPY } from './call-screen-copy';

export function ChatListCallMark({ conversationId }: { conversationId: string }) {
  useLanguage();
  const ctx = useRoomCall();
  if (!ctx) return null;
  // Review round 2 (Codex 10): the running map is also fed by chat-open reads and chat events, which carry ringing direct
  // calls too, so the same rule applies to both sources.
  const shown = (c: { ringUntil: string | null; answeredAt: string | null }) => !!c.answeredAt || !c.ringUntil;
  const r = ctx.running.get(conversationId);
  let on = !!r && shown(r);
  if (!on) {
    for (const k of ctx.direct.calls.values()) {
      if (k.call.conversationId === conversationId && shown(k.call)) {
        on = true;
        break;
      }
    }
  }
  if (!on) return null;
  return <Phone data-testid="chat-row-call" role="img" aria-label={CALL_LIST_COPY.running} className="h-3.5 w-3.5 shrink-0 text-green-700" />;
}
