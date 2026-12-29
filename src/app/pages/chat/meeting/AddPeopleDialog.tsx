/**
 * @file AddPeopleDialog.tsx
 * @description P1820 §5: the host's Add people, as Google Meet draws it. One "Invite" tab, a field for a name or an
 * email, and suggestions: the people New message lists (shared groups, events, partnerships), each with a checkbox.
 * A typed email adds an "Invite {email}" row (P1748's email invite). Add adds the chosen people at once and sends
 * the chosen invites; the dialog closes when all went through, otherwise it stays with a line for each refusal.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { FOCUS_RING, InlineError } from '../chat-kit';
import { useNewMessageSearch } from '../use-new-message-search';
import { EmailPickRow, PersonPickRow } from './add-people-rows';
import { MEETING_COPY } from './meeting-copy';
import { EMAIL_SHAPE, useAddPeople } from './use-add-people';

export function AddPeopleDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const q = query.trim();
  const typedEmail = EMAIL_SHAPE.test(q) ? q.toLowerCase() : null;
  const { peopleState, retry } = useNewMessageSearch(typedEmail ? '' : q);
  const pick = useAddPeople(conversationId);
  const chosen = pick.people.length + pick.emails.length;
  const emailRows = typedEmail && !pick.emails.includes(typedEmail) ? [...pick.emails, typedEmail] : pick.emails;
  const people = peopleState.status === 'ready' ? peopleState.people.filter((p) => !pick.hidden.has(p.id)) : [];
  // Choosing the email being typed clears the field, so the suggestions come back and another can be typed.
  const toggleEmail = (e: string) => {
    if (e === typedEmail && !pick.emails.includes(e)) setQuery('');
    pick.toggleEmail(e);
  };

  const add = async () => {
    const { done, notes } = await pick.add();
    if (!done) return;
    notes.forEach((n) => n.ok && toast.success(n.text));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pick.busy && onClose()}>
      <DialogContent
        hideCloseButton
        className="flex h-[min(640px,90dvh)] w-[calc(100vw-2rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-xl p-0"
        data-testid="add-people"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <DialogHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 px-6 pb-2 pt-5 text-left">
          <DialogTitle className="text-xl font-normal">{MEETING_COPY.addPeople}</DialogTitle>
          <DialogDescription className="sr-only"><Trans>Choose people you know, or type an email to invite someone new.</Trans></DialogDescription>
          <DialogClose asChild>
            <button type="button" aria-label={t`Close`} className={cn('-mr-2 flex h-10 w-10 items-center justify-center rounded-full hover:bg-accent', FOCUS_RING)}>
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </DialogClose>
        </DialogHeader>
        <div data-testid="add-people-invite-tab" className="mx-6 flex min-h-12 shrink-0 items-center justify-center gap-2 border-b-2 border-blue-700 text-sm font-medium text-blue-700">
          <UserPlus className="h-5 w-5" aria-hidden="true" />
          {MEETING_COPY.inviteTab}
        </div>
        <input
          ref={input}
          type="text"
          inputMode="email"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter chooses the email being typed, as pressing its Invite row would.
            if (e.key !== 'Enter' || !typedEmail) return;
            e.preventDefault();
            if (!pick.emails.includes(typedEmail)) toggleEmail(typedEmail);
            else setQuery('');
          }}
          placeholder={MEETING_COPY.addField}
          aria-label={MEETING_COPY.addField}
          className="mx-6 min-h-14 shrink-0 border-b bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-700"
        />
        <div className="min-h-0 flex-1 overflow-y-auto py-2">
          {emailRows.length > 0 && (
            <ul>
              {emailRows.map((e) => (
                <EmailPickRow key={e} email={e} checked={pick.emails.includes(e)} disabled={pick.busy} onToggle={() => toggleEmail(e)} />
              ))}
            </ul>
          )}
          {!typedEmail && (
            <>
              <p className="px-6 pb-1 pt-3 text-sm font-medium text-muted-foreground">{MEETING_COPY.suggestions}</p>
              {peopleState.status === 'loading' && (
                <div role="status" aria-label={t`Loading people`} className="flex flex-col gap-3 px-6 py-3" data-testid="add-people-loading">
                  {[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full rounded-lg" />)}
                </div>
              )}
              {peopleState.status === 'error' && <InlineError message={t`Could not load people. Try again.`} onRetry={retry} compact />}
              {peopleState.status === 'ready' && people.length === 0 && <p className="px-6 py-6 text-center text-sm text-muted-foreground">{MEETING_COPY.noOne}</p>}
              {people.length > 0 && (
                <ul data-testid="add-people-suggestions">
                  {people.map((p) => (
                    <PersonPickRow
                      key={p.id}
                      person={p}
                      inMeeting={pick.members.has(p.id)}
                      checked={pick.people.some((x) => x.id === p.id)}
                      disabled={pick.busy}
                      onToggle={() => pick.togglePerson(p)}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
        {(chosen > 0 || pick.notes.length > 0) && (
          <div className="flex shrink-0 flex-col gap-2 border-t px-6 py-4">
            {pick.notes.map((n) => (
              <p key={n.key} role={n.ok ? 'status' : 'alert'} className={n.ok ? 'text-sm text-green-700' : 'text-sm text-red-700'} data-testid="add-people-note">
                {n.text}
              </p>
            ))}
            {chosen > 0 && (
              <Button className="min-h-11 self-end px-6" aria-busy={pick.busy} disabled={pick.busy} onClick={() => void add()}>
                {pick.busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                {MEETING_COPY.add}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
