/**
 * @file RenameDialog.tsx
 * @description P1800: the host's Rename: up to 60 characters; clearing the name goes back to members' names.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { renameGroup } from '@/app/data/group-service';
import { useChat } from '../chat-state';
import { GROUP_COPY, NAME_MAX } from './group-copy';

export function RenameDialog({ conversationId, current, onClose }: { conversationId: string; current: string; onClose: () => void }) {
  const chat = useChat();
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await renameGroup(conversationId, name);
      await chat.refresh();
      onClose();
    } catch {
      setError(GROUP_COPY.renameFailed);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-lg sm:max-w-sm" data-testid="group-rename">
        <DialogHeader className="text-left">
          <DialogTitle>{GROUP_COPY.rename}</DialogTitle>
          <DialogDescription className="sr-only">Change the group name. Leave it empty to show the members' names.</DialogDescription>
        </DialogHeader>
        <input
          type="text"
          value={name}
          maxLength={NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder={GROUP_COPY.namePlaceholder}
          aria-label={GROUP_COPY.namePlaceholder}
          className="min-h-12 border-b bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-700"
        />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button className="min-h-11 self-end px-6" disabled={busy} onClick={() => void save()}>{GROUP_COPY.save}</Button>
      </DialogContent>
    </Dialog>
  );
}
