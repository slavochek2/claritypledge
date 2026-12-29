/**
 * @file discard-draft-dialog.tsx
 * @description P1536: the confirmation behind an Artifacts canvas row's "Discard draft" (state from use-canvas-draft-menu).
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { ConfirmDialog } from '@/app/components/shared/confirm-dialog';
import type { DiscardDialogState } from './use-canvas-draft-menu';

export function DiscardDraftDialog({ dialog }: { dialog: DiscardDialogState | null }) {
  useLanguage();
  if (!dialog) return null;
  return (
    <ConfirmDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t`Discard draft`}
      description={dialog.neverPublished
        ? t`Discard the draft of “${dialog.title}”? Nothing of this canvas was published.`
        : t`Discard the draft of “${dialog.title}”? Its changes are removed. Published versions stay as they are.`}
      confirmLabel={dialog.discarding ? t`Discarding...` : t`Discard`}
      isLoading={dialog.discarding}
      onConfirm={dialog.onConfirm}
    />
  );
}
