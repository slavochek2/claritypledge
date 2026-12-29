/**
 * @file clone-draft-sheet.tsx
 * @description P1536 J4: the sheet shown when the owner clones a version while a draft of ANOTHER base (with at least one message) is
 * open. Below 640px it sits at the bottom of the screen. "Add to my draft" opens that draft; "Start over from vN" (destructive) goes
 * pending and the first Send discards it. Tapping outside closes it and changes nothing.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CloneSheetState } from './use-clone-canvas';

/** "You have …. Add this to it, or start over from …?": one whole sentence for each pair of a known or unknown version. */
function Question({ base, from }: { base: number | null; from: number | null }) {
  if (base && from) return <Trans>You have a draft from v{base}. Add this to it, or start over from v{from}? Starting over discards that draft.</Trans>;
  if (base) return <Trans>You have a draft from v{base}. Add this to it, or start over from this version? Starting over discards that draft.</Trans>;
  if (from) return <Trans>You have an open draft. Add this to it, or start over from v{from}? Starting over discards that draft.</Trans>;
  return <Trans>You have an open draft. Add this to it, or start over from this version? Starting over discards that draft.</Trans>;
}

export function CloneDraftSheet({ sheet, onAdd, onStartOver, onClose }: { sheet: CloneSheetState | null; onAdd: () => void; onStartOver: () => void; onClose: () => void }) {
  useLanguage();
  if (!sheet) return null;
  const base = sheet.draft.baseSeq;
  const from = sheet.fromSeq;
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-lg max-sm:bottom-2 max-sm:top-auto max-sm:translate-y-0 sm:max-w-sm" data-testid="clone-draft-sheet">
        <DialogHeader className="text-left">
          <DialogTitle>{base ? <Trans>You have a draft from v{base}</Trans> : <Trans>You have an open draft</Trans>}</DialogTitle>
          <DialogDescription>
            <Question base={base} from={from} />
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" className="min-h-11 text-destructive hover:text-destructive" onClick={onStartOver} data-testid="clone-start-over">
            {from ? <Trans>Start over from v{from}</Trans> : <Trans>Start over from this version</Trans>}
          </Button>
          <Button type="button" className="min-h-11" onClick={onAdd} data-testid="clone-add-to-draft">
            <Trans>Add to my draft</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
