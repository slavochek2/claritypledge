/**
 * @file MembersDialog.tsx
 * @description P1800: the group's member list. The host also sees "Remove" beside each other person, and (P1952)
 * "Add people" above the list: its box replaces this one, and closing it comes back to the list read again. P1964: under the
 * members, "Left": who was in and is not now. The count in the title is the members' alone.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/auth';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { getGroupCreator, removeFromGroup } from '@/app/data/group-service';
import { getMeetingMemberIds } from '@/app/data/meeting-people-service';
import { cn } from '@/lib/utils';
import { profilePath } from '@/lib/profile-path';
import { ConfirmDialog } from '../ChatDialogs';
import { FOCUS_RING, InlineError, PersonMark } from '../chat-kit';
import { meetingInfoChanged, useMeetingInfo } from '../meeting/use-meeting-info';
import { GUEST_LABEL } from '../meeting/meeting-copy';
import { AddGroupPeopleDialog } from './AddGroupPeopleDialog';
import { GROUP_COPY, removeLabel } from './group-copy';
import { useLeftPeople, type LeftRow } from './use-left-people';

/** P1857 D125: the picture and the name are one link to the profile; a person without a page keeps the plain name. The chat stays
 *  mounted behind the profile, so the box closes as you go (not when the press opens another tab). */
function PersonLink({ person, onGo }: { person: ChatAuthor; onGo: () => void }) {
  const row = 'flex min-h-11 min-w-0 items-center gap-3 rounded-md';
  const who = (
    <>
      <PersonMark person={person} size="sm" />
      <span className="min-w-0 truncate" title={person.name}>{person.name}</span>
    </>
  );
  if (!person.slug) return <span className={row}>{who}</span>;
  return <Link to={profilePath(person.slug)} data-testid="group-member-link" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) onGo(); }} className={cn(row, 'hover:underline hover:underline-offset-2', FOCUS_RING)}>{who}</Link>;
}

/** P1964: no buttons, and no word on whether they left, their call ended or the host removed them. */
function LeftPart({ rows, onGo }: { rows: LeftRow[]; onGo: () => void }) {
  useLanguage();
  const headingId = useId();
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mt-2 border-t pt-3">
      <h3 id={headingId} className="text-sm font-semibold text-muted-foreground">{GROUP_COPY.left}</h3>
      <ul>
        {rows.map(({ person, isGuest }) => (
          <li key={person.id} className="flex min-h-14 items-center gap-2 text-[15px] text-muted-foreground" data-testid="group-left">
            <PersonLink onGo={onGo} person={person} />
            {isGuest && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" data-testid="guest-label">{GUEST_LABEL}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MembersDialog({ conversationId, onClose, returnFocusRef }: { conversationId: string; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  useLanguage();
  const { session } = useAuth();
  const me = session?.user?.id ?? null;
  const { info } = useMeetingInfo(conversationId);
  const [people, setPeople] = useState<ChatAuthor[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Who made the group; null until known or when the read fails (then no label, no error). */
  const [creatorId, setCreatorId] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        const id = await getGroupCreator(conversationId);
        if (alive.current) setCreatorId(id);
      } catch {
        /* No label is better than an error for a label. */
      }
    })();
  }, [conversationId]);
  const [removing, setRemoving] = useState<string | null>(null);
  /** The person the host is being asked to confirm removing. */
  const [confirming, setConfirming] = useState<ChatAuthor | null>(null);
  const [adding, setAdding] = useState(false);
  /** The Add people box is taking this one's place: closing for that must not send focus to the title. */
  const swapping = useRef(false);

  const { left, readLeft } = useLeftPeople(conversationId);
  const load = useCallback(async () => {
    setLoadFailed(false);
    void readLeft();
    try {
      const loaded = await getChatAuthors(await getMeetingMemberIds(conversationId));
      if (alive.current) setPeople(loaded);
    } catch {
      if (alive.current) setLoadFailed(true);
    }
  }, [conversationId, readLeft]);
  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (p: ChatAuthor) => {
    if (removing) return;
    setRemoving(p.id);
    setError(null);
    try {
      await removeFromGroup(conversationId, p.id);
      meetingInfoChanged(conversationId);
      if (alive.current) setPeople((cur) => cur?.filter((x) => x.id !== p.id) ?? cur);
      void readLeft();
    } catch {
      if (alive.current) setError(GROUP_COPY.removeFailed);
    }
    if (alive.current) setRemoving(null);
  };

  if (adding) {
    return (
      <AddGroupPeopleDialog
        conversationId={conversationId}
        onClose={() => {
          swapping.current = false;
          setAdding(false);
          void load();
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && removing === null && onClose()}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100vw-2rem)] flex-col rounded-lg sm:max-w-sm" data-testid="group-members"
        onCloseAutoFocus={(e) => {
          if (!returnFocusRef) return;
          e.preventDefault();
          if (!swapping.current) returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>{people ? GROUP_COPY.membersCount(people.length) : GROUP_COPY.members}</DialogTitle>
          <DialogDescription className="sr-only"><Trans>The people in this group.</Trans></DialogDescription>
        </DialogHeader>
        {info?.isHost && (
          <Button
            className="mt-2 min-h-10 w-full shrink-0"
            disabled={removing !== null}
            onClick={() => {
              swapping.current = true;
              setAdding(true);
            }}
          >
            <UserPlus aria-hidden="true" />
            {GROUP_COPY.addPeople}
          </Button>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {loadFailed && <InlineError message={t`Could not load members. Try again.`} compact onRetry={() => void load()} />}
        {people === null && !loadFailed && (
          <div role="status" aria-label={t`Loading members`} className="space-y-3 py-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <Skeleton className="h-4 w-40" />
              </div>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul aria-label={GROUP_COPY.members}>
            {(people ?? []).map((p) => (
              <li key={p.id} className="flex min-h-14 items-center gap-3" data-testid="group-member">
                {/* Only the name truncates: the label stays whole on a narrow phone. */}
                <span className="flex min-w-0 flex-1 items-center gap-2 text-[15px] text-foreground">
                  <PersonLink onGo={onClose} person={p} />
                  {p.id === creatorId && <span className="shrink-0 text-xs text-muted-foreground">{GROUP_COPY.creator}</span>}
                </span>
                {info?.isHost && p.id !== me && (
                  <Button variant="outline" className="min-h-10" disabled={removing !== null} aria-label={removeLabel(p.name)} aria-busy={removing === p.id} onClick={() => setConfirming(p)}>
                    {removing === p.id && <Loader2 className="animate-spin" aria-hidden="true" />}
                    {GROUP_COPY.remove}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {/* The two reads can disagree for a moment: a member is never also in Left. */}
          {people && <LeftPart rows={left.filter((l) => !people.some((p) => p.id === l.person.id))} onGo={onClose} />}
        </div>
      </DialogContent>
      {confirming && (
        <ConfirmDialog
          title={GROUP_COPY.removeTitle(confirming.name)}
          description={GROUP_COPY.removeBody}
          confirmLabel={GROUP_COPY.remove}
          onClose={() => setConfirming(null)}
          onConfirm={() => remove(confirming)}
        />
      )}
    </Dialog>
  );
}
