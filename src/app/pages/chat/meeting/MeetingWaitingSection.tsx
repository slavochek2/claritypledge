/**
 * @file MeetingWaitingSection.tsx
 * @description P1825 §4: "Waiting to be admitted" at the top of the call's People panel, above the search (the search never
 * filters it). Each waiter: avatar, name, Admit, and a menu with Deny; Admit all at the head with two or more. Refusals and
 * failures are lines in the section ("{name} can't join", "Couldn't update the list. Please try
 * again.") that stay until the next action, even when nobody is left waiting. Its own scroll area, capped near 40% of the panel.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useContext } from 'react';
import { MoreVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import type { WaitingPerson } from '@/app/data/meeting-service';
import { ChatContext } from '../chat-state';
import { GUEST_LABEL, MEETING_COPY, isInformation, moreOptionsText } from './meeting-copy';
import { useHostWaiting } from './use-host-waiting';

function WaiterRow({ person, disabled, onAdmit, onDeny }: { person: WaitingPerson; disabled: boolean; onAdmit: () => void; onDeny: () => void }) {
  useLanguage();
  const name = person.name ?? t`Someone`;
  return (
    <li className="flex min-h-12 items-center gap-2 py-1" data-testid="call-waiting-row">
      <GravatarAvatar name={name} photoUrl={person.avatarUrl ?? undefined} avatarColor={person.avatarColor ?? undefined} isPledger={person.hasPledged} size="sm" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
      {person.isGuest && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" data-testid="guest-label">{GUEST_LABEL}</span>}
      <Button type="button" variant="link" className="min-h-10 px-2 text-blue-700" onClick={onAdmit} disabled={disabled} aria-busy={disabled}>{MEETING_COPY.admit}</Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={moreOptionsText(person.name)} disabled={disabled} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            <MoreVertical className="h-5 w-5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onDeny}>{MEETING_COPY.deny}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function MeetingWaitingSection() {
  useLanguage();
  const { people, notices, busy, allBusy, admit, deny, admitAll } = useHostWaiting();
  const refreshChats = useContext(ChatContext)?.refresh;
  const onAdmitted = () => void refreshChats?.();
  return (
    <section aria-label={MEETING_COPY.waitingHeading} data-testid="call-waiting-section" className="max-h-[40%] shrink-0 overflow-y-auto border-b px-3 py-2">
      <div className="flex min-h-10 items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{MEETING_COPY.waitingHeading} ({people.length})</h3>
        {people.length >= 2 && (
          <Button type="button" variant="link" className="min-h-10 px-2 text-blue-700" disabled={allBusy || busy.size > 0} onClick={() => void admitAll(onAdmitted)}>{MEETING_COPY.admitAll}</Button>
        )}
      </div>
      {notices.map((n, i) => <p key={`${i}-${n}`} role="alert" className={cn('py-1 text-sm', !isInformation(n) && 'text-red-700')} data-testid="waiting-notice">{n}</p>)}
      {people.length > 0 && (
        <ul aria-label={t`Waiting to join`}>
          {people.map((p) => (
            <WaiterRow key={p.profileId} person={p} disabled={allBusy || busy.has(p.profileId)} onAdmit={() => void admit(p, onAdmitted)} onDeny={() => void deny(p)} />
          ))}
        </ul>
      )}
    </section>
  );
}
