/**
 * @file InCallOptInSheet.tsx
 * @description P1725 Solution 1: lets a participant who skipped event preparation opt in to
 * the Clarity Meeting Principle from inside the call so they immediately receive their role card.
 * Traps keyboard focus inside the modal (reusing useFocusTrap), isolates Escape from CallScreen,
 * resets on close, and shows inline error recovery.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { useFocusTrap } from './use-focus-trap';

interface Props {
  open: boolean;
  onClose: () => void;
  onOptIn: (comprehensionRating?: number | null) => Promise<boolean>;
}

function InCallOptInDialog({ onClose, onOptIn }: Omit<Props, 'open'>) {
  const [step, setStep] = useState<'confirm' | 'rating'>('confirm');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [returnTo] = useState<HTMLElement | null>(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useFocusTrap(dialogRef, returnTo);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    if (step === 'rating') dialogRef.current?.focus();
  }, [step]);

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const ok = await onOptIn(null);
      if (ok) {
        setStep('rating');
      } else {
        setError('Could not save your opt-in. Please try again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your opt-in. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleRating = async (rating: number) => {
    setSaving(true);
    setError(null);
    try {
      await onOptIn(rating);
      onCloseRef.current();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your rating. You can retry or skip.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Opt in to the Clarity Meeting Principle"
      data-testid="in-call-opt-in-sheet"
      className="fixed inset-0 z-[60] flex items-end justify-center p-3 outline-none sm:items-center"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fixed inset-0 bg-black/70"
      />
      <div className="relative z-10 w-full max-w-md rounded-xl border bg-background p-4 text-foreground shadow-xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">Clarity Meeting Principle</h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <p role="alert" data-testid="in-call-opt-in-error" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {step === 'confirm' ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Opt in to use the Speaker / Listener role card in this call and answer the 0 to 10 understanding check
              during listening rounds.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="ghost" className="min-h-11 sm:flex-1" onClick={onClose} disabled={saving}>
                Not now
              </Button>
              <Button type="button" className="min-h-11 sm:flex-1" onClick={() => void handleConfirm()} disabled={saving} data-testid="in-call-opt-in-confirm">
                {saving ? 'Joining…' : 'Opt in'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-medium text-blue-700">
              You’re opted in — your card is now on your video tile.
            </p>
            <ComprehensionRatingCard
              question="How clearly do you understand the Clarity Meeting Principle?"
              onSelect={(rating) => void handleRating(rating)}
              onSkip={onClose}
              skipLabel="Done"
              disabled={saving}
              wrapScale
              hideSubmitUntilSelected
              className="p-0 shadow-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function InCallOptInSheet({ open, onClose, onOptIn }: Props) {
  if (!open) return null;
  return <InCallOptInDialog onClose={onClose} onOptIn={onOptIn} />;
}
