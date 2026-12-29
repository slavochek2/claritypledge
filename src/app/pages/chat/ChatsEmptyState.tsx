/**
 * @file ChatsEmptyState.tsx
 * @description P1801/P1852: what Inbox shows a signed-in person who has no chat besides their own agent chat: a
 * short line and one next step, New meeting. People search stays under "+" and the feed in the menu, so neither is
 * repeated here. It sits in the chat list, not the middle pane: a phone shows only the list.
 */
import { Trans } from '@lingui/react/macro';
import { VideoIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function ChatsEmptyState({ onNewMeeting }: {
  /** Opens the New meeting dialog, the same one as the header's Meeting button (P1852). */
  onNewMeeting: () => void;
}) {
  return (
    <div data-testid="chats-empty" className="mx-auto flex w-full max-w-xs flex-col items-center gap-3 px-6 py-10 text-center">
      <p className="text-sm text-muted-foreground"><Trans>Your chats will show here</Trans></p>
      <Button type="button" data-variant="primary" className="min-h-11 w-full" onClick={onNewMeeting}>
        <VideoIcon aria-hidden="true" />
        <Trans>New meeting</Trans>
      </Button>
    </div>
  );
}
