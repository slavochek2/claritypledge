/** The story page's delete confirmation. */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

export function DeleteStoryDialog({
  open,
  linkedPointCount,
  onConfirm,
  onCancel,
  isDeleting,
}: {
  open: boolean;
  linkedPointCount: number;
  onConfirm: () => void;
  onCancel: () => void;
  isDeleting: boolean;
}) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onCancel(); }}>
      <DialogContent hideCloseButton>
        <DialogHeader>
          <DialogTitle><Trans>Delete this story?</Trans></DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p><Trans>This will permanently remove your story. Points linked to this story will not be deleted — others may still hold positions on them. Any previous versions of this story will also be permanently removed.</Trans></p>
              {linkedPointCount > 0 && (
                <p><Trans>This story has {linkedPointCount} linked point(s).</Trans></p>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={onCancel}
            disabled={isDeleting}
            autoFocus
          >
            <Trans>Cancel</Trans>
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
                <Trans>Deleting…</Trans>
              </>
            ) : (
              t`Delete story`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
