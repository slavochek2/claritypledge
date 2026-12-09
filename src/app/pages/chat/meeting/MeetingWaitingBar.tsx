/**
 * @file MeetingWaitingBar.tsx
 * @description P1748 §5/§8: the host's waiting list, "{n} waiting · Let in". Read every few seconds while mounted and the
 * tab is in front; nothing renders for anyone but the host or when nobody waits. There is no push (Technical Design).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { cn } from '@/lib/utils';
import { declineAsk, getWaiting, letIn, type WaitingPerson } from '@/app/data/meeting-service';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { usePageVisible } from '../chat-hooks';
import { useChat } from '../chat-state';
import { MEETING_COPY, cantJoinText } from './meeting-copy';
import { useMeetingInfo } from './use-meeting-info';

export const WAITING_POLL_MS = 4000;
/** How often a member who is not the host re-reads whether they are now (the host left while the meeting was open). */
export const HOST_RECHECK_MS = 20000;

function useHostRecheck(host: boolean, reload: () => void) {
  const visible = usePageVisible();
  useEffect(() => {
    if (host || !visible) return;
    const t = window.setInterval(reload, HOST_RECHECK_MS);
    return () => window.clearInterval(t);
  }, [host, visible, reload]);
}

function useWaiting(conversationId: string, on: boolean) {
  const visible = usePageVisible();
  const [people, setPeople] = useState<WaitingPerson[]>([]);
  const refresh = useCallback(async () => {
    try {
      setPeople(await getWaiting(conversationId));
    } catch {
      /* keep what is shown; the next read tries again */
    }
  }, [conversationId]);
  useEffect(() => {
    if (!on || !visible) return;
    void refresh();
    const t = window.setInterval(() => void refresh(), WAITING_POLL_MS);
    return () => window.clearInterval(t);
  }, [on, visible, refresh]);
  return { people, setPeople, refresh };
}

function Row({ person, busy, onLetIn, onDecline }: { person: WaitingPerson; busy: boolean; onLetIn: () => void; onDecline: () => void }) {
  return (
    <li className="flex min-h-12 items-center gap-2 py-1">
      <GravatarAvatar name={person.name ?? 'Someone'} photoUrl={person.avatarUrl ?? undefined} avatarColor={person.avatarColor ?? '#3B82F6'} isPledger={person.hasPledged} size="sm" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.name ?? 'Someone'}</span>
      <Button size="sm" className="min-h-10" onClick={onLetIn} aria-busy={busy} disabled={busy}>Let in</Button>
      <Button size="sm" variant="outline" className="min-h-10" onClick={onDecline} aria-busy={busy} disabled={busy}>Decline</Button>
    </li>
  );
}

export function MeetingWaitingBar({ conversationId, className }: { conversationId: string; className?: string }) {
  const chat = useChat();
  const { info, reload } = useMeetingInfo(conversationId);
  const host = info?.isHost === true;
  useHostRecheck(host, reload);
  const { people, setPeople, refresh } = useWaiting(conversationId, host);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inflight = useRef(new Set<string>());

  if (!host || (people.length === 0 && !notice)) return null;

  const drop = (id: string) => setPeople((p) => p.filter((x) => x.profileId !== id));

  const admit = async (person: WaitingPerson) => {
    if (inflight.current.has(person.profileId)) return;
    inflight.current.add(person.profileId);
    setBusyId(person.profileId);
    setNotice(null);
    try {
      const result = await letIn(conversationId, person.profileId);
      if (result === 'ok') {
        drop(person.profileId);
        void chat.refresh(); // the meeting's derived title changes with its members
      }
      else if (result === 'blocked') {
        setNotice(cantJoinText(person.name));
        drop(person.profileId);
      } else if (result === 'full') setNotice(MEETING_COPY.full);
      else await refresh();
    } catch {
      setNotice(MEETING_COPY.letInFailed);
    }
    inflight.current.delete(person.profileId);
    setBusyId(null);
  };

  const decline = async (person: WaitingPerson) => {
    if (inflight.current.has(person.profileId)) return;
    inflight.current.add(person.profileId);
    setBusyId(person.profileId);
    setNotice(null);
    try {
      await declineAsk(conversationId, person.profileId);
      drop(person.profileId);
    } catch {
      setNotice(MEETING_COPY.letInFailed);
    }
    inflight.current.delete(person.profileId);
    setBusyId(null);
  };

  return (
    <div className={cn('border-b bg-blue-50 px-3 py-1 text-foreground', className)} data-testid="meeting-waiting-bar">
      {people.length > 0 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('flex min-h-11 w-full items-center gap-2 text-left text-sm font-medium text-blue-700', HOVER, FOCUS_RING)}>
          <span className="flex-1">{people.length} waiting · Let in</span>
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </button>
      )}
      {open && people.length > 0 && (
        <ul aria-label="Waiting to join">
          {people.map((p) => (
            <Row key={p.profileId} person={p} busy={busyId === p.profileId} onLetIn={() => void admit(p)} onDecline={() => void decline(p)} />
          ))}
        </ul>
      )}
      {notice && <p role="alert" className="py-1 text-sm text-red-700" data-testid="waiting-notice">{notice}</p>}
    </div>
  );
}
