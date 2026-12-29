import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { MissingNoIndex } from '@/app/components/missing-no-index';

interface Props {
  error: string | null;
  id: string | undefined;
  isEmbed: boolean;
  fallback: string;
  onRetry: () => void;
}

/** The point page's "not found" and "could not load" view. Only a confirmed not_found can mark the page noindex. */
export function PointLoadError({ error, id, isEmbed, fallback, onRetry }: Props) {
  useLanguage();
  const isNetworkError = error === 'network_error';
  const errorMessage = isNetworkError
    ? t`Failed to load point. Please check your connection.`
    : t`Point not found`;

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      {!isEmbed && <FocusHeader fallback={fallback} />}
      <div className="text-center py-12 space-y-4">
        {error === 'not_found' && <MissingNoIndex kind="point" id={id} />}
        <p className="text-muted-foreground">{errorMessage}</p>
        {isNetworkError && (
          <button
            onClick={onRetry}
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium bg-blue-500 hover:bg-blue-700 text-white rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            <Trans>Try Again</Trans>
          </button>
        )}
      </div>
    </div>
  );
}
