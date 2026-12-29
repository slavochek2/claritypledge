/** P1418: Settings photo row copy. Short and plain. */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const PHOTO_COPY = copyOf(() => ({
  label: t`Photo`,
  upload: t`Upload photo`,
  change: t`Change`,
  remove: t`Remove`,
  busy: t`Uploading…`,
  badType: t`Use a JPG, PNG or WebP image.`,
  failed: t`Upload failed. Try again.`,
} as const));
