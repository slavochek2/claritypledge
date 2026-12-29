/**
 * @file focus-header.tsx
 * @description Shared back button for focus/detail pages (story, point, agreement, chat).
 *
 * Focus pages hide the bottom nav and show this instead of inline per-page back buttons.
 * See docs/ux-patterns.md — "Browse vs Focus Navigation" pattern.
 *
 * P1364 — Back is DECLARED, not hand-written. A page passes `fallback` (where a reader with no
 * prior history entry goes) and this component calls `useGoBack(fallback)` itself, so it
 * returns to wherever the reader came from — including a page outside the app — and only a
 * cold arrival goes to the fallback. `onBack` stays for the allowlisted in-flow and guarded
 * cases only (see src/tests/p1364-back-drift-guard.test.ts).
 *
 * With `fallback` the label is always "Back": a destination-specific label ("Back to profile",
 * …) is false once the control pops history, so that variant takes no label. Only an in-flow
 * `onBack` caller (a prototype step, a wizard) may still name its step.
 *
 * P1512 — inside the signed-in shell the (non-compact) Back is rendered INTO the shell's top bar, left slot,
 * through a portal, so every page's Back sits at one position with no per-page edit; outside the shell it
 * renders where it is written, exactly as before. `parentName` ("Groups") names the parent ("← Groups")
 * ONLY when Back will actually go there: on a cold arrival, where useGoBack takes the fallback. When
 * it will pop (there is an earlier app entry) the control returns to wherever the reader came from —
 * chat, a profile, anywhere — so it says just "Back" (aria "Go back"). The label and the click read
 * the same decision (useGoBackControl), so they cannot disagree.
 *
 * `compact` (P1337 walkthrough 8): the arrow alone, no label and no bottom margin — for a header
 * row that already carries the page's own chrome (the event room's step bar), as /prepare does.
 *
 * `inPlace` (P1542 founder UAT round): the shell-bar Back (same look and label), drawn where it is written instead of
 * in the bar — for a page that pins its own row with the Back in it (the event room's step bar on desktop), so the
 * bar's row, which would hold only the Back, is not drawn at all.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useGoBackControl } from '@/app/hooks/use-go-back';
import { ShellBarPortal } from '@/app/components/layout/app-shell/shell-top-bar';
import { useShellBarSlot } from '@/app/components/layout/app-shell/shell-top-bar-context';

type FocusHeaderProps =
  | {
      /** Cold-arrival target: used only when this page is the tab's first history entry. */
      fallback: string;
      /** The parent page's name for the shell bar's "← Groups"; omitted means "← Back". */
      parentName?: string;
      onBack?: never;
      label?: never;
      'aria-label'?: never;
    }
  | {
      /** In-flow step or guarded back ONLY — allowlisted in the P1364 drift guard. */
      onBack: () => void;
      fallback?: never;
      parentName?: never;
      /** In-flow only: custom label shown after the arrow. Defaults to "Back". */
      label?: string;
      /** In-flow only: override the button's aria-label. Defaults to "Go back". */
      'aria-label'?: string;
    };

/** The Back's look: the compact room arrow, the shell-bar (or in-place bar) look, or the in-page look. */
function backClass(compact: boolean, barLook: boolean): string {
  if (compact) return 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full p-0 text-foreground hover:bg-muted -ml-2';
  // In the shell bar: no bottom margin, 40px target, arrow flush with the content edge. P1562: it may shrink (min-w-0, as
  // a flex item of the bar's left slot) and its label truncates, so it never runs under the bar's right slot; the arrow
  // stays. No max-w-full: with -ml-3 it would clip the label by 12px with room to spare.
  if (barLook) return 'inline-flex min-h-10 min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground -ml-3 px-3';
  return 'inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4 -ml-2 min-h-11 px-3';
}

/** The bar-look label: truncates; below 360px it can shrink to the arrow alone (screen readers keep it). */
function barLabelClass(arrowOnly: boolean | undefined): string {
  return 'min-w-0 truncate' + (arrowOnly ? ' max-[359px]:sr-only' : '');
}

export function FocusHeader({
  compact = false,
  inPlace = false,
  arrowOnlyBelow360,
  ...props
}: FocusHeaderProps & {
  /** Arrow only, no label, no bottom margin. */ compact?: boolean;
  inPlace?: boolean;
  /** The label shrinks to the arrow below 360px (screen readers keep it, and the aria-label). */
  arrowOnlyBelow360?: boolean;
}) {
  useLanguage();
  const { fallback, onBack, label, parentName, 'aria-label': ariaLabel } = props;
  // Hooks run unconditionally; with `onBack` the fallback is never used.
  const { goBack, willPop, fallbackPath } = useGoBackControl(fallback ?? '/');
  const { inShell } = useShellBarSlot('left');
  const inBar = inShell && !compact;
  const barLook = inBar || inPlace;
  // Truthful label: the parent is named only when Back will actually go there (a cold arrival, which takes
  // the fallback). When it will pop, it goes wherever the reader came from, so it just says "Back".
  // The event-night fallback swaps the target for the room, so the parent is named only when the effective
  // fallback is still the page's own.
  const namesParent = !!parentName && !willPop && fallbackPath === (fallback ?? '/');
  const text = namesParent ? parentName : (label ?? t`Back`);
  const button = (
    <Button
      type="button"
      variant="ghost"
      onClick={onBack ?? goBack}
      className={backClass(compact, barLook)}
      aria-label={ariaLabel ?? (namesParent ? t`Back to ${parentName}` : t`Go back`)}
      data-testid={compact ? 'room-back' : undefined}
    >
      <ArrowLeft className={compact ? 'h-5 w-5' : 'w-4 h-4'} />
      {!compact && (barLook ? <span className={barLabelClass(arrowOnlyBelow360)}>{text}</span> : text)}
    </Button>
  );
  // The compact (room) Back is part of a row the page draws itself; it never moves into the bar.
  return compact || inPlace ? button : <ShellBarPortal side="left">{button}</ShellBarPortal>;
}
