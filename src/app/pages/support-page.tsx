/**
 * @file support-page.tsx
 * @description P1555: ClarityPledge Support at /support, a focus page. Signed-in members who can see Support only; the
 * database decides who that is, and everyone else gets the ordinary not-found page.
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { AskTeamDialog } from '@/app/components/support/ask-team-dialog';
import { SupportMessageRow, SupportSays } from '@/app/components/support/support-messages';
import { useSupportChat } from '@/app/components/support/use-support-chat';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { useSupportAccess } from '@/app/hooks/use-support-access';
import { MAX_QUESTION_CHARS, teamPrefill } from '@/app/data/support';
import { hasFinePointer } from '@/app/pages/chat/chat-hooks';
import { FOCUS_RING, ROUND, type PersonLike } from '@/app/pages/chat/chat-kit';
import { COMPOSER_BORDER, COMPOSER_FIELD, COMPOSER_FOOTER, COMPOSER_FRAME, COMPOSER_HINT, SEND_LOOK } from '@/app/pages/chat/chat-look';
import { useFieldFit } from '@/app/pages/chat/use-field-fit';
import { NotFoundPage } from '@/app/pages/not-found-page';
import { analytics } from '@/lib/mixpanel';
import { cn } from '@/lib/utils';

/** Founder-approved, word for word (P1555, founder decisions). */
let OPENING_LINE =
  follow(() => t`I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve.`, (words) => { OPENING_LINE = words; });

/** Nothing of the chat is drawn before the session recording is off, as on the chat pages. */
function useRecordingStopped(): boolean {
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    analytics.stopSessionRecording();
    setStopped(true);
  }, []);
  return stopped;
}

/** The chat's message box with the field and Send only: nothing from another chat, and no voice, can enter this one (P1555, P1888). */
function SupportComposer({ draft, onDraft, waiting, onSend }: { draft: string; onDraft: (v: string) => void; waiting: boolean; onSend: () => void }) {
  useLanguage();
  const field = useRef<HTMLTextAreaElement>(null);
  useFieldFit(field, draft);
  return (
    <form className={cn(COMPOSER_FRAME, COMPOSER_BORDER)} onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      <div className="flex items-end gap-0.5">
        <div className="relative min-w-0 flex-1">
          {draft === '' && <span aria-hidden="true" className={COMPOSER_HINT}><Trans>Ask a question</Trans></span>}
          <textarea
            ref={field}
            aria-label={t`Ask ClarityPledge Support`}
            rows={1}
            value={draft}
            maxLength={MAX_QUESTION_CHARS}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && hasFinePointer()) {
                e.preventDefault();
                onSend();
              }
            }}
            className={COMPOSER_FIELD}
          />
        </div>
        {draft.trim() && !waiting && (
          <button type="submit" aria-label={t`Send`} title={t`Send`} className={cn(ROUND, SEND_LOOK, FOCUS_RING)}><ArrowUp className="h-[18px] w-[18px]" aria-hidden="true" /></button>
        )}
      </div>
    </form>
  );
}

function SupportChat({ email, memberId, member, aiEnabled }: { email: string | null; memberId: string; member: PersonLike; aiEnabled: boolean }) {
  useLanguage();
  const { messages, loadFailed, notice, waiting, ask, reload } = useSupportChat(true);
  const [draft, setDraft] = useState('');
  const [teamOpen, setTeamOpen] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  const count = messages?.length ?? 0;
  // An answer shows from its first line, the member's own question to its end (where a failure and "Try again" are). It
  // stays there while cards around it load, until the person touches the chat.
  const edge = messages?.at(-1)?.role === 'member' ? 'end' : 'start';
  const ready = !!messages || loadFailed;
  useEffect(() => {
    const list = log.current;
    if (!list) return;
    const show = () => list.lastElementChild?.scrollIntoView?.({ block: edge });
    show();
    const pane = list.parentElement;
    if (!pane || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(show);
    sizes.observe(list);
    const stop = () => sizes.disconnect();
    const own = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    own.forEach((e) => pane.addEventListener(e, stop, { passive: true }));
    return () => { stop(); own.forEach((e) => pane.removeEventListener(e, stop)); };
  }, [count, waiting, ready, edge]);

  const askTeam = () => setTeamOpen(true);
  const send = () => {
    const text = draft.trim();
    if (!text || waiting) return;
    setDraft('');
    void ask(text);
  };
  const aiOff = !aiEnabled || notice === 'disabled';

  if (!messages && !loadFailed) return <ClarityPageLoader />;
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-1 [&_button]:mb-0"><FocusHeader fallback="/chats" /></div>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold"><Trans>Help</Trans></h1>
        <Button type="button" variant="outline" className="min-h-10 shrink-0" onClick={askTeam}><Trans>Ask the team</Trans></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        <ol ref={log} role="log" aria-label={t`Support chat`} className="mx-auto w-full max-w-3xl">
          <li data-testid="support-opening"><SupportSays body={OPENING_LINE} /></li>
          {messages?.map((m) => (
            <SupportMessageRow key={m.clientId ? `${m.role}-${m.clientId}` : m.id} message={m} author={member} viewerId={memberId} answerTo={email} onAskTeam={askTeam} onRetry={(q) => { if (q.clientId) void ask(q.body, q.clientId); }} />
          ))}
        </ol>
        {loadFailed && (
          <div role="alert" className="mx-auto mt-4 max-w-3xl px-4 text-sm">
            <p><Trans>Your earlier messages could not be loaded.</Trans></p>
            <Button type="button" variant="outline" className="mt-2 min-h-10" onClick={() => void reload()}><Trans>Try again</Trans></Button>
          </div>
        )}
      </div>
      <div className={COMPOSER_FOOTER}>
        <div className="mx-auto max-w-3xl">
          {notice === 'terms' && <p role="status" className="mb-2 px-2 text-sm text-muted-foreground"><Trans>The AI can answer once you have accepted the current terms. The team can help you either way.</Trans></p>}
          {aiOff
            ? <SupportSays body={t`The AI can't answer right now. You can write to the ClarityPledge team instead.`} onAskTeam={askTeam} />
            : <SupportComposer draft={draft} onDraft={setDraft} waiting={waiting} onSend={send} />}
        </div>
      </div>
      {teamOpen && (
        <AskTeamDialog
          prefill={teamPrefill(draft, messages ?? [])}
          answerTo={email}
          onClose={() => setTeamOpen(false)}
          onSent={() => { setTeamOpen(false); setDraft(''); void reload(); }}
        />
      )}
    </>
  );
}

export function SupportPage() {
  const { user, session, isLoading } = useAuth();
  const { visible, aiEnabled, loaded } = useSupportAccess();
  const recordingStopped = useRecordingStopped();
  if (isLoading || (user && !loaded) || !recordingStopped) return <ClarityPageLoader />;
  if (!user || !visible) return <NotFoundPage />;
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col" data-testid="support-page">
      <SupportChat key={user.id} email={session?.user.email ?? null} memberId={user.id} member={user} aiEnabled={aiEnabled} />
    </div>
  );
}
