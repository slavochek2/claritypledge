/**
 * @file doc-header.tsx
 * @description P551: Doc detail page header — back link, inline title editing,
 * and action button slot (children).
 */

import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useState, useRef, useCallback } from 'react';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { toast } from 'sonner';
import { docsService } from '@/app/data/docs-service';
import type { ClarityDoc } from '@/app/types';
import { ARTIFACTS_LETTERS_DRAFTS } from '@/app/pages/artifacts/legacy-redirect-targets';

interface DocHeaderProps {
  doc: ClarityDoc;
  /** Whether current user is the doc owner */
  isOwner: boolean;
  /** Callback after doc is updated (title or visibility) */
  onDocUpdated: (updated: ClarityDoc) => void;
  /** Action buttons rendered top-right next to title */
  children?: React.ReactNode;
}

export function DocHeader({ doc, isOwner, onDocUpdated, children }: DocHeaderProps) {
  useLanguage();
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(doc.title);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleTitleClick = useCallback(() => {
    if (!isOwner) return;
    setTitleValue(doc.title);
    setIsEditingTitle(true);
    // Auto-focus happens via the input's autoFocus prop
  }, [isOwner, doc.title]);

  const saveTitle = useCallback(async () => {
    setIsEditingTitle(false);
    const trimmed = titleValue.trim();
    const finalTitle = trimmed || 'Untitled Doc'; // i18n-ignore: saved, and read back by this name

    if (finalTitle === doc.title) return;

    try {
      const updated = await docsService.updateDoc(doc.id, { title: finalTitle });
      onDocUpdated(updated);
    } catch {
      toast.error(t`Failed to update title`);
      setTitleValue(doc.title);
    }
  }, [titleValue, doc.id, doc.title, onDocUpdated]);

  const handleTitleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveTitle();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setTitleValue(doc.title);
        setIsEditingTitle(false);
      }
    },
    [saveTitle, doc.title]
  );

  return (
    <div className="space-y-3">
      {/* Back link. P1512: FocusHeader renders it in the shell's top bar; it returns to where the author came
          from (usually the Letters list) and only a cold arrival goes to the Drafts tab. */}
      <FocusHeader fallback={ARTIFACTS_LETTERS_DRAFTS} parentName={t`Letters`} />

      {/* Title + action buttons row */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        {/* Title */}
        <div className="flex-1 min-w-0">
          {isEditingTitle ? (
            <input
              ref={inputRef}
              type="text"
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={handleTitleKeyDown}
              maxLength={100}
              autoFocus
              className="w-full text-2xl font-bold bg-transparent border-b-2 border-blue-500 outline-none py-1 text-foreground"
              aria-label={t`Edit doc title`}
            />
          ) : isOwner ? (
            <button
              type="button"
              className="text-2xl font-bold text-foreground cursor-pointer hover:text-blue-600 transition-colors text-left"
              onClick={handleTitleClick}
              aria-label={t`Edit title: ${doc.title}`}
            >
              {doc.title}
            </button>
          ) : (
            <h1 className="text-2xl font-bold text-foreground">
              {doc.title}
            </h1>
          )}
        </div>

        {/* Action buttons — passed as children */}
        {children}
      </div>
    </div>
  );
}
