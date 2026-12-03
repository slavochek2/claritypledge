import type { ReactNode } from 'react';
import { MissingNoIndex } from '@/app/components/missing-no-index';
import { Button } from '@/components/ui/button';

interface Props {
  error: string | null;
  id: string | undefined;
  header: ReactNode;
  onRetry: () => void;
}

/** The story page's "not found" and "could not load" view (private and offline are shown by the page).
 *  A null story with no error also counts as not found. Only that case can mark the page noindex. */
export function StoryLoadError({ error, id, header, onRetry }: Props) {
  const isNetworkError = error === 'network_error';
  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      {header}
      <div className="text-center py-12 space-y-4">
        {(error === 'not_found' || !error) && <MissingNoIndex kind="story" id={id} />}
        <p className="text-muted-foreground">
          {isNetworkError
            ? 'Failed to load story. Please check your connection.'
            : 'Story not found'}
        </p>
        {isNetworkError && (
          <Button onClick={onRetry}>
            Try Again
          </Button>
        )}
      </div>
    </div>
  );
}
