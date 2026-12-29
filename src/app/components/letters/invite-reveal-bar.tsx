import { t } from '@lingui/core/macro';
import type { Ref } from 'react';
import { LetterPrimaryCta } from '@/app/components/letters/letter-primary-cta';
import type { PositionStoryDialogState } from '@/app/components/letters/letter-position-story-dialog';
import { FixedBottomBar } from '@/app/components/shared/fixed-bottom-bar';
import { explainWhyLabel } from '@/app/utils/position-helpers';
import type { LetterPositionStory } from '@/app/data/letters-service';
import type { PositionType } from '@/app/types';

interface InviteRevealBarProps {
  barRef: Ref<HTMLDivElement>;
  /** The reader's story on this point, when they already wrote one. */
  existingStory: LetterPositionStory | undefined;
  userPos: PositionType | null;
  pointId: string;
  advanceLabel: string;
  skipLabel: string;
  onAdvance: () => void;
  onOpenDialog: (state: PositionStoryDialogState) => void;
}

/**
 * P952: the bottom bar under a revealed point for an invited receiver.
 * A function, not a component: the letter draws the plain "next" bar in the same place, so the bar
 * is updated, not rebuilt, when one takes over from the other.
 */
export function inviteRevealBar({
  barRef,
  existingStory,
  userPos,
  pointId,
  advanceLabel,
  skipLabel,
  onAdvance,
  onOpenDialog,
}: InviteRevealBarProps) {
  if (existingStory) {
    // P964 D2: answered reveal — forward is primary; overwrite is secondary.
    // [FOUNDER DECISION: exact overwrite label — UAT]
    const overwriteLabel = existingStory.isOwn ? t`Overwrite my story` : t`Overwrite story`;
    return (
      <FixedBottomBar ref={barRef}>
        <LetterPrimaryCta
          label={advanceLabel}
          onClick={onAdvance}
          icon="arrow"
        />
        <LetterPrimaryCta
          label={overwriteLabel}
          onClick={() => onOpenDialog({ mode: 'edit', story: existingStory, pointId, position: userPos ?? undefined })}
          variant="outline"
        />
      </FixedBottomBar>
    );
  }
  const addLabel = userPos ? explainWhyLabel(userPos as PositionType) : t`Add a story`;
  return (
    <FixedBottomBar ref={barRef}>
      <LetterPrimaryCta label={addLabel} onClick={() => onOpenDialog({ mode: 'add', pointId, position: userPos ?? undefined })} />
      <LetterPrimaryCta
        label={skipLabel}
        onClick={onAdvance}
        variant="secondary"
      />
    </FixedBottomBar>
  );
}
