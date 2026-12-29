import { Trans } from '@lingui/react/macro';
import { Mail, Link2 } from 'lucide-react';
import { useLanguage } from '@/i18n/use-language';
import type { LetterMode } from '@/app/types';

/** Who the letter is for: named people by email, or anyone with the link. */
export function LetterModeSelector({ selectedMode, onSelect }: { selectedMode: LetterMode | null; onSelect: (mode: LetterMode) => void }) {
  useLanguage();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {/* 1-to-1 card */}
      <button
        type="button"
        onClick={() => onSelect('one-to-one')}
        className={`text-left p-5 rounded-xl border-2 transition-all ${
          selectedMode === 'one-to-one'
            ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-200'
            : 'border-border hover:border-gray-300 bg-white'
        }`}
      >
        <Mail className={`h-8 w-8 mb-3 ${selectedMode === 'one-to-one' ? 'text-blue-500' : 'text-gray-400'}`} />
        <div className="font-medium text-foreground"><Trans>Specific people</Trans></div>
        <p className="text-sm text-muted-foreground mt-1">
          <Trans>Send by email with a personal invitation link.</Trans>
        </p>
      </button>

      {/* 1-to-many card */}
      <button
        type="button"
        onClick={() => onSelect('one-to-many')}
        className={`text-left p-5 rounded-xl border-2 transition-all ${
          selectedMode === 'one-to-many'
            ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-200'
            : 'border-border hover:border-gray-300 bg-white'
        }`}
      >
        <Link2 className={`h-8 w-8 mb-3 ${selectedMode === 'one-to-many' ? 'text-blue-500' : 'text-gray-400'}`} />
        <div className="font-medium text-foreground"><Trans>Anyone with a link</Trans></div>
        <p className="text-sm text-muted-foreground mt-1">
          <Trans>Share a link &mdash; anyone can read and respond.</Trans>
        </p>
      </button>
    </div>
  );
}
