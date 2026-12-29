/**
 * @file PersonChip.tsx
 * @description P1908: a person in the host's plan. Dragged to another list with a mouse; pressed, it opens "Move to" with
 * the main room and every room, which is the way on a phone and with a keyboard.
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { BREAKOUT_COPY as COPY } from './breakout-copy';
import { PersonFace } from './PersonFace';
import type { PlanRoom } from './setup-model';
import type { RoomPerson } from './use-breakout-people';

/** What a dragged chip carries, so a file or a word dragged over the lists is not taken for a person. */
export const PERSON_DRAG = 'application/x-breakout-person';

export function PersonChip({ person, at, rooms, onMove }: { person: RoomPerson; at: PlanRoom | null; rooms: readonly PlanRoom[]; onMove: (key: string | null) => void }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const place = at?.name ?? COPY.mainRoom;
  const targets = [{ key: null, name: COPY.mainRoom }, ...rooms].filter((r) => r.key !== (at?.key ?? null));
  return (
    <li data-testid="breakout-chip" data-person={person.id} draggable onDragStart={(e) => { e.dataTransfer.setData(PERSON_DRAG, person.id); e.dataTransfer.effectAllowed = 'move'; }} className="relative flex max-w-full cursor-grab items-center rounded-full border bg-muted/60">
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={COPY.moveSomeone(person.name, place)} title={place} onClick={() => setOpen((o) => !o)} className="flex min-h-10 min-w-0 items-center gap-2 rounded-full py-1 pl-1.5 pr-3 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <PersonFace person={person} />
        <span className="min-w-0 truncate">{person.name}</span>
      </button>
      {at && (
        <button type="button" data-testid="breakout-chip-remove" aria-label={COPY.toMain(person.name)} title={COPY.toMain(person.name)} onClick={() => onMove(null)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
        {/* Only the menu's place: a menu's own trigger opens on the way down, which would stop the drag. */}
        <DropdownMenuTrigger asChild><span aria-hidden="true" className="pointer-events-none absolute inset-0" /></DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="z-[70] max-h-72 max-w-[16rem] overflow-y-auto"
          onInteractOutside={(e) => { if (button.current?.contains(e.target as Node)) e.preventDefault(); }}
          onCloseAutoFocus={(e) => { e.preventDefault(); button.current?.focus(); }}
        >
          <DropdownMenuLabel>{COPY.moveTo}</DropdownMenuLabel>
          {targets.map((r) => <DropdownMenuItem key={r.key ?? 'main'} data-testid="breakout-move-to" className="min-h-10" onSelect={() => onMove(r.key)}><span className="truncate">{r.name}</span></DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
