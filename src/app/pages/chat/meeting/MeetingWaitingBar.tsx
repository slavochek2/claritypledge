/**
 * @file MeetingWaitingBar.tsx
 * @description P1748 §5/§8: the host's waiting list in the meeting chat, "{n} waiting · Let in". P1825: it reads the same shared
 * list as the call's chip, popup and People panel (one read every few seconds, whoever shows it), and is no longer drawn in the
 * call itself. Nothing renders for anyone but the host or when nobody waits. There is no push (Technical Design).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { cn } from '@/lib/utils';
import type { WaitingPerson } from '@/app/data/meeting-service';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { usePageVisible } from '../chat-hooks';
import { useChat } from '../chat-state';
import { useMeetingWaiting } from './meeting-waiting-store';
import { useHostRecheck } from './use-host-waiting';
import { useMeetingInfo } from './use-meeting-info';
import { GUEST_LABEL, isInformation } from './meeting-copy';

function Row({ person, busy, onLetIn, onDecline }: { person: WaitingPerson; busy: boolean; onLetIn: () => void; onDecline: () => void }) {
  useLanguage();
  return (
    <li className="flex min-h-12 items-center gap-2 py-1">
      <GravatarAvatar name={person.name ?? t`Someone`} photoUrl={person.avatarUrl ?? undefined} avatarColor={person.avatarColor ?? '#3B82F6'} isPledger={person.hasPledged} size="sm" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.name ?? t`Someone`}</span>
      {person.isGuest && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground" data-testid="guest-label">{GUEST_LABEL}</span>}
      <Button size="sm" className="min-h-10" onClick={onLetIn} aria-busy={busy} disabled={busy}><Trans>Let in</Trans></Button>
      <Button size="sm" variant="outline" className="min-h-10" onClick={onDecline} aria-busy={busy} disabled={busy}><Trans>Decline</Trans></Button>
    </li>
  );
}

export function MeetingWaitingBar({ conversationId, className }: { conversationId: string; className?: string }) {
  useLanguage();
  const chat = useChat();
  const { info, reload } = useMeetingInfo(conversationId);
  const host = info?.isHost === true;
  useHostRecheck(host, reload);
  const visible = usePageVisible();
  const { people, notices, busy, allBusy, admit, deny } = useMeetingWaiting(conversationId, host && visible);
  const [open, setOpen] = useState(false);

  if (!host || (people.length === 0 && notices.length === 0)) return null;

  const onAdmitted = () => void chat.refresh(); // the meeting's derived title changes with its members

  return (
    <div className={cn('border-b bg-blue-50 px-3 py-1 text-foreground', className)} data-testid="meeting-waiting-bar">
      {people.length > 0 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('flex min-h-11 w-full items-center gap-2 text-left text-sm font-medium text-blue-700', HOVER, FOCUS_RING)}>
          <span className="flex-1"><Trans>{people.length} waiting · Let in</Trans></span>
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
      )}
      {open && people.length > 0 && (
        <ul aria-label={t`Waiting to join`}>
          {people.map((p) => (
            <Row key={p.profileId} person={p} busy={allBusy || busy.has(p.profileId)} onLetIn={() => void admit(p, onAdmitted)} onDecline={() => void deny(p)} />
          ))}
        </ul>
      )}
      {notices.map((n, i) => <p key={`${i}-${n}`} role="alert" className={cn('py-1 text-sm', !isInformation(n) && 'text-red-700')} data-testid="waiting-notice">{n}</p>)}
    </div>
  );
}
