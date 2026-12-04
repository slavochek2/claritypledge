/**
 * @file comprehension-rating-card.tsx
 * @description 0-10 comprehension rating card used in /live and letter reading flows.
 * Extracted from live-mode-view.tsx to enable reuse across surfaces.
 *
 * NOT the same as rating-card.tsx (paraphrase-loop RatingCard for speaker/listener calibration).
 */

'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { RatingButtons } from '@/app/components/partners/shared';
import { SliderTrack } from '@/app/components/partners/slider-track';

export interface ComprehensionRatingCardProps {
  question?: string;
  onSelect: (rating: number) => void;
  className?: string;
  /** Optional skip handler - when provided, shows Skip button inside the card */
  onSkip?: () => void;
  /** Label for the skip button (default: "Skip") */
  skipLabel?: string;
  /** Optional back handler - when provided, shows Back button inside the card */
  onBack?: () => void;
  /** Disable rating selection and submit (e.g., after submission or while submitting) */
  disabled?: boolean;
  /** Label for the submit button (default: "Submit") */
  submitLabel?: string;
  /** Optional className override for the submit button. Default matches /live style. */
  ctaClassName?: string;
  /** Optional className override for the question heading. Default matches /live style. */
  questionClassName?: string;
  /** Fires on every selection change, before submit. For surfaces that persist the value. */
  onSelectionChange?: (rating: number | null) => void;
  /**
   * Seeds the selection on mount (P1024). A surface that restores a rating across a
   * reload passes it here, so the row shows the number the surface already holds.
   * Without it the card mounts empty while its host's state says a number was given —
   * the submit reads disabled next to a row with nothing highlighted.
   *
   * Uncontrolled after mount: the card owns the value from the first tap onward, so a
   * later change to this prop is ignored. Remount (change `key`) to re-seed.
   */
  initialValue?: number | null;
  /** End labels of the 0-10 row. Default: the comprehension wording (P1389 reuses the card for "recommend"). */
  lowLabel?: string;
  highLabel?: string;
  /** P1542 (founder 2026-10-26): two rows on a narrow screen so every number is a >= 40px target (RatingButtons wrap). */
  wrapScale?: boolean;
  /** P955 / P1725: hide Submit until a rating is selected (avoids rendering a disabled primary control). */
  hideSubmitUntilSelected?: boolean;
  /**
   * P1725 UAT 2: Submit stays enabled with no number picked; pressing it shows this hint under the
   * scale and outlines the numbers, instead of a disabled button that says nothing (P955).
   */
  emptySubmitHint?: string;
  /**
   * P1725 UAT 3 (founder): `slider` answers with the same 0-10 slider as the live round, on every width, instead of 11
   * buttons. Untouched, the thumb is hollow at the middle and no number is picked (Submit then asks for one).
   */
  scale?: 'buttons' | 'slider';
  /** Accessible name of the slider (`scale="slider"`); default the question. */
  sliderLabel?: string;
}

/**
 * P1767: the slider's number row, at one height from the start: empty until a number is picked ("–/10" looked like a minus,
 * founder), and the "pick a number" hint on one line beside it, so neither the first move nor the hint moves anything.
 */
function SliderNumberRow({ rating, hint }: { rating: number | null; hint: string | null }) {
  return (
    <div className="flex h-8 w-full items-center justify-between gap-2" data-testid="rating-number-row">
      {hint ? <p role="alert" data-testid="rating-empty-hint" className="truncate text-xs font-medium text-blue-700">{hint}</p> : <span />}
      {rating !== null && <span className="shrink-0 text-xl font-light tabular-nums text-gray-900">{rating}/10</span>}
    </div>
  );
}

/** The 0-10 scale with its end labels; with `emptyHint`, the scale is ringed and the hint says why Submit did nothing. */
function RatingScaleBlock({ lowLabel, highLabel, emptyHint, marked, selectedRating, onSelect, disabled, wrap, slider }: {
  lowLabel: string;
  highLabel: string;
  emptyHint: string | null;
  marked: boolean;
  selectedRating: number | null;
  onSelect: (rating: number) => void;
  disabled: boolean;
  wrap: boolean;
  /** Set: a 0-10 slider with this accessible name instead of the buttons. */
  slider: string | null;
}) {
  return (
    <>
      <div className="flex items-end justify-between gap-2 text-xs text-muted-foreground w-full max-w-sm">
        <span className="shrink-0 whitespace-nowrap">{lowLabel}</span>
        <span className="text-right">{highLabel}</span>
      </div>
      <div className={`flex w-full justify-center rounded-lg ${emptyHint ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`} data-testid={marked ? 'rating-scale' : undefined}>
        {slider !== null ? (
          <div className="w-full max-w-sm px-1 pt-1">
            <SliderNumberRow rating={selectedRating} hint={emptyHint} />
            <SliderTrack
              value={selectedRating ?? 5}
              onChange={onSelect}
              readonly={disabled}
              muted={selectedRating === null}
              showValue={false}
              expandedHitArea
              ariaLabel={slider}
            />
          </div>
        ) : (
          <RatingButtons selectedValue={selectedRating} onSelect={onSelect} disabled={disabled} wrap={wrap} />
        )}
      </div>
      {emptyHint && slider === null && (
        <p role="alert" data-testid="rating-empty-hint" className="text-xs font-medium text-blue-700">{emptyHint}</p>
      )}
    </>
  );
}

function RatingCardSecondary({ onSkip, skipLabel, onBack }: { onSkip?: () => void; skipLabel: string; onBack?: () => void }) {
  return (
    <>
      {onSkip && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onSkip}
          className="text-muted-foreground min-h-11"
        >
          {skipLabel}
        </Button>
      )}
      {onBack && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="text-muted-foreground"
        >
          Back
        </Button>
      )}
    </>
  );
}

/** The slider's accessible name, or null for the 0-10 buttons. */
function sliderNameFor(scale: 'buttons' | 'slider' | undefined, sliderLabel?: string, question?: string): string | null {
  if (scale !== 'slider') return null;
  return sliderLabel ?? question ?? 'Rating';
}

export function ComprehensionRatingCard({ question, onSelect, className = '', onSkip, skipLabel = 'Speak freely', onBack, disabled = false, submitLabel = 'Submit', ctaClassName, questionClassName, onSelectionChange, initialValue = null, lowLabel = 'Not at all', highLabel = 'Complete cognitive understanding', wrapScale = false, hideSubmitUntilSelected = false, emptySubmitHint, scale, sliderLabel }: ComprehensionRatingCardProps) {
  const [selectedRating, setSelectedRating] = useState<number | null>(initialValue);
  const [showEmptyHint, setShowEmptyHint] = useState(false);

  const handleSelect = (rating: number) => {
    setSelectedRating(rating);
    setShowEmptyHint(false);
    onSelectionChange?.(rating);
  };

  const handleSubmit = () => {
    if (selectedRating !== null) {
      onSelect(selectedRating);
    } else if (emptySubmitHint) {
      setShowEmptyHint(true);
    }
  };

  return (
    <div className={`bg-white rounded-lg p-5 space-y-4 shadow-sm ${className}`}>
      {question && (
        <h2 className={questionClassName ?? 'text-lg font-semibold text-center'}>
          {question}
        </h2>
      )}

      <div className={`flex flex-col items-center space-y-3 ${question ? 'pt-3 border-t' : ''}`}>
        <RatingScaleBlock
          lowLabel={lowLabel}
          highLabel={highLabel}
          emptyHint={showEmptyHint ? emptySubmitHint ?? null : null}
          marked={Boolean(emptySubmitHint)}
          selectedRating={selectedRating}
          onSelect={handleSelect}
          disabled={disabled}
          wrap={wrapScale}
          slider={sliderNameFor(scale, sliderLabel, question)}
        />
        {(!hideSubmitUntilSelected || selectedRating !== null) && (
          <Button
            size="sm"
            className={ctaClassName ?? 'w-full max-w-[200px] mt-2'}
            disabled={(selectedRating === null && !emptySubmitHint) || disabled}
            onClick={handleSubmit}
          >
            {submitLabel}
          </Button>
        )}
        <RatingCardSecondary onSkip={onSkip} skipLabel={skipLabel} onBack={onBack} />
      </div>
    </div>
  );
}
