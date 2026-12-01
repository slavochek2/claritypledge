/**
 * @file InCallOptInSheet.tsx
 * @description P1725 Solution 1: lets a participant who skipped event preparation opt in to
 * the Clarity Meeting Principle from inside the call so they immediately receive their role card.
 */
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';

interface Props {
  open: boolean;
  onClose: () => void;
  onOptIn: (rating: number | null) => Promise<boolean>;
}

export function InCallOptInSheet({ open, onClose, onOptIn }: Props) {
  const [step, setStep] = useState<'confirm' | 'rating'>('confirm');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleConfirm = async () => {
    setSaving(true);
    try {
      const ok = await onOptIn(null);
      if (ok) setStep('rating');
    } finally {
      setSaving(false);
    }
  };

  const handleRating = async (rating: number) => {
    setSaving(true);
    try {
      await onOptIn(rating);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Opt in to the Clarity Meeting Principle"
      data-testid="in-call-optin-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="w-full max-w-md rounded-xl border bg-background p-5 text-foreground shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold">Clarity Meeting Principle</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-muted"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {step === 'confirm' ? (
          <div className="mt-3 space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Opt in to use the Speaker / Listener role card in this call and answer the 0 to 10 understanding check
              during listening rounds.
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" className="min-h-10" onClick={onClose}>
                Not now
              </Button>
              <Button
                type="button"
                className="min-h-10"
                disabled={saving}
                data-testid="in-call-optin-confirm"
                onClick={() => void handleConfirm()}
              >
                {saving ? 'Opting in…' : 'Opt in'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3">
            <ComprehensionRatingCard
              question="How well do you understand the Clarity Meeting Principle?"
              onSelect={(rating) => void handleRating(rating)}
              onSkip={onClose}
              skipLabel="Done"
              disabled={saving}
              wrapScale
              className="p-0 shadow-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}
