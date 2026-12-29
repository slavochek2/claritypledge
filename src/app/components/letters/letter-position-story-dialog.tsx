/**
 * @file letter-position-story-dialog.tsx
 * @description P904 plan addendum: in-place dialog for adding or viewing a
 * position-explanation story on a letter results point. Replaces the two-hop
 * /create?pointId= → /story/:id navigation with a modal that keeps the user
 * on the results page and triggers a refetch on save.
 *
 * Two modes:
 *   add  — Textarea + Save / Cancel. On save: createLetterPositionStory →
 *           onSaved() (parent refetch) → toast → close.
 *   view — Read-only content, author name, and close button.
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { VisibilityLine } from '@/app/components/shared/visibility-line';
import { Translatable } from '@/app/components/shared/Translatable';
import { SharedIcon } from '@/app/components/canvas/canvas-audience';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { stripHashtags } from '@/lib/utils';
import { createLetterPositionStory, updateLetterPositionStory } from '@/app/data/letters-service';
import type { LetterPositionStory } from '@/app/data/letters-service';
import type { PositionType } from '@/app/types';
import { explainWhyLabel, explainPlaceholder } from '@/app/utils/position-helpers';

// ============================================================================
// TYPES
// ============================================================================

interface AddMode {
  mode: 'add';
  pointId: string;
  pointTitle?: string;
  position?: PositionType;
  /** The new story's visibility. Unset: private (letters). P1508's canvas passes the point's. */
  visibility?: 'public' | 'private';
  /** P1515: on a canvas, who will read the story ("Visible to you and …"); shown in place of the
   *  visibility line, and only for a private story (a public one still says it will be public). */
  audienceNote?: string;
}

interface EditMode {
  mode: 'edit';
  story: LetterPositionStory;
  pointId: string;
  pointTitle?: string;
  position?: PositionType;
}

interface ViewMode {
  mode: 'view';
  story: LetterPositionStory;
  pointTitle?: string;
}

export type PositionStoryDialogState = AddMode | EditMode | ViewMode;

/** Private to the letter's two people, so it is read through the delivery. One's own words need no translation. */
const replyRef = (story: LetterPositionStory) =>
  story.deliveryId && !story.isOwn ? { kind: 'letter_reply' as const, id: story.storyId, letter: story.deliveryId } : null;

interface LetterPositionStoryDialogProps {
  state: PositionStoryDialogState | null;
  onClose: () => void;
  onSaved: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function LetterPositionStoryDialog({
  state,
  onClose,
  onSaved,
}: LetterPositionStoryDialogProps) {
  useLanguage();
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (state?.mode === 'edit') {
      setContent(stripHashtags(state.story.content, state.story.tags));
    } else if (!state) {
      setContent('');
    }
  }, [state]);

  const open = state !== null;

  async function handleSave() {
    if (state?.mode !== 'add' && state?.mode !== 'edit') return;
    const trimmed = content.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      if (state.mode === 'edit') {
        const ok = await updateLetterPositionStory(state.story.storyId, trimmed);
        if (!ok) {
          toast.error(t`Failed to update story. Please try again.`);
          return;
        }
        toast.success(t`Story updated`);
      } else {
        const result = await createLetterPositionStory(state.pointId, trimmed, state.visibility);
        if (!result) {
          toast.error(t`Failed to save story. Please try again.`);
          return;
        }
        toast.success(t`Story added`);
      }
      setContent('');
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  function handleOpenChange(open: boolean) {
    if (!open) {
      setContent('');
      onClose();
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-sm">
        {(state?.mode === 'add' || state?.mode === 'edit') && (
          <>
            <DialogHeader>
              <DialogTitle>
                {state.position ? explainWhyLabel(state.position) : (state.mode === 'edit' ? t`Update your story` : t`Add a story`)}
              </DialogTitle>
            </DialogHeader>
            {/* P1508: a story that will be public says so before Save, as /create does (P610). */}
            {state.mode === 'add' && state.visibility && (
              state.audienceNote && state.visibility === 'private' ? (
                <div role="status" className="flex items-center gap-2 rounded-lg border border-border bg-muted p-2.5 text-sm text-foreground" data-testid="canvas-composer-audience">
                  <SharedIcon label={state.audienceNote} />
                  <span>{state.audienceNote}</span>
                </div>
              ) : (
                <VisibilityLine visibility={state.visibility} source={t`Matches point visibility`} />
              )
            )}
            <Textarea
              placeholder={state.position ? explainPlaceholder(state.position) : t`Share your position or reasoning…`}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={5}
              className="resize-none"
              autoFocus
            />
            <DialogFooter className="flex gap-2">
              <Button
                variant="ghost"
                onClick={() => { setContent(''); onClose(); }}
                disabled={saving}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving || content.trim().length === 0}
              >
                {saving ? t`Saving…` : t`Save`}
              </Button>
            </DialogFooter>
          </>
        )}

        {state?.mode === 'view' && (
          <>
            <DialogHeader>
              <DialogTitle>
                {state.story.isOwn ? t`My story` : t`${state.story.authorName}'s story`}
              </DialogTitle>
              {state.pointTitle && (
                <DialogDescription className="text-sm text-muted-foreground">
                  <Trans>On: {state.pointTitle}</Trans>
                </DialogDescription>
              )}
            </DialogHeader>
            {/* R7: proper story card (avatar + name + hashtag-stripped body),
                matching live-story-card-expanded, not a raw text box. */}
            <div className="rounded-lg border border-border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2">
                <GravatarAvatar
                  name={state.story.authorName}
                  photoUrl={state.story.authorAvatarUrl ?? undefined}
                  avatarColor={state.story.authorAvatarColor ?? undefined}
                  isPledger={state.story.authorHasPledged}
                  size="sm"
                />
                <span className="text-sm font-medium text-foreground">
                  {state.story.authorName}
                </span>
              </div>
              <Translatable of={replyRef(state.story)} text={state.story.content}>{(words) => (
                <p className="text-sm text-foreground whitespace-pre-wrap">
                  {stripHashtags(words, state.story.tags)}
                </p>
              )}</Translatable>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                <Trans>Close</Trans>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
