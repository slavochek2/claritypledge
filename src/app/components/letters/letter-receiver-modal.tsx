/**
 * @file letter-receiver-modal.tsx
 * @description P661: Receiver setup modal for letter composition.
 * Replaces the wizard's ModeStep — opens as a dialog on the doc page.
 *
 * P664: Added `mode` prop to support "add-recipient" variant:
 * - mode="compose" (default): current behavior — mode selector, "Continue" button
 * - mode="add-recipient": no mode selector, title "Add recipient(s)", button "Send Invitation",
 *   requires `letterId` prop, calls `addRecipientToSealed` per row on submit
 *
 * P682: Multi-recipient support for private doc compose flow:
 * - Private docs skip mode selector, show recipient form directly
 * - Dynamic recipient rows with per-row email lookup
 * - ReceiverSetupResult.recipients replaces single receiverName
 *
 * P688: RecipientRow unified as the sole recipient-entry path across all modes.
 * Old flat single-recipient state and JSX removed. Add-recipient mode now
 * batches addRecipientToSealed calls with per-row partial-failure handling.
 */

import { isStandIn } from '@/i18n/no-name';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useCallback, useRef, useEffect } from 'react';
import { X } from 'lucide-react';
import { LetterModeSelector } from './letter-mode-selector';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/auth';
import { useUnmountClearedTimer } from './use-unmount-cleared-timer';
import { agreementsService } from '@/app/data/agreements-service';
import type { AgreementParty, ProfileSearchResult } from '@/app/data/agreements-service';
import { ProfilePickerInput } from '@/app/components/shared/profile-picker-input';
import { analytics } from '@/lib/mixpanel';
import { sendAddRecipients } from './add-recipients';
import { invokeLetterEmails } from '@/lib/letter-emails';
import { withNotInChat } from '@/app/data/letter-chat-skipped';
import { toast } from 'sonner';
import type { LetterMode } from '@/app/types';

function isExistingUserWithName(party: { name: string }): boolean {
  const name = party.name?.trim();
  return !!name && !isStandIn(name, 'Unknown');
}

export interface ReceiverSetupResult {
  mode: LetterMode;
  emails: string[];
  // P878: a picker-selected recipient carries profileId and an empty email —
  // the seal RPC resolves the email in-DB (AD-6).
  recipients: Array<{ email: string; name: string; profileId?: string }>;
}

// ─── Recipient row types ─────────────────────────────────────────────────────

interface RecipientState {
  id: string;
  email: string;
  name: string;
  isLookingUp: boolean;
  lookupResult: AgreementParty | 'not-found' | null;
  isNameLocked: boolean;
  emailError: string | null;
  // P878: picker-selected person (addressed by profile_id; email stays empty)
  selected: ProfileSearchResult | null;
}

function createEmptyRecipient(): RecipientState {
  return {
    id: `row-${Math.random().toString(36).slice(2)}`,
    email: '',
    name: '',
    isLookingUp: false,
    lookupResult: null,
    isNameLocked: false,
    emailError: null,
    selected: null,
  };
}

// ─── RecipientRow internal component ─────────────────────────────────────────

interface RecipientRowProps {
  recipient: RecipientState;
  index: number;
  isOnly: boolean;
  currentUserEmail: string;
  allEmails: string[];
  onUpdate: (id: string, field: Partial<RecipientState>) => void;
  onRemove: (id: string) => void;
  showValidationErrors: boolean;
  autoFocus: boolean;
}

function RecipientRow({
  recipient,
  index,
  isOnly,
  currentUserEmail,
  allEmails,
  onUpdate,
  onRemove,
  showValidationErrors,
  autoFocus,
}: RecipientRowProps) {
  useLanguage();
  const debounceRef = useUnmountClearedTimer();
  // P878: the picker owns its input — focus the row's input through the wrapper.
  const pickerWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) {
      pickerWrapRef.current?.querySelector('input')?.focus();
    }
  }, [autoFocus]);

  const handleEmailChange = useCallback(
    (value: string) => {
      onUpdate(recipient.id, {
        email: value,
        lookupResult: null,
        emailError: null,
        ...(recipient.isNameLocked ? { isNameLocked: false, name: '' } : {}),
      });

      if (debounceRef.current) clearTimeout(debounceRef.current);

      const trimmed = value.trim();
      if (!trimmed.includes('@')) return;

      // Self-send check (immediate, before lookup)
      if (currentUserEmail && trimmed.toLowerCase() === currentUserEmail.toLowerCase()) {
        onUpdate(recipient.id, {
          emailError: t`You can't send a letter to yourself`,
          isLookingUp: false,
        });
        return;
      }

      // Duplicate check
      const lowerEmail = trimmed.toLowerCase();
      const isDuplicate = allEmails.some(
        (e, i) => i !== index && e.toLowerCase() === lowerEmail
      );
      if (isDuplicate) {
        onUpdate(recipient.id, {
          emailError: t`Already added`,
          isLookingUp: false,
        });
        return;
      }

      debounceRef.current = setTimeout(async () => {
        onUpdate(recipient.id, { isLookingUp: true });
        try {
          const party = await agreementsService.lookupUserByEmail(trimmed);
          analytics.track('letter_email_lookup', { found: !!party });
          const result: AgreementParty | 'not-found' = party ?? 'not-found';

          if (party && isExistingUserWithName(party)) {
            onUpdate(recipient.id, {
              lookupResult: result,
              name: party.name,
              isNameLocked: true,
              isLookingUp: false,
            });
          } else {
            onUpdate(recipient.id, {
              lookupResult: result,
              isLookingUp: false,
            });
          }
        } catch {
          onUpdate(recipient.id, { isLookingUp: false });
        }
      }, 400);
    },
    [recipient.id, recipient.isNameLocked, currentUserEmail, allEmails, index, onUpdate, debounceRef]
  );

  // P878: picker selection — recipient addressed by profile_id, name auto-filled + locked
  const handlePickerSelect = useCallback(
    (result: ProfileSearchResult | null) => {
      if (result) {
        onUpdate(recipient.id, {
          selected: result,
          name: result.name,
          isNameLocked: true,
          email: '',
          emailError: null,
          lookupResult: null,
          isLookingUp: false,
        });
      } else {
        onUpdate(recipient.id, {
          selected: null,
          isNameLocked: false,
          name: '',
        });
      }
    },
    [recipient.id, onUpdate]
  );

  // Determine errors for display (a picker selection satisfies the recipient requirement)
  const emailEmpty = showValidationErrors && !recipient.selected && !recipient.email.trim();
  const emailInvalid = !!(showValidationErrors && !recipient.selected && recipient.email.trim() && !recipient.email.trim().includes('@'));
  const nameEmpty = showValidationErrors && !recipient.name.trim() && recipient.email.trim();
  const hasEmailError = !!recipient.emailError || emailEmpty || emailInvalid;

  // Hint text logic
  let hintText: { text: string; className: string } | null = null;
  if (recipient.emailError) {
    hintText = { text: recipient.emailError, className: 'text-sm text-red-500' };
  } else if (recipient.isNameLocked) {
    hintText = { text: t`Using their registered name`, className: 'text-xs text-muted-foreground' };
  } else if (recipient.lookupResult === 'not-found') {
    hintText = { text: t`No account — they’ll be invited to join`, className: 'text-xs text-muted-foreground' };
  } else if (emailEmpty) {
    hintText = { text: t`Email is required`, className: 'text-sm text-red-500' };
  } else if (emailInvalid) {
    hintText = { text: t`Invalid email format`, className: 'text-sm text-red-500' };
  }

  return (
    <div
      className="relative rounded-lg border border-border p-3 space-y-2 sm:space-y-0 sm:grid sm:grid-cols-2 sm:gap-3 sm:items-start"
      role="group"
      aria-label={t`Recipient ${index + 1}`}
    >
      {/* Remove button — top-right, hidden if isOnly */}
      {!isOnly && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute -top-2 -right-2 min-w-11 min-h-11 z-10"
          aria-label={t`Remove recipient ${index + 1}`}
          onClick={() => onRemove(recipient.id)}
          type="button"
        >
          <X className="h-4 w-4 text-muted-foreground" />
        </Button>
      )}

      {/* Recipient field — P878 picker (name typeahead) with email first-contact fallback */}
      <div className="space-y-1" ref={pickerWrapRef}>
        <ProfilePickerInput
          value={recipient.email}
          onValueChange={handleEmailChange}
          selected={recipient.selected}
          onSelect={handlePickerSelect}
          placeholder={t`Name or email address`}
          ariaLabel={t`Name or email for recipient ${index + 1}`}
          hasError={hasEmailError}
          isBusy={recipient.isLookingUp}
        />
        {hintText && (
          <p className={hintText.className} role={recipient.emailError || emailEmpty || emailInvalid ? 'alert' : 'status'}>
            {hintText.text}
          </p>
        )}
      </div>

      {/* Name field */}
      <div className="space-y-1">
        <Input
          type="text"
          placeholder={t`Full name`}
          value={recipient.name}
          onChange={(e) => onUpdate(recipient.id, { name: e.target.value })}
          readOnly={recipient.isNameLocked}
          className={`${recipient.isNameLocked ? 'bg-muted text-muted-foreground' : ''} ${nameEmpty ? 'border-red-500' : ''}`}
          aria-label={t`Full name for recipient ${index + 1}`}
        />
        {nameEmpty && (
          <p className="text-sm text-red-500" role="alert"><Trans>Name is required</Trans></p>
        )}
      </div>
    </div>
  );
}

// ─── Modal props ─────────────────────────────────────────────────────────────

// Props for compose mode (default)
interface ComposeModalProps {
  mode?: 'compose';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPrivateDoc: boolean;
  docId: string;
  storyCount: number;
  onSubmit: (result: ReceiverSetupResult) => void;
  letterId?: never;
  onRecipientAdded?: never;
}

// Props for add-recipient mode
interface AddRecipientModalProps {
  mode: 'add-recipient';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  letterId: string;
  onRecipientAdded: () => void;
  isPrivateDoc?: never;
  docId?: never;
  storyCount?: never;
  onSubmit?: never;
}

type LetterReceiverModalProps = ComposeModalProps | AddRecipientModalProps;

export function LetterReceiverModal(props: LetterReceiverModalProps) {
  useLanguage();
  const { open, onOpenChange } = props;
  const isAddRecipientMode = props.mode === 'add-recipient';
  const isPrivateDoc = !isAddRecipientMode && props.isPrivateDoc;

  const { user } = useAuth();

  // In add-recipient mode and private docs, skip mode selector — auto-select one-to-one
  const [selectedMode, setSelectedMode] = useState<LetterMode | null>(
    isAddRecipientMode || isPrivateDoc ? 'one-to-one' : null
  );

  // ── Recipient state ──────────────────────────────────────────────────────────
  const [recipients, setRecipients] = useState<RecipientState[]>([createEmptyRecipient()]);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // ── Computed values ──────────────────────────────────────────────────────────

  const allEmails = recipients.map((r) => r.email.trim());

  // Show recipient form for: add-recipient mode, private doc compose, public doc one-to-one compose
  const showRecipientForm = isAddRecipientMode || isPrivateDoc || selectedMode === 'one-to-one';

  // Rows that have any content entered (used for validation)
  const filledRowsForValidation = recipients.filter(
    (r) => r.selected !== null || r.email.trim() !== '' || r.name.trim() !== ''
  );

  // P878: a row is addressable via a picker selection (profile_id) OR a typed email
  const recipientCanProceed =
    filledRowsForValidation.length > 0 &&
    filledRowsForValidation.every(
      (r) =>
        (r.selected !== null || r.email.trim().includes('@')) &&
        r.name.trim().length > 0 &&
        !r.emailError
    );

  const canProceed =
    isAddRecipientMode
      ? recipientCanProceed
      : selectedMode === 'one-to-many'
        ? true
        : selectedMode === 'one-to-one'
          ? recipientCanProceed
          : false;

  // ── Recipient helpers ────────────────────────────────────────────────────────

  const handleRecipientUpdate = useCallback((id: string, fields: Partial<RecipientState>) => {
    setRecipients((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...fields } : r))
    );
  }, []);

  const handleRecipientRemove = useCallback((id: string) => {
    setRecipients((prev) => {
      const filtered = prev.filter((r) => r.id !== id);
      return filtered.length === 0 ? [createEmptyRecipient()] : filtered;
    });
  }, []);

  const handleAddRecipient = useCallback(() => {
    if (recipients.length >= 20) return;
    const newRow = createEmptyRecipient();
    setRecipients((prev) => [...prev, newRow]);
    setLastAddedId(newRow.id);
  }, [recipients.length]);

  // ── Form helpers ─────────────────────────────────────────────────────────────

  const resetForm = () => {
    setSubmitting(false);
    setRecipients([createEmptyRecipient()]);
    setShowValidationErrors(false);
    setLastAddedId(null);
    if (!isAddRecipientMode && !isPrivateDoc) setSelectedMode(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetForm();
    onOpenChange(nextOpen);
  };

  const handleSubmit = async () => {
    if (submitting) return;

    // ── One-to-many compose: no recipients needed ─────────────────────────────
    if (!isAddRecipientMode && selectedMode === 'one-to-many') {
      analytics.track('letter_created', {
        doc_id: (props as ComposeModalProps).docId,
        mode: 'one-to-many',
        story_count: (props as ComposeModalProps).storyCount,
      });
      (props as ComposeModalProps).onSubmit({ mode: 'one-to-many', emails: [], recipients: [] });
      return;
    }

    // For all recipient paths: validate
    const filledRows = recipients.filter(
      (r) => r.selected !== null || r.email.trim() !== '' || r.name.trim() !== ''
    );

    if (filledRows.length === 0) {
      setShowValidationErrors(true);
      return;
    }

    const hasErrors = filledRows.some(
      (r) =>
        (r.selected === null && !r.email.trim().includes('@')) ||
        !r.name.trim() ||
        !!r.emailError
    );
    if (hasErrors) {
      setShowValidationErrors(true);
      setRecipients(filledRows.length > 0 ? filledRows : [createEmptyRecipient()]);
      return;
    }

    // P878: picker rows carry profileId with an empty email — the seal/add RPCs
    // resolve the email in-DB (AD-6).
    const builtRecipients = filledRows.map((r) => ({
      email: r.email.trim().toLowerCase(),
      name: r.name.trim(),
      profileId: r.selected?.profileId,
    }));

    // ── Add-recipient mode: batch addRecipientToSealed with partial-failure ────
    if (isAddRecipientMode) {
      setSubmitting(true);

      // P1650: notInChat = recipients whose letter card was not posted to chat (the letter itself was added and sent).
      const { sendResults, notInChat } = await sendAddRecipients(props.letterId, filledRows, builtRecipients);

      setSubmitting(false);

      const succeeded = sendResults.filter((r) => r.success);
      const failed = sendResults.filter((r) => !r.success);

      // Fire-and-forget email notifications for any successful adds
      if (succeeded.length > 0) {
        invokeLetterEmails(props.letterId);
      }

      if (failed.length === 0) {
        // All succeeded
        const count = succeeded.length;
        const firstEmail = succeeded[0]?.email;
        toast.success(
          withNotInChat(count === 1 && firstEmail !== undefined ? t`Invitation sent to ${firstEmail}` : t`Invitations sent to ${count} people`, notInChat)
        );
        resetForm();
        onOpenChange(false);
        props.onRecipientAdded();
      } else if (succeeded.length === 0) {
        // All failed — keep all rows, show errors
        const failedIds = new Set(failed.map((f) => f.id));
        setRecipients((prev) =>
          prev.map((r) => {
            if (!failedIds.has(r.id)) return r;
            const result = failed.find((f) => f.id === r.id);
            return { ...r, emailError: result?.error ?? t`Failed to send` };
          })
        );
        toast.error(t`No invitations sent`);
      } else {
        // Partial success — remove succeeded rows, mark failed rows
        const succeededIds = new Set(succeeded.map((s) => s.id));
        const failedIds = new Set(failed.map((f) => f.id));
        setRecipients((prev) =>
          prev
            .filter((r) => !succeededIds.has(r.id))
            .map((r) => {
              if (!failedIds.has(r.id)) return r;
              const result = failed.find((f) => f.id === r.id);
              return { ...r, emailError: result?.error ?? t`Failed to send` };
            })
        );
        toast.warning(
          withNotInChat(t`Sent ${succeeded.length} of ${filledRows.length} invitations. Fix the rows marked in red and try again.`, notInChat)
        );
      }
      return;
    }

    // ── Compose mode (one-to-one, private or public doc) ─────────────────────
    analytics.track('letter_created', {
      doc_id: (props as ComposeModalProps).docId,
      mode: 'one-to-one',
      story_count: (props as ComposeModalProps).storyCount,
      recipient_count: builtRecipients.length,
    });
    (props as ComposeModalProps).onSubmit({
      mode: 'one-to-one',
      emails: builtRecipients.map((r) => r.email),
      recipients: builtRecipients,
    });
  };

  // ── Submit label ─────────────────────────────────────────────────────────────

  const filledEmailCount = recipients.filter((r) => r.selected !== null || r.email.trim()).length;
  const submitLabel = !isAddRecipientMode
    ? t`Continue`
    : submitting
      ? t`Sending…`
      : filledEmailCount >= 2
        ? t`Send ${filledEmailCount} Invitations`
        : t`Send Invitation`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-md max-h-[85vh] overflow-y-auto"
        overlayClassName="bg-black/50"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{isAddRecipientMode ? 'Add recipient(s)' : t`Who is your letter for?`}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* Mode selector — only in compose mode for PUBLIC docs */}
          {!isAddRecipientMode && !isPrivateDoc && (
            <LetterModeSelector selectedMode={selectedMode} onSelect={setSelectedMode} />
          )}

          {/* ── RecipientRow form (add-recipient, private doc compose, public one-to-one) ── */}
          {showRecipientForm && (
            <>
              {recipients.map((recipient, i) => (
                <RecipientRow
                  key={recipient.id}
                  recipient={recipient}
                  index={i}
                  isOnly={recipients.length === 1}
                  currentUserEmail={user?.email ?? ''}
                  allEmails={allEmails}
                  onUpdate={handleRecipientUpdate}
                  onRemove={handleRecipientRemove}
                  showValidationErrors={showValidationErrors}
                  autoFocus={recipient.id === lastAddedId}
                />
              ))}

              {/* + Add another person — hidden at 20 */}
              {recipients.length < 20 && (
                <Button
                  variant="link"
                  className="text-sm p-0 h-auto"
                  onClick={handleAddRecipient}
                  type="button"
                >
                  <Trans>+ Add another person</Trans>
                </Button>
              )}
            </>
          )}

          {/* Info for 1-to-many — compose mode only */}
          {!isAddRecipientMode && !isPrivateDoc && selectedMode === 'one-to-many' && (
            <div className="p-4 bg-blue-50 rounded-lg border border-blue-100">
              <p className="text-sm text-blue-800">
                <Trans>You&apos;ll get a shareable link after sealing.</Trans>
              </p>
            </div>
          )}

          {/* Submit button */}
          <Button
            onClick={handleSubmit}
            disabled={
              isAddRecipientMode
                ? (!canProceed || submitting)  // add-recipient: need valid rows before send
                : isPrivateDoc
                  ? submitting  // private doc compose: always clickable; validation shows on submit (P682 behaviour)
                  : (!canProceed || submitting)  // public doc compose: need mode+valid row
            }
            className="w-full"
          >
            {submitLabel}
          </Button>

          {/* Footer hint — add-recipient mode and private doc compose */}
          {(isAddRecipientMode || isPrivateDoc) && (
            <p className="text-xs text-muted-foreground text-center">
              <Trans>Each person receives their own personal invitation.</Trans>
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
