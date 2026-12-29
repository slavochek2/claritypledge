/**
 * @file NoticeClose.tsx
 * @description P1857 round 9, D113: the × of a notice at the top of the call.
 */
import { useLanguage } from '@/i18n/use-language';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

export function NoticeClose({ onClose, className }: { onClose: () => void; className?: string }) {
  useLanguage();
  return (
    <button type="button" aria-label={CALL_SCREEN_COPY.close} onClick={onClose} className={cn('flex h-10 w-10 shrink-0 items-center justify-center self-start rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      <X className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
