/**
 * @file AddGroupPeopleDialog.tsx
 * @description P1800: the host's Add people from a group's menu: the same picker as New group; current members show
 * "In group" and cannot be chosen; at most the free places can be chosen. Refused people stay named in one line.
 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { addGroupPeople, GroupLimitError } from '@/app/data/group-service';
import { getMeetingMemberIds } from '@/app/data/meeting-people-service';
import { getMeetingInfo } from '@/app/data/meeting-service';
import { FOCUS_RING } from '../chat-kit';
import { meetingInfoChanged } from '../meeting/use-meeting-info';
import { GroupPicker, type Chosen } from './GroupPicker';
import { GROUP_COPY, GROUP_MAX_CHOSEN } from './group-copy';
import { GROUP_SHEET } from './NewGroupDialog';
import { refusalNotes } from './refusal-notes';

export function AddGroupPeopleDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [members, setMembers] = useState<ReadonlySet<string>>(new Set());
  const [free, setFree] = useState(GROUP_MAX_CHOSEN);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Array<{ key: string; text: string }>>([]);

  useEffect(() => {
    let live = true;
    getMeetingMemberIds(conversationId).then((ids) => live && setMembers(new Set(ids)), () => {});
    Promise.resolve(getMeetingInfo(conversationId)).then((i) => live && i && setFree(Math.max(0, i.cap - i.members)), () => {});
    return () => {
      live = false;
    };
  }, [conversationId]);

  const add = async () => {
    if (busy) return;
    setBusy(true);
    setNotes([]);
    try {
      const refused = await addGroupPeople(conversationId, chosen.map((c) => ({ id: c.id, handle: c.handle })));
      meetingInfoChanged(conversationId);
      if (refused.length === 0) return onClose();
      const refusedIds = new Set(refused.map((r) => r.id));
      setNotes(refusalNotes(refused, chosen));
      setChosen(chosen.filter((c) => refusedIds.has(c.id)));
      setMembers((cur) => new Set([...cur, ...chosen.filter((c) => !refusedIds.has(c.id)).map((c) => c.id)]));
    } catch (e) {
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
        <GroupPicker members={members} maxChosen={free} busy={busy} notes={notes} submitLabel={GROUP_COPY.addPeople} onSubmit={() => void add()} chosen={chosen} setChosen={setChosen} />
      </DialogContent>
    </Dialog>
  );
}
