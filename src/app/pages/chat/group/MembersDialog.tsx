/**
 * @file MembersDialog.tsx
 * @description P1800: the group's member list. The host also sees "Remove" beside each other person.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/auth';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { getGroupCreator, removeFromGroup } from '@/app/data/group-service';
import { getMeetingMemberIds } from '@/app/data/meeting-people-service';
import { ConfirmDialog } from '../ChatDialogs';
import { InlineError, PersonMark } from '../chat-kit';
import { meetingInfoChanged, useMeetingInfo } from '../meeting/use-meeting-info';
import { GROUP_COPY, removeLabel } from './group-copy';

export function MembersDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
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

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const loaded = await getChatAuthors(await getMeetingMemberIds(conversationId));
      if (alive.current) setPeople(loaded);
    } catch {
      if (alive.current) setLoadFailed(true);
    }
  }, [conversationId]);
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
    } catch {
      if (alive.current) setError(GROUP_COPY.removeFailed);
    }
    if (alive.current) setRemoving(null);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && removing === null && onClose()}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100vw-2rem)] flex-col rounded-lg sm:max-w-sm" data-testid="group-members">
        <DialogHeader className="text-left">
          <DialogTitle>{people && info?.cap ? GROUP_COPY.membersCount(people.length, info.cap) : GROUP_COPY.members}</DialogTitle>
          <DialogDescription className="sr-only">The people in this group.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {loadFailed && <InlineError what="members" compact onRetry={() => void load()} />}
        {people === null && !loadFailed && (
          <div role="status" aria-label="Loading members" className="space-y-3 py-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <Skeleton className="h-4 w-40" />
              </div>
            ))}
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={GROUP_COPY.members}>
          {(people ?? []).map((p) => (
            <li key={p.id} className="flex min-h-14 items-center gap-3" data-testid="group-member">
              <PersonMark person={p} size="sm" />
              {/* Only the name truncates: the label stays whole on a narrow phone. */}
              <span className="flex min-w-0 flex-1 items-baseline gap-2 text-[15px] text-foreground">
                <span className="min-w-0 truncate" title={p.name}>{p.name}</span>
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
