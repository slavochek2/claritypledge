/**
 * @file CallPeopleButton.tsx
 * @description P1777 D2: the people button with the count, at the top of the call. It opens the people list.
 */
import { Users } from 'lucide-react';

export function CallPeopleButton({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
  const label = open ? 'Close people' : `People in the call (${count})`; // [copy]
  return (
    <button
      type="button"
      data-testid="call-people"
      aria-label={label}
      aria-expanded={open}
      title={label}
      onClick={onClick}
      className={`pointer-events-auto flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold shadow backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${open ? 'bg-white text-neutral-900 hover:bg-white/90' : 'bg-white/15 text-white hover:bg-white/25'}`}
    >
      <Users className="h-4 w-4" aria-hidden="true" />
      <span className="tabular-nums">{count}</span>
    </button>
  );
}
