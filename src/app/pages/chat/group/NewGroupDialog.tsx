/**
 * @file NewGroupDialog.tsx
 * @description P1800: New group, in Telegram's order. Step 1: an optional name (60 characters) and Next. Step 2: Add
 * people (GroupPicker) with Create once someone is chosen. Create opens the new chat; anyone refused is named in one
 * line to the adder; when nobody could be added the picker stays open with the people still chosen.
 * Full screen on a phone, a dialog from sm up.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { createGroup, getGroupFreePlaces, GroupLimitError } from '@/app/data/group-service';
import { FOCUS_RING, InlineError } from '../chat-kit';
import { useChatNavigate } from '../chat-hooks';
import { ensureChatListed } from '../ensure-chat-listed';
import { useChat } from '../chat-state';
import { chatPath } from '../chat-view-model';
import { GroupPicker, type Chosen } from './GroupPicker';
import { GROUP_COPY, NAME_MAX } from './group-copy';
import { offerInvite, takeInviteOffer } from './invite-offer';
import { groupRefusalNotes, refusalNotes } from './refusal-notes';

/** Full height on a phone, a centred dialog from sm up (same sheet as New message). */
export const GROUP_SHEET =
  'left-0 top-0 flex h-[100dvh] max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 ' +
  'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:pt-0 sm:pb-0 ' +
  'data-[state=open]:!zoom-in-100 data-[state=open]:!slide-in-from-left-0 data-[state=open]:!slide-in-from-top-0 ' +
  'data-[state=closed]:!zoom-out-100 data-[state=closed]:!slide-out-to-left-0 data-[state=closed]:!slide-out-to-top-0 ' +
  'sm:left-[50%] sm:top-[50%] sm:h-[min(640px,85dvh)] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border';

const NO_MEMBERS: ReadonlySet<string> = new Set();

export function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const go = useChatNavigate();
  const { chats, refresh } = useChat();
  const [step, setStep] = useState<'name' | 'people'>('name');
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Array<{ key: string; text: string }>>([]);
  /** The people one can choose (the call limit minus the creator), from the server; null until loaded. */
  const [places, setPlaces] = useState<number | null>(null);
  const [placesFailed, setPlacesFailed] = useState(false);
  const alive = useRef(true);
  const loadPlaces = useCallback(() => {
    setPlacesFailed(false);
    getGroupFreePlaces().then(
      (n) => alive.current && setPlaces(n),
      () => alive.current && setPlacesFailed(true),
    );
  }, []);
  useEffect(() => {
    alive.current = true;
    loadPlaces();
    return () => {
      alive.current = false;
    };
  }, [loadPlaces]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setNotes([]);
    try {
      const r = await createGroup(name, chosen.map((c) => ({ id: c.id, handle: c.handle })));
      if (!alive.current) return;
      if (!r.conversationId) {
        // People refused for who they are leave the list; people held back only by the daily limit stay chosen
        // (the limit is the reason, not them), and the limit line says so.
        const personal = new Set(r.refused.filter((x) => x.reason !== 'too_many').map((x) => x.id));
        const limited = personal.size < r.refused.length;
        setChosen(chosen.filter((c) => !personal.has(c.id)));
        setNotes(limited ? groupRefusalNotes(r.refused, chosen) : [{ key: 'none', text: GROUP_COPY.nothingCreated }]);
        setBusy(false);
        return;
      }
      // The server just made this chat, so it is opened whatever the list read says: the "added" lines' live update
      // starts its own list refresh, which supersedes this one (refresh() then answers null), and the conversation
      // page re-reads a chat missing from the list itself (P1803).
      await ensureChatListed({ chats, refresh }, r.conversationId);
      if (!alive.current) return;
      // Some people were added: one toast for the rest. When the daily limit held someone back it says how many were
      // added and points at the invite link, which the sheet below opens anyway.
      const limited = r.refused.some((x) => x.reason === 'too_many');
      // Added = chosen people the server did not refuse ('member' means they were already in, also not "added now").
      const added = chosen.filter((c) => !r.refused.some((x) => x.id === c.id)).length;
      const lines = limited
        ? [added > 0 ? GROUP_COPY.limitPartial(added) : GROUP_COPY.limit, ...refusalNotes(r.refused.filter((x) => x.reason !== 'too_many'), chosen).map((l) => l.text)]
        : groupRefusalNotes(r.refused, chosen).map((l) => l.text);
      if (lines.length) toast.error(lines.join(' '));
      // The invite sheet (link + QR) opens once in the new chat; it takes focus, so the composer is not focused.
      // Offered only when the chat opens now, so the sheet never pops up unprompted on a later visit.
      offerInvite(r.conversationId);
      if (go(chatPath(r.conversationId)) === 'none') takeInviteOffer(r.conversationId);
      onClose();
    } catch (e) {
      if (!alive.current) return;
      setNotes([{ key: 'failed', text: e instanceof GroupLimitError ? GROUP_COPY.limit : GROUP_COPY.createFailed }]);
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={GROUP_SHEET} hideCloseButton data-testid="new-group" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader className="flex min-h-14 shrink-0 flex-row items-center gap-2 space-y-0 border-b px-4 py-2 text-left">
          {step === 'people' && (
            <button type="button" aria-label="Back" disabled={busy} onClick={() => setStep('name')} className={cn('-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-accent', FOCUS_RING)}>
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <DialogTitle className="min-w-0 flex-1 truncate text-base">{step === 'name' ? GROUP_COPY.newGroup : GROUP_COPY.addPeople}</DialogTitle>
          <DialogDescription className="sr-only">Name the group, then choose the people to add.</DialogDescription>
          <DialogClose asChild>
            <button type="button" aria-label="Close" className={cn('-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent', FOCUS_RING)}>
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </DialogClose>
        </DialogHeader>
        {step === 'name' ? (
          <form
            className="flex flex-col gap-4 px-4 py-4"
            onSubmit={(e) => {
              e.preventDefault();
              setStep('people');
            }}
          >
            <input
              type="text"
              autoFocus
              value={name}
              maxLength={NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              placeholder={GROUP_COPY.namePlaceholder}
              aria-label={GROUP_COPY.namePlaceholder}
              className="min-h-12 border-b bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-700"
            />
            <Button type="submit" className="min-h-11 self-end px-6">{GROUP_COPY.next}</Button>
          </form>
        ) : (
          <>
          {placesFailed && places === null && <InlineError what="the group" compact onRetry={loadPlaces} />}
          <GroupPicker
            members={NO_MEMBERS}
            maxChosen={places ?? 0}
            ready={places !== null}
            busy={busy}
            notes={notes}
            submitLabel={GROUP_COPY.create}
            onSubmit={() => void create()}
            chosen={chosen}
            setChosen={setChosen}
          />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
