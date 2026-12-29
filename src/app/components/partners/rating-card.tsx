/**
 * @file rating-card.tsx
 * @description V2: 0-10 button rating UI for the paraphrase loop.
 * Speaker rates understanding, Listener self-assesses, both see calibration gap.
 *
 * Changes from V1:
 * - Replaced 0-100 slider with 0-10 buttons
 * - Less cognitive load, faster selection
 * - Gap calculation works on 0-10 scale
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { CheckCircle2, AlertCircle, ArrowRight } from 'lucide-react';
import { RatingButtons } from './shared';

// Helper to get label for a rating value
function getRatingLabel(value: number): string {
  return `${value}/10`;
}

/** The verdict on the listener; `gap` is the speaker's number minus the listener's own. */
function gapLabel(gap: number, listenerName: string): { text: string; color: string } {
  if (Math.abs(gap) <= 1) return { text: t`Well calibrated!`, color: 'text-green-600' };
  return {
    text: gap > 0 ? t`${listenerName} underestimated (+${gap})` : t`${listenerName} overestimated (${gap})`,
    color: 'text-blue-600',
  };
}

/** This person has rated and the other has not. */
function RatingWaiting({ otherName, myRating }: { otherName: string; myRating: number | undefined }) {
  useLanguage();
  return (
    <div className="space-y-4 p-4 bg-muted/50 rounded-lg text-center">
      <div className="animate-pulse">
        <p className="text-muted-foreground">
          <Trans>Waiting for {otherName} to rate...</Trans>
        </p>
        <p className="text-2xl font-bold mt-2"><Trans>Your rating: {getRatingLabel(myRating ?? 0)}</Trans></p>
      </div>
    </div>
  );
}

interface RatingCardProps {
  /** Whether this is the speaker's view (rates understanding) or listener's (self-assess) */
  role: 'speaker' | 'listener';
  /** The idea being discussed */
  ideaText: string;
  /** The paraphrase being rated */
  paraphraseText: string;
  /** Speaker's name (for display) */
  speakerName: string;
  /** Listener's name (for display) */
  listenerName: string;
  /**
   * Called when rating is submitted. Resolves true once the rating has landed. P1224: the card
   * shows the waiting state only then; on false or a rejection the rating and correction stay in
   * place so the person can submit again.
   */
  onSubmitRating: (rating: number, correction?: string) => Promise<boolean>;
  /** Called when speaker accepts understanding (even if < 5) */
  onAcceptUnderstanding?: () => void;
  /** Whether waiting for the other person to rate */
  isWaiting?: boolean;
  /** The other person's rating (shown after both rate) */
  otherRating?: number;
  /** This person's submitted rating */
  myRating?: number;
  /** Correction text from speaker (shown to listener) */
  correctionText?: string;
  /** Current round number */
  roundNumber: number;
  /** Whether this is disabled */
  disabled?: boolean;
}

export function RatingCard({
  role,
  ideaText,
  paraphraseText,
  speakerName,
  listenerName,
  onSubmitRating,
  onAcceptUnderstanding,
  isWaiting: _isWaiting = false,
  otherRating,
  myRating,
  correctionText,
  roundNumber,
  disabled = false,
}: RatingCardProps) {
  useLanguage();
  const [rating, setRating] = useState<number | null>(null);
  const [correction, setCorrection] = useState('');
  const [hasSubmitted, setHasSubmitted] = useState(myRating !== undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isSpeaker = role === 'speaker';
  const bothRated = myRating !== undefined && otherRating !== undefined;

  // Silence unused variable warning
  void _isWaiting;

  const handleSubmit = async () => {
    if (rating === null || isSubmitting) return;
    setIsSubmitting(true);
    try {
      // P1224: "submitted" means the rating landed — never a write that may still be refused,
      // which would strand this person on a waiting screen nothing can resolve.
      if (await onSubmitRating(rating, isSpeaker ? correction : undefined)) setHasSubmitted(true);
    } catch {
      /* the rating and correction stay in place for another submit */
    } finally {
      setIsSubmitting(false);
    }
  };

  // Show results view when both have rated
  if (bothRated) {
    // The result reads the same for both people: "mine" is the speaker's number only on the speaker's screen (P1982).
    const speakerRating = isSpeaker ? myRating : otherRating;
    const listenerRating = isSpeaker ? otherRating : myRating;
    const gapInfo = gapLabel(speakerRating - listenerRating, listenerName);

    return (
      <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
        <div className="text-center">
          <p className="text-sm text-muted-foreground mb-1"><Trans>Round {roundNumber}</Trans></p>
          <h3 className="font-medium"><Trans>Calibration Check</Trans></h3>
        </div>

        {/* Both ratings displayed */}
        <div className="grid grid-cols-2 gap-4 text-center">
          <div className="p-3 bg-background rounded-lg">
            <p className="text-xs text-muted-foreground mb-1"><Trans>{speakerName}'s Rating</Trans></p>
            <p className="text-2xl font-bold">{getRatingLabel(speakerRating)}</p>
          </div>
          <div className="p-3 bg-background rounded-lg">
            <p className="text-xs text-muted-foreground mb-1"><Trans>{listenerName}'s Self-Assessment</Trans></p>
            <p className="text-2xl font-bold">{getRatingLabel(listenerRating)}</p>
          </div>
        </div>

        {/* Calibration gap */}
        <div className="text-center p-3 bg-background rounded-lg">
          <p className="text-xs text-muted-foreground mb-1"><Trans>Calibration Gap</Trans></p>
          <p className={`font-medium ${gapInfo.color}`}>{gapInfo.text}</p>
        </div>

        {/* Correction text if provided */}
        {correctionText && (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-sm font-medium text-blue-800 mb-1">
              <AlertCircle className="inline h-4 w-4 mr-1" />
              <Trans>What I meant:</Trans>
            </p>
            <p className="text-blue-900">{correctionText}</p>
          </div>
        )}

        {/* Actions - only speaker can accept or continue */}
        {isSpeaker && myRating < 10 && (
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => {
                setHasSubmitted(false);
                setRating(null);
                setCorrection('');
              }}
              disabled={disabled}
            >
              <Trans>Try Again</Trans>
            </Button>
            <Button
              className="flex-1"
              onClick={onAcceptUnderstanding}
              disabled={disabled}
            >
              <CheckCircle2 className="h-4 w-4 mr-2" />
              <Trans>Accept as Understood</Trans>
            </Button>
          </div>
        )}

        {isSpeaker && myRating === 10 && (
          <div className="flex items-center justify-center text-green-600">
            <CheckCircle2 className="h-5 w-5 mr-2" />
            <span className="font-medium"><Trans>Perfect understanding achieved!</Trans></span>
          </div>
        )}

        {!isSpeaker && (
          <p className="text-center text-sm text-muted-foreground">
            <Trans>Waiting for {speakerName} to decide...</Trans>
          </p>
        )}
      </div>
    );
  }

  // Waiting state
  if (hasSubmitted && !bothRated) {
    return <RatingWaiting otherName={isSpeaker ? listenerName : speakerName} myRating={myRating} />;
  }

  // Rating input view
  return (
    <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
      <div className="text-center">
        <p className="text-sm text-muted-foreground mb-1"><Trans>Round {roundNumber}</Trans></p>
        <h3 className="font-medium">
          {isSpeaker ? t`How well did they understand?` : t`How well do you think you understood?`}
        </h3>
      </div>

      {/* Show what's being rated */}
      <div className="space-y-3">
        <div className="p-3 bg-background rounded-lg">
          <p className="text-xs text-muted-foreground mb-1"><Trans>Original idea:</Trans></p>
          <p className="text-sm">{ideaText}</p>
        </div>
        <div className="flex justify-center">
          <ArrowRight className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="p-3 bg-background rounded-lg">
          <p className="text-xs text-muted-foreground mb-1"><Trans>Paraphrase:</Trans></p>
          <p className="text-sm">{paraphraseText}</p>
        </div>
      </div>

      {/* Rating buttons */}
      <div className="space-y-3">
        <span className="text-sm text-muted-foreground"><Trans>Understanding:</Trans></span>

        <RatingButtons
          selectedValue={rating}
          onSelect={setRating}
          disabled={disabled}
        />
      </div>

      {/* Correction field (speaker only, if rating < 10) */}
      {isSpeaker && rating !== null && rating < 10 && (
        <div className="space-y-2">
          <Label htmlFor="correction"><Trans>What did they miss? (optional)</Trans></Label>
          <Textarea
            id="correction"
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            placeholder={t`Clarify what you meant...`}
            disabled={disabled}
            className="min-h-[80px]"
          />
        </div>
      )}

      {/* Submit button */}
      <Button
        onClick={handleSubmit}
        disabled={disabled || rating === null || isSubmitting}
        className="w-full"
        size="lg"
      >
        <Trans>Submit Rating</Trans>
      </Button>
    </div>
  );
}
