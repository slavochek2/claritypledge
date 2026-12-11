/**
 * @file AddGroupPeopleDialog.tsx
 * @description P1800: the host's Add people from a group's menu: the same picker as New group; current members show
 * "In group" and cannot be chosen; at most the free places can be chosen. Refused people stay named in one line.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { addGroupPeople, GroupLimitError } from '@/app/data/group-service';
import { getMeetingMemberIds } from '@/app/data/meeting-people-service';
import { getMeetingInfo } from '@/app/data/meeting-service';
import { FOCUS_RING, InlineError } from '../chat-kit';
import { meetingInfoChanged } from '../meeting/use-meeting-info';
import { GroupPicker, type Chosen } from './GroupPicker';
import { GROUP_COPY } from './group-copy';
import { GROUP_SHEET } from './NewGroupDialog';
import { groupRefusalNotes } from './refusal-notes';

const NO_MEMBERS: ReadonlySet<string> = new Set();

export function AddGroupPeopleDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [members, setMembers] = useState<ReadonlySet<string> | null>(null);
  const [cap, setCap] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Array<{ key: string; text: string }>>([]);

  const alive = useRef(true);
  /** Counts loads: only the latest may set the state, so a stale answer after Retry is ignored. */
  const generation = useRef(0);
  const load = useCallback(() => {
    setLoadFailed(false);
    const gen = ++generation.current;
    const latest = () => alive.current && gen === generation.current;
    const failed = () => latest() && setLoadFailed(true);
    getMeetingMemberIds(conversationId).then((ids) => latest() && setMembers(new Set(ids)), failed);
    Promise.resolve(getMeetingInfo(conversationId)).then((i) => latest() && i && setCap(i.cap), failed);
  }, [conversationId]);
  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const ready = members !== null && cap !== null;
  /** The cap minus the people already in the group; the picker takes the chosen ones off again. */
  const free = ready ? Math.max(0, cap - members.size) : 0;

  const add = async () => {
    if (busy) return;
    setBusy(true);
    setNotes([]);
    try {
      const refused = await addGroupPeople(conversationId, chosen.map((c) => ({ id: c.id, handle: c.handle })));
      meetingInfoChanged(conversationId);
      if (!alive.current) return;
      if (refused.length === 0) return onClose();
      // Always reconcile: whoever joined leaves the chosen list and counts as a member, even when others were refused.
      // A daily-limit refusal is the limit's fault, not the person's: it reads as the limit line, not "can't be added".
      // 'member' = they joined meanwhile: that is a success, shown "In group", not a refusal.
      const joined = new Set(refused.filter((r) => r.reason === 'member').map((r) => r.id));
      const refusedIds = new Set(refused.filter((r) => r.reason !== 'member').map((r) => r.id));
      setNotes(groupRefusalNotes(refused.filter((r) => r.reason !== 'member'), chosen));
      // A 'full' refusal is the server saying no place is left: the picker shows the group full without another read.
      if (refused.some((r) => r.reason === 'full')) setCap(0);
      // Only people held back by the daily limit stay chosen (they can be tried again tomorrow); the others are named in
      // the note and leave the list, so no submit is offered that the server will refuse again.
      setChosen(chosen.filter((c) => refused.some((r) => r.id === c.id && r.reason === 'too_many')));
      setMembers((cur) => new Set([...(cur ?? []), ...joined, ...chosen.filter((c) => !refusedIds.has(c.id)).map((c) => c.id)]));
    } catch (e) {
      if (!alive.current) return;
      setNotes([{ key: 'failed', text: e instanceof GroupLimitError ? GROUP_COPY.limit : GROUP_COPY.addFailed }]);
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={GROUP_SHEET} hideCloseButton data-testid="add-group-people" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader className="flex min-h-14 shrink-0 flex-row items-center gap-2 space-y-0 border-b px-4 py-2 text-left">
          <DialogTitle className="min-w-0 flex-1 truncate text-base">{GROUP_COPY.addPeople}</DialogTitle>
          <DialogDescription className="sr-only">Choose people to add to this group.</DialogDescription>
          <DialogClose asChild>
            <button type="button" aria-label="Close" className={cn('-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent', FOCUS_RING)}>
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </DialogClose>
        </DialogHeader>
        {loadFailed && !ready && <InlineError what="the group" compact onRetry={load} />}
        <GroupPicker members={members ?? NO_MEMBERS} maxChosen={free} ready={ready} busy={busy} notes={notes} submitLabel={GROUP_COPY.addPeople} onSubmit={() => void add()} chosen={chosen} setChosen={setChosen} />
      </DialogContent>
    </Dialog>
  );
}
