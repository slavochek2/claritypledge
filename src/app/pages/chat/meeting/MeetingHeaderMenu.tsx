/**
 * @file MeetingHeaderMenu.tsx
 * @description P1748 §8: the meeting chat's menu items (Meeting link, Leave meeting) and the dialogs they open.
 * The dialogs live outside the menu content so they survive it closing.
 */
import { Link2, LogOut } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { leaveMeeting } from '@/app/data/meeting-service';
import { ConfirmDialog } from '../ChatDialogs';
import { useLeaveChat } from '../chat-hooks';
import { useChat } from '../chat-state';
import { MeetingLinkDialog } from './MeetingLinkDialog';
import { MEETING_COPY } from './meeting-copy';

export type MeetingDialogKind = 'link' | 'leave';

export function MeetingMenuItems({ onOpen }: { onOpen: (kind: MeetingDialogKind) => void }) {
  return (
    <>
      <DropdownMenuItem className="min-h-10" onSelect={() => onOpen('link')}>
        <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
        {MEETING_COPY.linkTitle}
      </DropdownMenuItem>
      <DropdownMenuItem className="min-h-10" onSelect={() => onOpen('leave')}>
        <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
        {MEETING_COPY.leaveMeeting}
      </DropdownMenuItem>
    </>
  );
}

export function MeetingMenuDialogs({ conversationId, open, onClose }: { conversationId: string; open: MeetingDialogKind | null; onClose: () => void }) {
  const chat = useChat();
  const leaveChat = useLeaveChat();
  if (open === 'link') return <MeetingLinkDialog conversationId={conversationId} onClose={onClose} />;
  if (open === 'leave') {
    return (
      <ConfirmDialog
        title={MEETING_COPY.leaveTitle}
        description={MEETING_COPY.leaveBody}
        confirmLabel={MEETING_COPY.leaveMeeting}
        onClose={onClose}
        onConfirm={async () => {
          await leaveMeeting(conversationId);
          await chat.refresh();
          leaveChat();
        }}
      />
    );
  }
  return null;
}
