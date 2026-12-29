/**
 * @file ClarifyChoice.tsx
 * @description P1632 decision 28: the one choice button of a Clarify thread, for guesses and for the topics the Mirror found. Blue-bordered (the
 * outline Button), at least 44px tall, full width, and its words wrap so it fits at 320px. Its text is model text: drawn as plain React text only.
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TOPIC_STARTING_TEXT } from './clarify-copy';

const CHOICE = 'h-auto min-h-11 w-full justify-start whitespace-normal break-words rounded-2xl px-3 py-2 text-left text-sm font-normal';

export function ClarifyChoice({ onClick, children, testId, busy, status }: { onClick: () => void; children: ReactNode; testId: string; busy?: boolean; status?: string }) {
  useLanguage();
  return (
    <Button type="button" variant="outline" className={CHOICE} onClick={onClick} data-testid={testId} data-status={status} aria-busy={busy || undefined}>
      <span className="flex min-w-0 flex-col gap-0.5">
        {children}
        {busy && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            <span>{TOPIC_STARTING_TEXT}</span>
          </span>
        )}
      </span>
    </Button>
  );
}
