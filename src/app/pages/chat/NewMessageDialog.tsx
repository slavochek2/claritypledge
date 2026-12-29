/**
 * @file NewMessageDialog.tsx
 * @description P1512/P1751: the "+" next to the chat search. A "New message" picker: a search field,
 * My code and Invite a Clarity Partner, exact-@handle lookup (any non-blocked human member), and
 * the alphabetical list of connected people plus the admin. Picking someone opens or starts a 1:1.
 *
 * A dialog from sm up and a full-height sheet on a phone. Escape or Close gives focus back to the "+".
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { Search, X } from 'lucide-react';
import { ContactCodeSheet } from '@/app/components/chat/contact-code-sheet';
import { NewMessageResults, NewMessageTopRows } from './new-message-rows';
import { startDmByHandle, type HandleMatch } from '@/app/data/contact-code-service';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { startDm, type ChatPerson } from '@/app/data/chat-service';
import { FOCUS_RING } from './chat-kit';
import { NewGroupDialog } from './group/NewGroupDialog';
import { focusOpenComposer, requestComposerFocus, useChatNavigate } from './chat-hooks';
import { ensureChatListed } from './ensure-chat-listed';
import { useChat } from './chat-state';
import { chatErrorText, chatPath } from './chat-view-model';
import { useNewMessageSearch } from './use-new-message-search';

// eslint-disable-next-line react-refresh/only-export-components
export { PICKER_TIMEOUT_MS } from './use-new-message-search';

/** Full height on a phone, a centred dialog from sm up (the primitive's zoom / slide is switched off so the sheet does not shrink as it opens). */
const SHEET =
  'left-0 top-0 flex h-[100dvh] max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 ' +
  // On a phone the sheet reaches under the notch and the home bar: keep its header and its last row clear of both.
  'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:pt-0 sm:pb-0 ' +
  'data-[state=open]:!zoom-in-100 data-[state=open]:!slide-in-from-left-0 data-[state=open]:!slide-in-from-top-0 ' +
  'data-[state=closed]:!zoom-out-100 data-[state=closed]:!slide-out-to-left-0 data-[state=closed]:!slide-out-to-top-0 ' +
  'sm:left-[50%] sm:top-[50%] sm:h-[min(640px,85dvh)] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border';

export function NewMessageDialog({
  returnFocus,
  onClose,
}: {
  /** The "+" that opened this, given focus back on close. */
  returnFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  useLanguage();
  const go = useChatNavigate();
  const { chats, refresh } = useChat();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [starting, setStarting] = useState<string | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const q = query.trim();
  const { peopleState, handleState, busy, retry } = useNewMessageSearch(q);

  const alive = useRef(true);
  const picked = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const openChat = async (key: string, resolveId: () => Promise<string>) => {
    setStarting(key);
    try {
      const id = await resolveId();
      if (!alive.current) return;
      const listed = await ensureChatListed({ chats, refresh }, id);
      if (!alive.current) return;
      if (listed !== 'listed') {
        toast.error(t`Could not open this chat. Try again.`);
        setStarting(null);
        return;
      }
      picked.current = true;
      if (go(chatPath(id)) !== 'none') requestComposerFocus(id);
      onClose();
    } catch (e) {
      if (!alive.current) return;
      toast.error(chatErrorText(e, t`Could not start this chat.`));
      setStarting(null);
    }
  };

  // P1751: always call startDm(person.id) so a freshly blocked user or agent fails closed on the server.
  const pick = (person: ChatPerson) => void openChat(person.id, () => startDm(person.id));
  const openHandleHit = (hit: HandleMatch) => void openChat(hit.id, () => startDmByHandle(hit.slug, hit.id));

  // P1800: New group replaces this picker (its own full-height sheet), closing both when done.
  if (groupOpen) return <NewGroupDialog onClose={onClose} />;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={SHEET}
        hideCloseButton
        data-testid="new-message"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (picked.current) focusOpenComposer();
          else returnFocus.current?.focus();
        }}
      >
        {/* Title and Close share one row, Close vertically centred on it: ghost until hovered, a 40px target, like the Me sheet's. */}
        <DialogHeader className="flex min-h-14 shrink-0 flex-row items-center justify-between gap-2 space-y-0 border-b px-4 py-2 text-left">
          <DialogTitle className="min-w-0 truncate text-base"><Trans>New message</Trans></DialogTitle>
          <DialogDescription className="sr-only"><Trans>Search by exact @handle, or choose someone from your groups, events or partnerships.</Trans></DialogDescription>
          <DialogClose asChild>
            <button
              type="button"
              aria-label={t`Close`}
              className={cn('-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground', FOCUS_RING)}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </DialogClose>
        </DialogHeader>
        <div className="shrink-0 px-3 pt-3">
          <label className="flex min-h-11 items-center gap-2 rounded-full bg-muted px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <input
              ref={input}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t`Search people`}
              aria-label={t`Search people`}
              className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
        </div>
        <NewMessageTopRows onMyCode={() => setCodeOpen(true)} onInvite={onClose} onNewGroup={() => setGroupOpen(true)} />
        <NewMessageResults
          query={q}
          peopleState={peopleState}
          handleState={handleState}
          busy={busy}
          disabled={starting !== null}
          onPickPerson={pick}
          onPickHandle={openHandleHit}
          onRetry={retry}
        />
        <ContactCodeSheet open={codeOpen} onOpenChange={setCodeOpen} />
      </DialogContent>
    </Dialog>
  );
}
