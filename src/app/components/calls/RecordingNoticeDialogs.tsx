/**
 * @file RecordingNoticeDialogs.tsx
 * @description P1799: the two recording questions the app itself asks, on any page: before joining a call that is being
 * recorded, and before signing out while a recording uploads. Loaded with every opening, so they never wait for a download;
 * the call screen's own dialogs are in RecordingDialogs.tsx and come with a call (P1587).
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { askBeforeSignOut } from '@/app/data/before-sign-out';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RECORDING_NOTICE_COPY } from './recording-notice-copy';

/** spec 2026-12-08 (b): joining a call that is already recording asks first, with Join / Leave. On a phone it adds that
 *  the phone itself is not recorded. Closing the dialog any other way counts as Leave. */
export function RecordingJoinNotice({ ask, onPhone, held = false, onAnswer }: {
  ask: { transcribed: boolean } | null;
  onPhone: boolean;
  held?: boolean;
  onAnswer: (join: boolean) => void;
}) {
  useLanguage();
  const note = onPhone ? RECORDING_NOTICE_COPY.phoneNotRecorded : held ? RECORDING_NOTICE_COPY.notRecordedHere : null;
  return (
    <Dialog open={ask !== null} onOpenChange={(next) => { if (!next) onAnswer(false); }}>
      <DialogContent className="sm:max-w-sm" data-testid="record-join-notice" {...(note ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{RECORDING_NOTICE_COPY.beingRecorded(ask?.transcribed ?? false)}</DialogTitle>
        </DialogHeader>
        {note && <DialogDescription>{note}</DialogDescription>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onAnswer(false)} data-testid="record-join-leave">{RECORDING_NOTICE_COPY.leave}</Button>
          <Button onClick={() => onAnswer(true)} data-testid="record-join-join">{RECORDING_NOTICE_COPY.join}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** spec §6: a sign-out from this tab while recorded video is still uploading asks first. Keep uploading is the default:
 *  closing the dialog any other way keeps the person signed in. */
export function RecordingSignOutQuestion({ pending, unsaved = false }: { pending: boolean; unsaved?: boolean }) {
  useLanguage();
  const [ask, setAsk] = useState<((yes: boolean) => void) | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => askBeforeSignOut(() => {
    if (!pendingRef.current) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => setAsk(() => resolve));
  }), []);
  const answer = (yes: boolean) => {
    ask?.(yes);
    setAsk(null);
  };
  useEffect(() => () => ask?.(false), [ask]);
  return (
    <Dialog open={ask !== null} onOpenChange={(next) => { if (!next) answer(false); }}>
      <DialogContent className="sm:max-w-sm" data-testid="record-sign-out-question">
        <DialogHeader>
          <DialogTitle>{RECORDING_NOTICE_COPY.signOutTitle}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{unsaved ? RECORDING_NOTICE_COPY.signOutBodyUnsaved : RECORDING_NOTICE_COPY.signOutBody}</DialogDescription>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => answer(true)} data-testid="record-sign-out-yes">{RECORDING_NOTICE_COPY.signOutAnyway}</Button>
          <Button onClick={() => answer(false)} data-testid="record-sign-out-keep">{RECORDING_NOTICE_COPY.keepSending}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
