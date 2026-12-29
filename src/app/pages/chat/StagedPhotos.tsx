/**
 * @file StagedPhotos.tsx
 * @description P1813: the photos waiting in the composer, as a row of thumbnails above the field. Each tile can be removed (x),
 * shows its own upload progress, and a failed send offers Retry (the caption is the field's text; Retry sends again with it).
 * A line above the tiles says why when something is refused or failed.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { ImageOff, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from './chat-kit';
import type { PhotoStager, StagedPhoto } from './use-photo-stager';

function Tile({ photo, index, onRemove, locked }: {
  photo: StagedPhoto; index: number; onRemove: () => void; locked: boolean;
}) {
  useLanguage();
  const working = photo.status === 'preparing' || photo.status === 'uploading';
  return (
    <li className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-gray-100" data-testid="staged-photo" data-status={photo.status}>
      {photo.error && (
        <span className="flex h-full w-full items-center justify-center bg-gray-200">
          <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
        </span>
      )}
      {!photo.error && photo.previewUrl && <img src={photo.previewUrl} alt={t`Attachment ${index + 1}`} className="h-full w-full object-cover" />}
      {working && (
        <span role="status" aria-label={photo.status === 'uploading' ? t`Uploading` : t`Preparing`} className="absolute inset-0 flex items-center justify-center bg-background/60">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </span>
      )}
      {photo.status === 'failed' && (
        <span className="absolute inset-x-0 bottom-0 flex flex-col items-center bg-background/90 px-0.5 text-[11px] leading-4">
          <span className="text-red-700">{photo.error ? t`Can't read` : t`Not sent`}</span>
        </span>
      )}
      {!locked && (
        <button
          type="button"
          aria-label={t`Remove photo`}
          onClick={onRemove}
          className={cn('absolute right-0 top-0 flex h-10 w-10 items-start justify-end p-1 text-muted-foreground', FOCUS_RING)}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-background/90 shadow-sm">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      )}
    </li>
  );
}

/** Nothing when the composer takes no photos (`photos` absent) or none are staged and there is nothing to say. */
export function StagedPhotos({ photos, onRetry }: { photos?: PhotoStager; onRetry: () => void }) {
  useLanguage();
  if (!photos || (photos.items.length === 0 && !photos.notice)) return null;
  return (
    <div className="px-2 pt-1" data-testid="staged-photos">
      {photos.notice && (
        <div className="flex items-center gap-3 pb-1">
          <p role="alert" className="text-xs leading-4 text-red-700">
            {photos.notice}
          </p>
          {/* One Retry for the whole set: a failed send is one message, so it is sent again as one. */}
          {photos.retryable && (
            <Button type="button" onClick={onRetry} className="h-10 shrink-0">
              <Trans>Retry</Trans>
            </Button>
          )}
        </div>
      )}
      <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={t`Photos to send`}>
        {photos.items.map((p, i) => (
          <Tile key={p.key} photo={p} index={i} locked={photos.busy} onRemove={() => photos.remove(p.key)} />
        ))}
      </ul>
    </div>
  );
}
