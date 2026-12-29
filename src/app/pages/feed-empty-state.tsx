import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useLanguage } from '@/i18n/use-language';

interface FeedEmptyStateProps {
  activeTags: string[];
  searchQuery: string;
  activeTab: string;
  onBrowseAll: () => void;
}

/** What the feed says when there is nothing to list: a tag with no content, a search with no match, or an empty feed. */
export function FeedEmptyState({ activeTags, searchQuery, activeTab, onBrowseAll }: FeedEmptyStateProps) {
  useLanguage();
  const hashTags = activeTags.map(tag => `#${tag}`);
  const eitherTag = hashTags.length > 0 ? hashTags.reduce((first, second) => t`${first} or ${second}`) : '';
  return (
    <div className="text-center py-12">
      {activeTags.length > 0 ? (
        <>
          <h2 className="text-lg font-medium text-foreground mb-2">
            <Trans>No content matching {eitherTag} yet</Trans>
          </h2>
          <button
            onClick={onBrowseAll}
            className="text-blue-600 hover:text-blue-700 font-medium transition-colors"
          >
            <Trans>Browse all content</Trans>
          </button>
        </>
      ) : searchQuery.trim() ? (
        <p className="text-muted-foreground">
          {activeTab === 'stories' ? <Trans>No stories matching &ldquo;{searchQuery}&rdquo;</Trans> : <Trans>No points matching &ldquo;{searchQuery}&rdquo;</Trans>}
        </p>
      ) : (
        <>
          <h2 className="text-lg font-medium text-foreground mb-2">
            <Trans>No public content yet</Trans>
          </h2>
          <p className="text-muted-foreground">
            <Trans>Stories and points shared publicly will appear here.</Trans>
          </p>
        </>
      )}
    </div>
  );
}
