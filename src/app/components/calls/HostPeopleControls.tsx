/**
 * @file HostPeopleControls.tsx
 * @description P1865: the host's controls in the People list: a blue Mute button and a menu with Remove on each other
 * person's row, "Mute all" beside the heading, and the "Removed from this call" section. Each press asks once first (D6).
 */
import { useLanguage } from '@/i18n/use-language';
import { useState, type KeyboardEvent } from 'react';
import { Mic, MoreVertical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { CallPerson } from './use-call-people';
import type { HostPeople } from './use-host-controls';
import { HOST_COPY } from './host-people-copy';

const ICON_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-700 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The panel closes on Escape; a dialog or menu inside it takes its own Escape first. */
const keepEscape = (e: KeyboardEvent) => e.stopPropagation();

/** Design-system rule 7 (two buttons in a popup): the main action is filled, red when it loses something (Remove);
 *  Cancel is ghost. */
function Confirm({ open, onOpenChange, text, extra, confirm, onConfirm, losing = false }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  text: string;
  extra?: string;
  confirm: string;
  onConfirm: () => void;
  losing?: boolean;
}) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideCloseButton onKeyDown={keepEscape} data-testid="host-confirm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="text-base font-medium leading-snug">{text}</DialogTitle>
          {extra && <DialogDescription>{extra}</DialogDescription>}
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="ghost" className="min-h-10" onClick={() => onOpenChange(false)}>{HOST_COPY.cancel}</Button>
          <Button variant={losing ? 'destructive' : 'default'} className="min-h-10" onClick={() => { onOpenChange(false); onConfirm(); }}>{confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** To the right of another person's name: Mute (while their microphone is on) and the menu with Remove. */
export function HostRowControls({ person, host, guest }: { person: CallPerson; host: HostPeople; guest: boolean }) {
  useLanguage();
  const [asking, setAsking] = useState<'mute' | 'remove' | null>(null);
  const { name, identity } = person;
  return (
    <div className="flex shrink-0 items-center pr-1">
      {!person.micMuted && (
        <button type="button" aria-label={HOST_COPY.muteButton(name)} title={HOST_COPY.muteButton(name)} data-testid="host-mute-one" className={ICON_BTN} onClick={() => setAsking('mute')}>
          <Mic className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={HOST_COPY.moreFor(name)} data-testid="host-more" className={ICON_BTN}>
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onKeyDown={keepEscape}>
          <DropdownMenuItem className="min-h-10" onSelect={() => setAsking('remove')}>{HOST_COPY.removeItem}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Confirm
        open={asking === 'mute'}
        onOpenChange={(o) => !o && setAsking(null)}
        text={HOST_COPY.muteOneAsk(name)}
        confirm={HOST_COPY.mute}
        onConfirm={() => void host.act('mute', identity, name)}
      />
      <Confirm
        open={asking === 'remove'}
        onOpenChange={(o) => !o && setAsking(null)}
        text={guest ? HOST_COPY.removeGuestAsk(name) : HOST_COPY.removeAsk(name)}
        extra={host.isEvent && !guest ? HOST_COPY.removeAskEvent : undefined}
        confirm={HOST_COPY.remove}
        losing
        onConfirm={() => void host.act('remove', identity, name)}
      />
    </div>
  );
}

/** Beside the heading while at least two other people have their microphone on. Always everyone, whatever the search holds. */
export function MuteAllButton({ people, host }: { people: CallPerson[]; host: HostPeople }) {
  useLanguage();
  const [asking, setAsking] = useState(false);
  const shown = people.filter((p) => !p.isLocal && !p.micMuted).length >= 2;
  // An open question stays open when someone mutes themselves meanwhile (review round 4, Codex): only the button follows
  // the count, so the host can still mute whoever is left.
  if (!shown && !asking) return null;
  return (
    <>
      {shown && <Button variant="outline" className="min-h-10 shrink-0" data-testid="host-mute-all" onClick={() => setAsking(true)}>{HOST_COPY.muteAll}</Button>}
      <Confirm open={asking} onOpenChange={setAsking} text={HOST_COPY.muteAllAsk} confirm={HOST_COPY.muteAll} onConfirm={() => void host.act('mute_all')} />
    </>
  );
}

/** The last section: everyone the host removed from this call, each with Let back in. Not filtered by the search field. */
export function RemovedSection({ host }: { host: HostPeople }) {
  useLanguage();
  if (host.removed.length === 0) return null;
  return (
    <section aria-label={HOST_COPY.removedHeading} data-testid="host-removed-section" className="mt-2 border-t pt-2">
      <h3 className="px-3 py-1 text-sm font-semibold">{HOST_COPY.removedHeading}</h3>
      <ul className="flex flex-col gap-0.5">
        {host.removed.map((r) => (
          <li key={r.id} data-testid="host-removed-row" className="flex min-h-11 items-center gap-3 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
            <Button variant="outline" className="min-h-10 shrink-0" onClick={() => void host.act('let_in', r.id, r.name)}>{HOST_COPY.letBackIn}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
