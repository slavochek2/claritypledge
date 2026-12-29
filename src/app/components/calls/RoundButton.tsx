/**
 * @file RoundButton.tsx
 * @description P1711 D24: a round call control. Green Accept and red Decline / Cancel / End call / Leave are the spec's one
 * exception to the blue-action rule (the universal call colours); everything else is neutral on the dark call screen.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'active' | 'on' | 'start' | 'accept' | 'end';

/** Each tone's colours, and its hover change apart, so a busy control can show no hover change. */
const TONES: Record<Tone, readonly [string, string]> = {
  // On the dark call screen: a light ring, filled light when the control is "off" (muted, camera off).
  neutral: ['bg-white/15 text-white', 'hover:bg-white/25'],
  active: ['bg-white text-neutral-900', 'hover:bg-white/90'],
  // P1711: a feature that is running (Transcribe), filled blue, the action colour.
  on: ['bg-blue-600 text-white', 'hover:bg-blue-700'],
  // P1725 UAT 3: Transcribe while nobody transcribes is an action, filled blue (design system: blue = action).
  start: ['bg-blue-600 text-white', 'hover:bg-blue-700'],
  accept: ['bg-green-600 text-white', 'hover:bg-green-700'],
  end: ['bg-red-600 text-white', 'hover:bg-red-700'],
};

/** What is new behind the control: how many, or a dot when there is no number. */
function NewMark({ dot, count }: { dot: boolean; count: number }) {
  if (count > 0) {
    return (
      <span aria-hidden="true" data-testid="round-button-count" className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-blue-600 px-1 text-xs font-bold text-white ring-2 ring-white">
        {count > 99 ? '99+' : count}
      </span>
    );
  }
  return dot ? <span aria-hidden="true" className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-blue-500 ring-2 ring-neutral-800" /> : null;
}

const nameWithNews = (label: string, news: string | undefined) => (news ? `${label} (${news})` : label);

/** A control that opens a menu is announced as one, with whether it is open. */
function menuAria(menuOpen: boolean | undefined) {
  return menuOpen === undefined ? {} : { 'aria-haspopup': 'menu' as const, 'aria-expanded': menuOpen };
}

/** The circle's size: 44 px on the strip; in a call 48 px (44 px under 360 px wide, 56 px from 640 px); otherwise 56 px. */
function circleSize(small: boolean, narrow: boolean): string {
  if (small) return 'h-11 w-11';
  return narrow ? 'h-12 w-12 sm:h-14 sm:w-14 max-[359px]:h-11 max-[359px]:w-11' : 'h-14 w-14';
}

/** A round call control: an icon in a 56 px circle (44 px on the strip), its label under it (or for screen readers only). */
export function RoundButton({
  label,
  icon,
  tone = 'neutral',
  onClick,
  showLabel = true,
  small = false,
  busy = false,
  dot = false,
  count = 0,
  testId,
  dotLabel,
  autoFocus,
  narrow = false,
  primaryAction,
  menuOpen,
  caption = label,
  sizeClass,
}: {
  label: string;
  /** The word under the button, when the full name is too long for it. */
  caption?: string;
  icon: ReactNode;
  tone?: Tone;
  onClick: () => void;
  /** 'sm': the caption shows from the sm width up; on a phone the row is icons only (as Meet), the name stays for screen readers. */
  showLabel?: boolean | 'sm';
  small?: boolean;
  busy?: boolean;
  dot?: boolean;
  /** Unread messages: the number replaces the dot. */
  count?: number;
  testId?: string;
  dotLabel?: string;
  autoFocus?: boolean;
  /** P1711: a 48 px circle below the sm width (44 px below 360 px, so the seven in-call controls fit at 320 px, P1809); 56 px from sm up. */
  narrow?: boolean;
  /** P1830: marks this as the screen's primary action for the offscreen detector. */
  primaryAction?: string;
  /** The control opens a menu: announced as one, with whether it is open. */
  menuOpen?: boolean;
  /** P1918: the circle's own size classes, where it is none of the sizes above (the incoming call's 64 px). */
  sizeClass?: string;
}) {
  const name = nameWithNews(label, dot || count > 0 ? dotLabel : undefined);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        data-testid={testId}
        data-primary-action={primaryAction}
        aria-label={name}
        // Where the label under the button can be hidden (under 640 px), a pointer still finds the name, as on Minimise
        // (review round 18, Gemini 4), the unread dot's meaning included (round 19, Gemini 1).
        title={showLabel === true ? undefined : name}
        aria-busy={busy || undefined}
        {...menuAria(menuOpen)}
        // Busy does nothing on a press, so it says so, as the call screen's Join does (review round 3, Gemini 7, GLM 4). The
        // button itself ignores the press, not each caller (review round 4, Gemini 7).
        aria-disabled={busy || undefined}
        // Only the incoming card's Accept: a ringing call is the one thing to answer.
        autoFocus={autoFocus}
        // Safari does not focus a tapped button, and the first-time box returns focus to the pressed control when it closes
        // (review round 7, Codex 7), as the chat's own Transcribe does.
        onClick={busy ? undefined : (e) => {
          e.currentTarget.focus();
          onClick();
        }}
        className={cn(
          'relative flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-900',
          sizeClass ?? circleSize(small, narrow),
          TONES[tone][0],
          // No hover change on a press that does nothing (review round 5, Gemini 5); it still takes keyboard focus, and the
          // pointer, so its tooltip still shows while it waits (review round 20, Codex 4).
          busy ? 'cursor-default opacity-70' : TONES[tone][1],
        )}
      >
        {icon}
        <NewMark dot={dot} count={count} />
      </button>
      {showLabel && <span className={cn('max-w-[7.25rem] truncate text-xs text-white/80', showLabel === 'sm' && 'hidden sm:block')}>{caption}</span>}
    </div>
  );
}
