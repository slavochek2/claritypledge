/**
 * @file MeetingHeaderMenu.tsx
 * @description P1748 §8, P1800 §3: a group chat's menu items and the dialogs they open. The host sees Rename, Add
 * people, Invite link, Members and Leave group; anyone else sees Invite link, Members and Leave group (the server
 * refuses the host-only ones anyway). The dialogs live outside the menu content so they survive it closing.
 */
import { useLanguage } from '@/i18n/use-language';
import type { RefObject } from 'react';
import { Link2, LogOut, Pencil, UserPlus, Users } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { leaveMeeting } from '@/app/data/meeting-service';
import { ConfirmDialog } from '../ChatDialogs';
import { useLeaveChat } from '../chat-hooks';
import { useChat } from '../chat-state';
import { AddGroupPeopleDialog } from '../group/AddGroupPeopleDialog';
import { GROUP_COPY } from '../group/group-copy';
import { MembersDialog } from '../group/MembersDialog';
import { RenameDialog } from '../group/RenameDialog';
import { MeetingLinkDialog } from './MeetingLinkDialog';
import { MEETING_COPY } from './meeting-copy';
import { useMeetingInfo } from './use-meeting-info';

export type MeetingDialogKind = 'link' | 'leave' | 'rename' | 'add' | 'members';

const ITEM = 'min-h-10';

export function MeetingMenuItems({ conversationId, onOpen }: { conversationId: string; onOpen: (kind: MeetingDialogKind) => void }) {
  useLanguage();
  const { info } = useMeetingInfo(conversationId);
  const host = info?.isHost === true;
  return (
    <>
      {host && (
        <>
          <DropdownMenuItem className={ITEM} onSelect={() => onOpen('rename')}>
            <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
            {GROUP_COPY.rename}
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} onSelect={() => onOpen('add')}>
            <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
            {GROUP_COPY.addPeople}
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuItem className={ITEM} onSelect={() => onOpen('link')}>
        <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />
        {GROUP_COPY.inviteLink}
      </DropdownMenuItem>
      <DropdownMenuItem className={ITEM} onSelect={() => onOpen('members')}>
        <Users className="mr-2 h-4 w-4" aria-hidden="true" />
        {GROUP_COPY.members}
      </DropdownMenuItem>
      <DropdownMenuItem className={ITEM} onSelect={() => onOpen('leave')}>
        <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
        {GROUP_COPY.leaveGroup}
      </DropdownMenuItem>
    </>
  );
}

export function MeetingMenuDialogs({ conversationId, title, open, onClose, returnFocusRef }: { conversationId: string; title?: string | null; open: MeetingDialogKind | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  useLanguage();
  const chat = useChat();
  const leaveChat = useLeaveChat();
  if (open === 'link') return <MeetingLinkDialog conversationId={conversationId} onClose={onClose} />;
  if (open === 'rename') return <RenameDialog conversationId={conversationId} onClose={onClose} />;
  if (open === 'add') return <AddGroupPeopleDialog conversationId={conversationId} onClose={onClose} />;
  if (open === 'members') return <MembersDialog conversationId={conversationId} onClose={onClose} returnFocusRef={returnFocusRef} />;
  if (open === 'leave') {
    return (
      <ConfirmDialog
        title={GROUP_COPY.leaveTitle(title?.trim() || null)}
        description={MEETING_COPY.leaveBody}
        confirmLabel={GROUP_COPY.leaveGroup}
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
