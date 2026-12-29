/**
 * @file CallSheet.tsx
 * @description P1857 (D12, D17): what opens over the call without leaving it. On a phone it rises over the lower part, the
 * people staying in view above it; on a desktop it stands as a card on the right. Escape closes it, not the call.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { SHEET_FRAME } from './room-style';
import { useSheetAboveKeyboard } from './use-sheet-above-keyboard';

function useEscapeCloses(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

export function CallSheet({ title, testId, isDesktop, onClose, footer, tall = false, children }: {
  title: string;
  testId: string;
  isDesktop: boolean;
  onClose: () => void;
  /** Pinned under the content: the sheet's one main action. */
  footer?: ReactNode;
  /** A phone's sheet takes the whole height. */
  tall?: boolean;
  children: ReactNode;
}) {
  useLanguage();
  const box = useRef<HTMLElement>(null);
  useEscapeCloses(onClose);
  const aboveKeyboard = useSheetAboveKeyboard(isDesktop);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-label={title} data-testid={testId} className={isDesktop ? SHEET_FRAME.desktop : tall ? SHEET_FRAME.phoneTall : SHEET_FRAME.phone} style={aboveKeyboard}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b pl-4 pr-1.5">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
        <button type="button" data-testid="call-sheet-close" aria-label={CALL_SCREEN_COPY.close} onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      {footer && <div className="shrink-0 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
    </aside>
  );
}

/** One row of a sheet: what it is, how it stands, and that it opens something. */
export function SheetRow({ icon, label, value, testId, onClick, disabled }: {
  icon: ReactNode; label: string; value?: string; testId: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button type="button" data-testid={testId} disabled={disabled} onClick={onClick} className={cn('flex min-h-[52px] w-full items-center gap-3 px-4 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-60')}>
      <span className="shrink-0 text-muted-foreground" aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
      {value && <span className="shrink-0 text-sm text-muted-foreground">{value}</span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}
