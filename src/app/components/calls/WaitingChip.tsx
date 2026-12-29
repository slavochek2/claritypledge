/**
 * @file WaitingChip.tsx
 * @description P1825 §3/§6: the host's "1 guest waiting" chip, blue outlined (a control, so never green). Below the `sm`
 * breakpoint it shows an icon and the number only, its full text kept as the accessible name. `fullText` keeps the words at
 * any width (the floating window, whose own width is always narrow). In a narrow container (the call's top bar on a desktop, with
 * breakout rooms and a panel open, P1908) it is the icon and the number too. Nothing renders at 0.
 */
import { useLanguage } from '@/i18n/use-language';
import { UserPlus } from 'lucide-react';
import { guestsWaitingText } from '@/app/pages/chat/meeting/meeting-copy';

export function WaitingChip({ count, onClick, fullText = false, className = '' }: { count: number; onClick: () => void; fullText?: boolean; className?: string }) {
  useLanguage();
  if (count <= 0) return null;
  const text = guestsWaitingText(count);
  return (
    <button
      type="button"
      data-testid="meeting-waiting-chip"
      aria-label={text}
      title={text}
      onClick={onClick}
      className={`pointer-events-auto flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full border border-blue-400 bg-neutral-900 px-3 text-sm font-semibold text-blue-200 shadow hover:bg-blue-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 ${className}`}
    >
      <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
      {fullText ? <span className="whitespace-nowrap">{text}</span> : (
        <>
          <span className="tabular-nums sm:hidden [@container(max-width:43rem)]:sm:inline">{count}</span>
          <span className="hidden whitespace-nowrap sm:inline [@container(max-width:43rem)]:sm:hidden">{text}</span>
        </>
      )}
    </button>
  );
}
