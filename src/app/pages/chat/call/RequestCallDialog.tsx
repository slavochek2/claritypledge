/**
 * @file RequestCallDialog.tsx
 * @description P1946: the box that asks someone to call: an optional topic and, when no device of mine would
 * get the call, what to do about it. It asks for no permission (P1816 owns that). A failed send keeps the box, the words and the key, so trying again cannot
 * make two requests. Other words get a new key: if the first request did arrive, the server says so instead of dropping them.
 */
import { Trans } from '@lingui/react/macro';
import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useLanguage } from '@/i18n/use-language';
import { getCallRequestState, requestChatCall, type CallRequestState } from '@/app/data/chat-call-requests';
import { isIOSDevice } from '@/lib/device/is-ios';
import { getStoreAppInfo } from '@/lib/store-app';
import { isAndroidAppPublic } from '@/lib/android-app';
import { chatErrorText } from '../chat-text';
import { CALL_REQUEST_COPY, CALL_REQUEST_LINE_MAX, firstNameOf, reachLine } from './call-request';

interface Props {
  conversationId: string;
  /** The other person. */
  name: string;
  /** What the menu already read; null: read here. */
  known: CallRequestState | null;
  onClose: () => void;
  onSent: () => void;
}

export function RequestCallDialog({ conversationId, name, known, onClose, onSent }: Props) {
  useLanguage();
  const [state, setState] = useState(known);
  const [line, setLine] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientId = useRef(crypto.randomUUID());
  /** The words that went out with that key; null before the first send. */
  const sentLine = useRef<string | null>(null);
  /** Synchronous guard: a second press before the re-render must not send again. */
  const sending = useRef(false);

  useEffect(() => {
    if (known) return;
    let shown = true;
    getCallRequestState(conversationId).then(
      (s) => { if (shown) setState(s); },
      () => { /* the line about devices is left out */ },
    );
    return () => { shown = false; };
  }, [known, conversationId]);

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    if (sentLine.current !== null && sentLine.current !== line) clientId.current = crypto.randomUUID();
    sentLine.current = line;
    setBusy(true);
    setError(null);
    try {
      await requestChatCall({ conversationId, line, clientId: clientId.current });
      onSent();
      onClose();
    } catch (e) {
      setError(chatErrorText(e, CALL_REQUEST_COPY.sendFailed));
      setBusy(false);
      sending.current = false;
    }
  };

  const reach = state?.offered ? reachLine(state, isIOSDevice(), getStoreAppInfo() !== null) : null;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-lg sm:max-w-sm" data-testid="request-call-dialog" {...(reach ? {} : { 'aria-describedby': undefined })}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <DialogHeader className="text-left">
            <DialogTitle className="pr-8 [overflow-wrap:anywhere]">{CALL_REQUEST_COPY.title(firstNameOf(name))}</DialogTitle>
            {reach && (
              <DialogDescription data-testid="request-call-devices">
                {reach.app && isAndroidAppPublic()
                  ? <Trans>To receive the callback, use <a href="/app" target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 underline">the Android app</a> or keep ClarityPledge open in your browser.</Trans>
                  : reach.text}
              </DialogDescription>
            )}
          </DialogHeader>
          <Input
            value={line}
            onChange={(e) => setLine(e.target.value)}
            maxLength={CALL_REQUEST_LINE_MAX}
            placeholder={CALL_REQUEST_COPY.placeholder}
            aria-label={CALL_REQUEST_COPY.placeholder}
            className="h-11 text-base"
          />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <DialogFooter>
            <Button type="submit" className="min-h-11 rounded-lg" aria-busy={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {error ? CALL_REQUEST_COPY.retry : CALL_REQUEST_COPY.send}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
