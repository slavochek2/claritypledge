/**
 * @file AfterLeaveActions.tsx
 * @description P1777 D3: under "You left the meeting": Rejoin (the one filled button) while the call is still running,
 * and the way back that exists today, the event or the chat. Nothing moves anyone on its own.
 */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { CallContextValue } from '@/app/contexts/call-context';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { AFTER_LEAVE_COPY, type ScreenModel } from './call-screen-model';

const BACK = 'min-h-11 min-w-32'; // colour from the outline variant (P1568)

export function AfterLeaveActions({ ctx, model, goToChat }: {
  ctx: CallContextValue;
  model: ScreenModel;
  goToChat: (to: string, intent?: 'follow') => unknown;
}) {
  const left = ctx.left;
  if (model.mode !== 'left' || !left) return null;
  const event = model.chat?.kind === 'event' ? model.chat.event : null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3" data-testid="call-after-leave">
      {!left.ended && (
        <Button type="button" data-testid="call-rejoin" className="min-h-11 min-w-32" onClick={() => void ctx.rejoin()}>
          {AFTER_LEAVE_COPY.rejoin}
        </Button>
      )}
      {event ? (
        <Button asChild variant="outline" className={BACK} data-testid="call-left-back">
          <Link to={`/events/${encodeURIComponent(event.slug)}`} onClick={ctx.closeLeft}>{AFTER_LEAVE_COPY.backToEvent}</Link>
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          className={BACK}
          data-testid="call-left-back"
          onClick={() => {
            ctx.closeLeft();
            goToChat(chatPath(model.conversationId));
          }}
        >
          {AFTER_LEAVE_COPY.backToChat}
        </Button>
      )}
    </div>
  );
}
