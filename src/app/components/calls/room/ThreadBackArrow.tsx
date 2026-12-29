/**
 * @file ThreadBackArrow.tsx
 * @description P1857 round 7, D96: the way back from a Clarify thread in Your Mirror: the arrow alone (named "Back" for
 * screen readers), 40 px, left of the tabs or, where they leave it no room, on the line under them.
 */
import { useLanguage } from '@/i18n/use-language';
import { ArrowLeft } from 'lucide-react';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export function ThreadBackArrow({ onBack }: { onBack: () => void }) {
  useLanguage();
  return (
    <button type="button" data-testid="thread-back" aria-label={LISTENING_GAME_UI.roundBack} title={LISTENING_GAME_UI.roundBack} onClick={onBack} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ArrowLeft className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
