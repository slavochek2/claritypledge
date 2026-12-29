import { useLanguage } from '@/i18n/use-language';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { storiesToggleLabel } from './point-card-story-labels';

/** The chevron row that opens and closes a point's stories. */
export function StoriesToggleRow({ expanded, label, onToggle }: {
  expanded: boolean;
  label: string;
  onToggle: () => void;
}) {
  useLanguage();
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <button
        onClick={onToggle}
        className="flex items-center gap-2 text-sm text-gray-600 hover:text-blue-600 transition-colors"
        aria-expanded={expanded}
        aria-label={storiesToggleLabel(expanded)}
      >
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>{label}</span>
      </button>
    </div>
  );
}
