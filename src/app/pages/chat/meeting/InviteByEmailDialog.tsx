/**
 * @file InviteByEmailDialog.tsx
 * @description P1748 §4: the host invites by email. The field clears after a send and the dialog stays open for another.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { sendMeetingInvite } from '@/app/data/meeting-service';
import { INVITE_MESSAGES, MEETING_COPY, invitedText } from './meeting-copy';

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function InviteByEmailDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);

  const send = async () => {
    const address = email.trim();
    if (!EMAIL_SHAPE.test(address)) {
      setNote({ text: INVITE_MESSAGES.bad_email, ok: false });
      return;
    }
    setBusy(true);
    setNote(null);
    let result: Awaited<ReturnType<typeof sendMeetingInvite>>;
    try {
      result = await sendMeetingInvite(conversationId, address);
    } catch {
      result = 'failed';
    }
    setBusy(false);
    if (result === 'sent') {
      setNote({ text: invitedText(address), ok: true });
      setEmail('');
    } else setNote({ text: INVITE_MESSAGES[result], ok: false });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-lg sm:max-w-sm">
        <DialogHeader className="text-left">
          <DialogTitle>{MEETING_COPY.inviteByEmail}</DialogTitle>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void send();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="invite-email">{MEETING_COPY.emailLabel}</Label>
            <Input
              id="invite-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-11"
            />
          </div>
          {note && (
            <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'text-sm text-green-700' : 'text-sm text-red-700'} data-testid="invite-note">
              {note.text}
            </p>
          )}
          <Button type="submit" className="min-h-11 w-full" aria-busy={busy} disabled={busy}>
            {MEETING_COPY.sendInvite}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
