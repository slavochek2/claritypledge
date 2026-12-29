/**
 * @file RenameDialog.tsx
 * @description P1800: the host's Rename: up to 60 characters; clearing the name goes back to members' names. The field opens
 * with the group's own name (its title, never the members'-names fallback); saving it unchanged does nothing.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getConversation } from '@/app/data/chat-service';
import { renameGroup } from '@/app/data/group-service';
import { InlineError } from '../chat-kit';
import { useChat } from '../chat-state';
import { GROUP_COPY, NAME_MAX } from './group-copy';

export function RenameDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  useLanguage();
  const chat = useChat();
  /** The explicit title as loaded; null until it is known. */
  const [initial, setInitial] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [loadFailed, setLoadFailed] = useState(false);
  /** A second read landing late (StrictMode, a double Retry) must not overwrite what was typed. */
  const loaded = useRef(false);
  const loadTitle = useCallback(() => {
    setLoadFailed(false);
    getConversation(conversationId).then(
      (c) => {
        if (!alive.current || loaded.current) return;
        loaded.current = true;
        setInitial(c?.title?.trim() ?? '');
        setName(c?.title ?? '');
      },
      () => alive.current && setLoadFailed(true),
    );
  }, [conversationId]);
  useEffect(() => {
    loadTitle();
  }, [loadTitle]);
  /** Synchronous guard: Enter pressed twice before the re-render must not send a second rename. */
  const saving = useRef(false);
  const save = async () => {
    if (saving.current || busy || initial === null) return;
    if (name.trim() === initial) return onClose();
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await renameGroup(conversationId, name);
      await chat.refresh();
      if (!alive.current) return;
      onClose();
    } catch {
      if (!alive.current) return;
      saving.current = false;
      setError(GROUP_COPY.renameFailed);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-lg sm:max-w-sm" data-testid="group-rename">
        <DialogHeader className="text-left">
          <DialogTitle>{GROUP_COPY.rename}</DialogTitle>
          <DialogDescription className="sr-only"><Trans>Change the group name. Leave it empty to show the members' names.</Trans></DialogDescription>
        </DialogHeader>
        {loadFailed && initial === null && <InlineError message={t`Could not load the group name. Try again.`} compact onRetry={loadTitle} />}
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
        <input
          type="text"
          value={name}
          disabled={initial === null}
          maxLength={NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder={GROUP_COPY.namePlaceholder}
          aria-label={GROUP_COPY.namePlaceholder}
          className="min-h-12 border-b bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-700"
        />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button type="submit" className="min-h-11 self-end px-6" aria-busy={busy} disabled={busy || initial === null}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {GROUP_COPY.save}
        </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
