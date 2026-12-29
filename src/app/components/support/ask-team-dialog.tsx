/** P1555: "Ask the team". Opens at once, makes no AI call, and never loses the text. */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { MAX_SEND_CHARS, sendToTeam, SUPPORT_EMAIL, type SendResult } from '@/app/data/support';

const RECHECK_MS = 2_500;
const RECHECKS = 4;

type Phase = 'editing' | 'sending' | 'empty' | 'capped' | 'failed';

/** Sends once; while another tap of the same message is still on its way, waits for how it ended. */
async function sendOnce(clientId: string, text: string): Promise<SendResult> {
  let result = await sendToTeam(clientId, text);
  for (let i = 0; result === 'sending' && i < RECHECKS; i++) {
    await new Promise((r) => setTimeout(r, RECHECK_MS));
    result = await sendToTeam(clientId, text);
  }
  return result;
}

const PROBLEM: Partial<Record<Phase, string>> = copyOf(() => ({
  empty: t`Write your message first.`,
  capped: t`Your message was not sent: today’s limit for messages to the team is reached. Your text is still here. Please copy it and send it by email to`,
  failed: t`Your message was not sent. Your text is still here. Try again, or copy it and send it by email to`,
}));

/** Mounted only while open, so each opening is a new message with its own id. */
export function AskTeamDialog({ prefill, answerTo, onClose, onSent }: { prefill: string; answerTo: string | null; onClose: () => void; onSent: () => void }) {
  useLanguage();
  const [text, setText] = useState(prefill);
  const [phase, setPhase] = useState<Phase>('editing');
  const clientId = useRef(crypto.randomUUID());
  const busy = useRef(false);

  const submit = async () => {
    if (busy.current) return;
    if (!text.trim()) { setPhase('empty'); return; }
    busy.current = true;
    setPhase('sending');
    const result = await sendOnce(clientId.current, text.trim());
    busy.current = false;
    if (result === 'sent') onSent();
    else setPhase(result === 'capped' ? 'capped' : 'failed');
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy.current) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto">
        <DialogTitle><Trans>Ask the team</Trans></DialogTitle>
        <DialogDescription>
          {answerTo
            ? t`This goes to the ClarityPledge team by email. Their answer will come to ${answerTo}.`
            : t`This goes to the ClarityPledge team by email. Their answer will come to your account’s email address.`}
        </DialogDescription>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Textarea
            aria-label={t`Your message to the team`}
            value={text}
            maxLength={MAX_SEND_CHARS}
            rows={7}
            readOnly={phase === 'sending'}
            onChange={(e) => { setText(e.target.value); if (phase !== 'sending') setPhase('editing'); }}
            className="text-base"
          />
          {PROBLEM[phase] && (
            <p role="alert" className="text-sm text-destructive">
              {PROBLEM[phase]}{phase !== 'empty' && <> <a className="whitespace-nowrap font-medium text-blue-700 underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</>}
            </p>
          )}
          <Button type="submit" size="lg" aria-disabled={phase === 'sending'}>{phase === 'sending' ? t`Sending…` : t`Send`}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
