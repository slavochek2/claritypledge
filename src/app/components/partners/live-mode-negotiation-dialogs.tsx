/**
 * @file live-mode-negotiation-dialogs.tsx
 * @description The /live dialogs of the role-switch negotiation ("skip active listening?").
 * None can be dismissed: each is answered with one of its buttons.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

/** Negotiation Dialog 1: the speaker sees when the listener wants to skip active listening. */
export function SkipRequestDialog({ open, negotiationRequester, onAccept, onExplainFirst }: {
  open: boolean;
  negotiationRequester: string;
  onAccept: () => void;
  onExplainFirst: () => void;
}) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()} hideCloseButton>
        <DialogHeader>
          <DialogTitle><Trans>Allow {negotiationRequester} to skip active listening?</Trans></DialogTitle>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button onClick={onAccept} className="w-full">
            <Trans>Accept</Trans>
          </Button>
          <Button variant="outline" onClick={onExplainFirst} className="w-full">
            <Trans>Suggest explaining back first</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Negotiation Dialog 2: the listener sees when the speaker asked them to explain back. */
export function ExplainFirstDialog({ open, checkerName, onContinue, onInsist }: {
  open: boolean;
  checkerName: string;
  onContinue: () => void;
  onInsist: () => void;
}) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()} hideCloseButton>
        <DialogHeader>
          <DialogTitle><Trans>{checkerName} would like to feel understood</Trans></DialogTitle>
          <DialogDescription>
            <Trans>Can you explain back what you heard before switching?</Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button onClick={onContinue} className="w-full">
            <Trans>Continue as listener</Trans>
          </Button>
          <Button variant="outline" onClick={onInsist} className="w-full">
            <Trans>I really need to speak</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Negotiation Dialog 3: the speaker sees when the listener insists. The wording is the caller's. */
export function InsistDialog({ open, title, description, footerClassName, onLetThemSpeak }: {
  open: boolean;
  title: React.ReactNode;
  description: React.ReactNode;
  footerClassName?: string;
  onLetThemSpeak: () => void;
}) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent className="max-w-sm" onPointerDownOutside={(e) => e.preventDefault()} hideCloseButton>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className={footerClassName}>
          <Button onClick={onLetThemSpeak} className="w-full">
            <Trans>Let them speak</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
