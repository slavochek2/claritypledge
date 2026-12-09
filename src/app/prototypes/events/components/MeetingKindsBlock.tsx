/**
 * @file MeetingKindsBlock.tsx
 * P1819: "What makes a meeting high-stakes" on the event page. Five dimension chips, each opening a popover on hover
 * (mouse) or tap/click (touch, keyboard), and an expander listing every high-stakes meeting kind.
 */
import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DIMENSIONS } from '@/app/tree/meeting-types/model';
import { MEETING_KIND_GROUPS } from '@/app/data/meeting-question-model';

// [FOUNDER DECISION: one example meeting per dimension, proposed at /dev]
const EXAMPLES: Record<string, string> = {
  fuzzy: 'Project kickoff',
  late: 'Hiring decision',
  damage: 'Sale of the company or a merger',
  undo: 'Firing meeting',
  split: 'Post-mortem',
};

const CLOSE_DELAY_MS = 150;

function DimensionChip({ name, hint, example }: { name: string; hint: string; example: string }) {
  const [open, setOpen] = useState(false);
  const lastPointer = useRef<string>('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const hoverOpen = () => { clear(); setOpen(true); };
  const hoverClose = () => { clear(); timer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS); };

  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) { clear(); setOpen(false); } }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-expanded={open}
          onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
          onPointerEnter={(e) => { lastPointer.current = e.pointerType; if (e.pointerType === 'mouse') hoverOpen(); }}
          onPointerLeave={(e) => { lastPointer.current = ''; if (e.pointerType === 'mouse') hoverClose(); }}
          onClick={(e) => {
            // Radix would toggle on click too; this component owns the toggle, so cancel Radix's.
            e.preventDefault();
            // A mouse already opened it on hover; its click must not close it again.
            if (lastPointer.current === 'mouse' && e.detail > 0) { lastPointer.current = ''; return; }
            clear();
            setOpen((o) => !o);
          }}
          onKeyDown={(e) => { lastPointer.current = ''; if (e.key === 'Escape') setOpen(false); }}
          className="inline-flex min-h-10 items-center rounded-full border-2 border-blue-600 bg-background px-4 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          {name}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="max-w-[18rem] text-sm"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') hoverOpen(); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') hoverClose(); }}
        onEscapeKeyDown={() => setOpen(false)}
      >
        <p>{hint}</p>
        <p className="mt-2 text-muted-foreground">Example: {example}</p>
      </PopoverContent>
    </Popover>
  );
}

export function MeetingKindsBlock() {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="mb-6 rounded-xl border border-border p-4" data-testid="meeting-kinds-block">
      {/* [FOUNDER DECISION: heading wording, proposed] */}
      <h2 className="mb-3 text-lg font-semibold">What makes a meeting high-stakes</h2>
      <div className="flex flex-wrap gap-2">
        {DIMENSIONS.map((d) => (
          <DimensionChip key={d.key} name={d.name} hint={d.hint} example={EXAMPLES[d.key] ?? ''} />
        ))}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="meeting-kinds-list"
        onClick={() => setExpanded((v) => !v)}
        className="mt-3 inline-flex min-h-10 items-center gap-1 text-sm font-medium text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        All high-stakes meetings
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {expanded && (
        <div id="meeting-kinds-list" className="mt-2 space-y-3">
          {MEETING_KIND_GROUPS.map((g) => (
            <div key={g.group}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                {g.kinds.map((k) => <li key={k.key}>{k.label}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
