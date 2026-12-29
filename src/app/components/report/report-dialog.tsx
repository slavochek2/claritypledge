/**
 * @file report-dialog.tsx
 * @description P1763: the Report form. A reason from a short list, an optional note, then a confirmation with the
 * reference number. A report about a person also offers the existing chat block (the caller passes the block
 * function it already has). All words live in content/report-copy.ts.
 *
 * Nothing is sent when it opens; one request goes out when Send is pressed. Send is always visible: until a reason
 * is chosen it is disabled and a hint says why (founder decision 2026-12-09 — a button that appears from nowhere
 * reads as a glitch; a disabled one with its reason is clearer, overriding P955's no-dead-disabled for this form).
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { submitReport, type ReportKind } from '@/app/data/reports';
import {
  REPORT_BLOCKED, REPORT_BLOCK_BUTTON, REPORT_BLOCK_ERROR, REPORT_BLOCK_OFFER, REPORT_CANCEL, REPORT_CLOSE,
  REPORT_ERROR_DAILY_LIMIT, REPORT_ERROR_GENERIC, REPORT_ERROR_NOT_AVAILABLE, REPORT_INTRO, REPORT_NOTE_LABEL,
  REPORT_NOTE_MAX, REPORT_REASONS, REPORT_REASON_HINT, REPORT_REASON_LEGEND, REPORT_REFERENCE_LABEL, REPORT_SEND, REPORT_SENDING,
  REPORT_SENT_BODY, REPORT_SENT_TITLE, REPORT_TITLE,
} from '@/app/content/report-copy';

interface ReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the keyboard goes when the form closes. */
  onCloseAutoFocus?: (e: Event) => void;
  kind: ReportKind;
  itemId: string;
  /** For `profile`: the chat's existing block function. Omitted: no block offer. */
  onBlock?: () => Promise<void>;
}

const PRIMARY = 'min-h-10 bg-blue-600 text-white hover:bg-blue-700';
const SECONDARY = 'min-h-10 border-blue-600 text-blue-700 hover:bg-blue-50';

export function ReportDialog({ open, onOpenChange, onCloseAutoFocus, kind, itemId, onBlock }: ReportDialogProps) {
  useLanguage();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [blockState, setBlockState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');

  // A reopened dialog starts clean.
  useEffect(() => {
    if (!open) return;
    setReason(null); setNote(''); setSending(false); setError(null); setReference(null); setSent(false); setBlockState('idle');
  }, [open, itemId, kind]);

  const send = async () => {
    if (!reason || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await submitReport({ kind, itemId, reason, note });
      if (r.ok && r.code === 'sent') {
        setReference(r.reference);
        setSent(true);
      } else {
        setError(r.code === 'daily_limit' ? REPORT_ERROR_DAILY_LIMIT : r.code === 'not_available' ? REPORT_ERROR_NOT_AVAILABLE : REPORT_ERROR_GENERIC);
      }
    } catch {
      setError(REPORT_ERROR_GENERIC);
    } finally {
      setSending(false);
    }
  };

  const block = async () => {
    if (!onBlock || blockState === 'working') return;
    setBlockState('working');
    try {
      await onBlock();
      setBlockState('done');
    } catch {
      setBlockState('error');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" data-testid="report-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        {sent ? (
          <>
            <DialogHeader>
              <DialogTitle>{REPORT_SENT_TITLE}</DialogTitle>
              <DialogDescription>{REPORT_SENT_BODY}</DialogDescription>
            </DialogHeader>
            {reference && (
              <p className="text-sm">
                {REPORT_REFERENCE_LABEL}: <strong data-testid="report-reference">{reference}</strong>
              </p>
            )}
            {kind === 'profile' && onBlock && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">{REPORT_BLOCK_OFFER}</p>
                {blockState === 'done' ? (
                  <p className="text-sm" role="status">{REPORT_BLOCKED}</p>
                ) : (
                  <Button type="button" variant="outline" className={SECONDARY} onClick={() => void block()} disabled={blockState === 'working'}>
                    {REPORT_BLOCK_BUTTON}
                  </Button>
                )}
                {blockState === 'error' && <p role="alert" className="text-sm text-red-700">{REPORT_BLOCK_ERROR}</p>}
              </div>
            )}
            <DialogFooter>
              <Button type="button" className={PRIMARY} onClick={() => onOpenChange(false)}>{REPORT_CLOSE}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{REPORT_TITLE[kind]}</DialogTitle>
              <DialogDescription>{REPORT_INTRO}</DialogDescription>
            </DialogHeader>
            <fieldset className="space-y-1">
              <legend className="mb-1 text-sm font-medium">{REPORT_REASON_LEGEND}</legend>
              {REPORT_REASONS.map((r) => (
                <label key={r.value} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-1 text-sm hover:bg-muted">
                  <input
                    type="radio"
                    name="report-reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                    className="h-4 w-4 accent-blue-600"
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <div className="space-y-1">
              <label htmlFor="report-note" className="text-sm font-medium">{REPORT_NOTE_LABEL}</label>
              <Textarea
                id="report-note"
                value={note}
                maxLength={REPORT_NOTE_MAX}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
              />
              <p className="text-xs text-muted-foreground">{note.length}/{REPORT_NOTE_MAX}</p>
            </div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {!reason && <p id="report-reason-hint" className="text-sm text-muted-foreground">{REPORT_REASON_HINT}</p>}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button type="button" variant="outline" className={SECONDARY} onClick={() => onOpenChange(false)}>{REPORT_CANCEL}</Button>
              <Button
                type="button"
                className={PRIMARY}
                onClick={() => void send()}
                disabled={!reason || sending}
                aria-describedby={reason ? undefined : 'report-reason-hint'}
              >
                {sending ? REPORT_SENDING : REPORT_SEND}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
