/**
 * @file add-people-rows.tsx
 * @description P1820 §5: the rows of Add people, as Google Meet draws them: avatar, name and a line under it, and a
 * checkbox on the right. A person already in the meeting shows "In meeting" and cannot be chosen.
 */
import { useLanguage } from '@/i18n/use-language';
import { Mail } from 'lucide-react';
import type { ChatPerson } from '@/app/data/chat-service';
import { cn } from '@/lib/utils';
import { HOVER, PersonMark } from '../chat-kit';
import { MEETING_COPY, inviteRowText } from './meeting-copy';

const ROW = 'flex min-h-16 w-full cursor-pointer items-center gap-4 px-6 py-2 text-left has-[:disabled]:cursor-default';
const BOX = 'h-5 w-5 shrink-0 cursor-pointer accent-blue-700 disabled:cursor-default';

export function PersonPickRow({ person, inMeeting, checked, disabled, onToggle }: {
  person: ChatPerson;
  inMeeting: boolean;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  useLanguage();
  return (
    <li>
      <label className={cn(ROW, !inMeeting && HOVER)} data-testid="add-people-person">
        <PersonMark person={{ name: person.name, avatarUrl: person.avatarUrl, avatarColor: person.avatarColor }} size="list" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[15px] font-medium text-foreground">{person.name}</span>
          <span className="truncate text-sm text-muted-foreground">{inMeeting ? MEETING_COPY.inMeeting : person.shared}</span>
        </span>
        <input type="checkbox" className={BOX} checked={inMeeting || checked} disabled={inMeeting || disabled} onChange={onToggle} aria-label={person.name} />
      </label>
    </li>
  );
}

export function EmailPickRow({ email, checked, disabled, onToggle }: { email: string; checked: boolean; disabled: boolean; onToggle: () => void }) {
  useLanguage();
  return (
    <li>
      <label className={cn(ROW, HOVER)} data-testid="add-people-email">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
          <Mail className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">{inviteRowText(email)}</span>
        <input type="checkbox" className={BOX} checked={checked} disabled={disabled} onChange={onToggle} aria-label={inviteRowText(email)} />
      </label>
    </li>
  );
}
