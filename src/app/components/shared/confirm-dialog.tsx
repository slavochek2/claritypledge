import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Left out: no description is drawn (and none is announced). */
  description?: string;
  /** The description is an error: announced at once (role=alert) and drawn in the error colour. */
  descriptionIsError?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  /** extra classes for the confirm button (e.g. the design system's blue for a non-destructive action) */
  confirmClassName?: string;
  onConfirm: () => void;
  isLoading?: boolean;
  /** the confirm button's words while `isLoading` (default 'Please wait...') */
  loadingLabel?: string;
  /** P1783: an alert dialog (role=alertdialog, aria-modal) that starts on Cancel and cannot be dismissed while
   *  `isLoading`. The call screen's Escape stands down for exactly this role, so Escape cancels without minimising. */
  alert?: boolean;
  /** test ids for the dialog, its Cancel and its confirm button */
  testIds?: { dialog: string; cancel: string; confirm: string };
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  descriptionIsError = false,
  confirmLabel = t`Confirm`,
  cancelLabel = t`Cancel`,
  variant = 'destructive',
  confirmClassName,
  onConfirm,
  isLoading = false,
  loadingLabel = t`Please wait...`,
  alert = false,
  testIds,
}: ConfirmDialogProps) {
  useLanguage();
  const held = alert && isLoading;   // an alert dialog stays put while its action runs
  const guard = (e: Event) => { if (held) e.preventDefault(); };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!held) onOpenChange(next); }}>
      {/*
        No CLOSE animation — deliberate, and load-bearing rather than cosmetic.

        Radix's <Presence> keeps a closing node mounted in an "unmountSuspended"
        state until it receives `animationend`/`animationcancel`. Chrome does not
        create CSS animation objects in a hidden tab (getAnimations() returns []),
        so if the close lands while the tab is hidden, that event never arrives:
        the node stays mounted forever, its DismissableLayer never runs its unmount
        cleanup, and `document.body.style.pointerEvents` is never restored from
        "none". The page then renders perfectly and accepts no clicks until reload.

        Not theoretical, and not only a background-tab edge case: any caller that
        awaits a network round trip before closing (OrgHeader's Leave does) leaves a
        window of hundreds of ms in which the user can switch away mid-request. With
        `animation-name: none` at data-state=closed, Presence unmounts synchronously
        and there is no event to miss. The trade is the 150ms fade-out on close.
        Guarded by e2e/p1010-organizations.spec.ts ("closed state must not animate").
      */}
      <DialogContent
        hideCloseButton
        className="w-[calc(100%-2rem)] max-w-sm rounded-xl shadow-xl sm:rounded-xl data-[state=closed]:!animate-none"
        {...(description ? {} : { 'aria-describedby': undefined })}
        overlayClassName="data-[state=closed]:!animate-none"
        data-testid={testIds?.dialog}
        {...(alert ? { role: 'alertdialog', 'aria-modal': true } : {})}
        onEscapeKeyDown={guard}
        onPointerDownOutside={guard}
      >
        <DialogHeader>
          {/* P1953: a name with no break point (a long surname) wraps instead of widening the box past a phone. */}
          <DialogTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          {description && (
            <DialogDescription {...(descriptionIsError ? { role: 'alert' } : {})} className={descriptionIsError ? 'text-destructive' : undefined}>{description}</DialogDescription>
          )}
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="ghost"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            autoFocus={alert}
            data-testid={testIds?.cancel}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={variant}
            className={cn('min-h-11', confirmClassName)}
            onClick={onConfirm}
            disabled={isLoading}
            data-testid={testIds?.confirm}
          >
            {isLoading ? loadingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
