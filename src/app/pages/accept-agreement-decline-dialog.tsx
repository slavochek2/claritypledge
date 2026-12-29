import { Trans } from '@lingui/react/macro';
import { Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useLanguage } from '@/i18n/use-language';

interface DeclineAgreementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  isDeclining: boolean;
}

/** "Are you sure?" before declining an invitation, signed in or out. */
export function DeclineAgreementDialog({ open, onOpenChange, onConfirm, isDeclining }: DeclineAgreementDialogProps) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle><Trans>Decline this agreement?</Trans></DialogTitle>
          <DialogDescription>
            <Trans>Are you sure you want to decline? This cannot be undone.</Trans>
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isDeclining}
          >
            {isDeclining ? (
              <Loader2Icon className="w-4 h-4 animate-spin mr-2" />
            ) : null}
            <Trans>Decline</Trans>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
