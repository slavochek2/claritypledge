/** The story page's delete confirmation. */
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
  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onCancel(); }}>
      <DialogContent hideCloseButton>
        <DialogHeader>
          <DialogTitle>Delete this story?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>This will permanently remove your story. Points linked to this story will not be deleted — others may still hold positions on them. Any previous versions of this story will also be permanently removed.</p>
              {linkedPointCount > 0 && (
                <p>This story has {linkedPointCount} linked point(s).</p>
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
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
                Deleting…
              </>
            ) : (
              'Delete story'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
