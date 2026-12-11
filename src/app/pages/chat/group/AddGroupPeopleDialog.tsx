/**
 * @file AddGroupPeopleDialog.tsx
 * @description P1800: the host's Add people from a group's menu: the same picker as New group; current members show
 * "In group" and cannot be chosen; at most the free places can be chosen. Refused people stay named in one line.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { X } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { addGroupPeople, GroupLimitError } from '@/app/data/group-service';
import { getMeetingMemberIds } from '@/app/data/meeting-people-service';
import { getMeetingInfo } from '@/app/data/meeting-service';
import { FOCUS_RING, InlineError } from '../chat-kit';
import { MeetingLinkDialog } from '../meeting/MeetingLinkDialog';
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
  const [notes, setNotes] = useState<Array<{ key: string; text: string; action?: { label: string; onClick: () => void } }>>([]);
  /** The server said no place is left (a 'full' refusal), whatever the last read of the member list says. */
  const [serverFull, setServerFull] = useState(false);
  /** The invite link replaces the picker (offered when the daily limit held people back); closing it comes back here. */
  const [linkOpen, setLinkOpen] = useState(false);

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
  const free = ready && !serverFull ? Math.max(0, cap - members.size) : 0;
  const isFull = ready && free === 0;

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
      const addedNow = chosen.filter((c) => !refused.some((r) => r.id === c.id)).length;
      // Only 'member' refusals: nothing went wrong. Everyone picked was already in; say so and close.
      if (refusedIds.size === 0) {
        if (addedNow === 0) toast(GROUP_COPY.alreadyIn);
        return onClose();
      }
      // A 'full' refusal is the group-full note (derived below), not a second "can't be added" line.
      const lines = groupRefusalNotes(refused.filter((r) => r.reason !== 'member' && r.reason !== 'full'), chosen);
      if (refused.some((r) => r.reason === 'too_many')) {
        // The limit line says how many were added and offers the invite link for the rest; with nobody added it stays the plain limit line.
        const link = { label: GROUP_COPY.inviteLink, onClick: () => setLinkOpen(true) };
        setNotes(lines.map((l) => (l.key === 'limit' ? { ...l, text: addedNow > 0 ? GROUP_COPY.limitPartial(addedNow) : l.text, action: link } : l)));
      } else {
        setNotes(lines);
      }
      if (refused.some((r) => r.reason === 'full')) setServerFull(true);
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

  if (linkOpen) return <MeetingLinkDialog conversationId={conversationId} onClose={() => setLinkOpen(false)} />;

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
        <GroupPicker members={members ?? NO_MEMBERS} maxChosen={free} ready={ready} busy={busy} notes={isFull && cap !== null ? [...notes, { key: 'full', text: GROUP_COPY.full(cap) }] : notes} submitLabel={GROUP_COPY.addPeople} onSubmit={() => void add()} chosen={chosen} setChosen={setChosen} />
      </DialogContent>
    </Dialog>
  );
}
