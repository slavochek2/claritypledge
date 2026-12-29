/**
 * @file doc-story-picker.tsx
 * @description P551: Story selection dialog for adding existing stories to a Clarity Doc.
 * Opens as a centered modal, lists compatible (same or lower visibility) stories
 * with search, and lets the owner add them one by one.
 */

import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SectionWait } from '@/components/ui/section-wait';
import { InlineVisibilityIcon } from '@/app/components/shared/visibility-badge';
import { docsService } from '@/app/data/docs-service';
import type { ContentVisibility, StoryWithAuthor } from '@/app/types';

/** P1586: the results area while stories are read (the dialog and search stay drawn): rows shaped
 *  like a story row, a text line and a date line. */
function StoryPickerSkeleton() {
  useLanguage();
  return (
    <div role="status" aria-label={t`Loading stories`} data-testid="story-picker-skeleton" className="space-y-1">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 px-3 py-2">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-1/4" />
        </div>
      ))}
    </div>
  );
}

interface DocStoryPickerProps {
  docId: string;
  docVisibility: ContentVisibility;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStoryAdded: () => void;
}

export function DocStoryPicker({
  docId,
  docVisibility: _docVisibility,
  open,
  onOpenChange,
  onStoryAdded,
}: DocStoryPickerProps) {
  useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [stories, setStories] = useState<StoryWithAuthor[]>([]);
  const [fetchState, setFetchState] = useState<'loading' | 'done' | 'error'>('loading');
  const [addingStoryId, setAddingStoryId] = useState<string | null>(null);
  const [hasAnyStories, setHasAnyStories] = useState<boolean | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // P1586: Retry, a new search and closing the dialog each supersede the read in flight, so a stalled
  // read can neither overwrite a newer one (answer or error) nor answer for a previous query.
  const latestRead = useRef(0);

  // Debounce search input by 200ms
  useEffect(() => {
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 200);
    return () => clearTimeout(debounceTimerRef.current);
  }, [searchQuery]);

  // Fetch compatible stories when dialog opens or debounced query changes
  const fetchStories = useCallback(async () => {
    const read = ++latestRead.current;
    setFetchState('loading');
    try {
      const results = await docsService.getCompatibleStories(docId, debouncedQuery || undefined);
      if (read !== latestRead.current) return;
      setStories(results);
      // On first load with no search, record whether user has any stories at all
      if (hasAnyStories === null && !debouncedQuery) {
        setHasAnyStories(results.length > 0);
      }
      setFetchState('done');
    } catch {
      if (read !== latestRead.current) return;
      setFetchState('error');
    }
  }, [docId, debouncedQuery, hasAnyStories]);

  useEffect(() => {
    if (open) {
      fetchStories();
    }
  }, [open, fetchStories]);

  const addedCountRef = useRef(0);

  // Reset state when dialog closes + refetch doc if stories were added
  useEffect(() => {
    if (!open) {
      latestRead.current += 1;
      if (addedCountRef.current > 0) {
        onStoryAdded();
        addedCountRef.current = 0;
      }
      setSearchQuery('');
      setDebouncedQuery('');
      setStories([]);
      setFetchState('loading');
      setHasAnyStories(null);
      setAddingStoryId(null);
    }
  }, [open, onStoryAdded]);

  const handleAddStory = async (storyId: string) => {
    setAddingStoryId(storyId);
    try {
      await docsService.addStoryToDoc(docId, storyId);
      // Optimistic: remove from list, stay in dialog for multi-add
      setStories((prev) => prev.filter((s) => s.id !== storyId));
      addedCountRef.current += 1;
    } catch {
      toast.error(t`Failed to add story. Please try again.`);
    } finally {
      setAddingStoryId(null);
    }
  };

  function truncate(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength).trimEnd() + '\u2026';
  }

  function formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleDateString(uiLocale('device'), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  // Determine empty state message
  const renderEmptyState = () => {
    if (fetchState === 'loading') return null;

    if (hasAnyStories === false && !debouncedQuery) {
      return (
        <p className="text-sm text-muted-foreground text-center py-8">
          <Trans>You haven&apos;t created any stories yet.</Trans>
        </p>
      );
    }

    if (stories.length === 0 && debouncedQuery) {
      return (
        <p className="text-sm text-muted-foreground text-center py-8">
          <Trans>No stories match &apos;&apos;{debouncedQuery}&apos;&apos;</Trans>
        </p>
      );
    }

    if (stories.length === 0 && hasAnyStories === true) {
      return (
        <p className="text-sm text-muted-foreground text-center py-8">
          <Trans>All your stories are already in this doc.</Trans>
        </p>
      );
    }

    return null;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[80vh] flex flex-col"
        aria-label={t`Select your story`}
      >
        <DialogHeader>
          <DialogTitle><Trans>Select your story</Trans></DialogTitle>
          <DialogDescription className="sr-only">
            <Trans>Search and add your existing stories to this doc.</Trans>
          </DialogDescription>
        </DialogHeader>

        {/* Search input */}
        <Input
          type="search"
          placeholder={t`Search your stories...`}
          aria-label={t`Search your stories`}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        {/* Results area */}
        <div className="flex-1 overflow-y-auto min-h-[200px] max-h-[50vh]">
          {fetchState === 'loading' ? (
            <SectionWait key={debouncedQuery} onRetry={fetchStories}>
              <StoryPickerSkeleton />
            </SectionWait>
          ) : (
            <>
              {renderEmptyState()}
              {stories.length > 0 && (
                <div className="space-y-1">
                  {stories.map((story) => (
                    <div
                      key={story.id}
                      className="flex items-center gap-3 rounded-md px-3 py-2 hover:bg-muted/50 transition-colors"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {truncate(story.content, 80)}
                        </p>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span>{formatDate(story.createdAt)}</span>
                          <InlineVisibilityIcon visibility={story.visibility} />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        disabled={addingStoryId === story.id}
                        onClick={() => handleAddStory(story.id)}
                      >
                        {addingStoryId === story.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <>
                            <Plus className="h-3 w-3" />
                            <Trans>Add</Trans>
                          </>
                        )}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer with count */}
        {fetchState === 'done' && (
          <DialogFooter className="sm:justify-start">
            <p className="text-xs text-muted-foreground">
              {stories.length} {stories.length === 1 ? t`story matches` : t`stories match`}
            </p>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
