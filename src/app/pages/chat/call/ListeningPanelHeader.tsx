/**
 * @file ListeningPanelHeader.tsx
 * @description P1725 (UAT round 2) and P1767: the one header of the listening-round panel: its name, and one way out.
 * P1857 D65 (founder: "X is hide and end is end"): while your request waits or your round runs that is the arrow "Hide",
 * which never ends or withdraws anything; in every other state × closes it. No Back: the Chat button leads to the chat.
 * Round 7, D99: `action` stands next to the name ("Remind roles" while the round runs).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { FOCUS_RING, HOVER } from '../chat-kit';

const WAY_OUT = cn('-mr-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground', HOVER, FOCUS_RING);

export function ListeningPanelHeader({ onClose, closeLabel, onHide, hideAway, title = LISTENING_GAME_UI.roundThreadTitle, action }: {
  onClose?: () => void;
  closeLabel: string;
  /** Instead of ×: on a desktop it closes the panel, on a phone it folds the card to one line. */
  onHide?: () => void;
  /** Out of reach while the end question is open (hiding would hide it), but its place is kept. */
  hideAway?: boolean;
  /** P1857 D55: the choice before a request is named for what it does. */
  title?: string;
  action?: ReactNode;
}) {
  useLanguage();
  // 41 px held sideways, and on a phone 600 px high or less (round 9, D115): the border takes 1 px, so a 40 px button (Remind
  // roles) fits without standing off the screen's top.
  return (
    <header data-testid="listening-panel-header" className="flex h-12 shrink-0 items-center gap-1 border-b bg-white/90 px-3 max-lg:[@media(max-height:600px)]:h-[2.5625rem] [@media(max-height:500px)]:h-[2.5625rem]">
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
      {action}
      {onHide ? (
        <button type="button" data-testid="round-hide" aria-label={LISTENING_GAME_UI.hideRound} title={LISTENING_GAME_UI.hideRound} onClick={onHide} className={cn(WAY_OUT, hideAway && 'invisible')}>
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </button>
      ) : onClose && (
        <button type="button" data-testid="listening-panel-close" aria-label={closeLabel} title={closeLabel} onClick={onClose} className={WAY_OUT}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
    </header>
  );
}
