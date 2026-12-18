/**
 * @file support-page.tsx
 * @description P1555: ClarityPledge Support at /support, a focus page. Signed-in members who can see Support only; the
 * database decides who that is, and everyone else gets the ordinary not-found page.
 */
import { useEffect, useRef, useState } from 'react';
import { SendHorizontal } from 'lucide-react';
import { useAuth } from '@/auth';
import { Button } from '@/components/ui/button';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { AskTeamDialog } from '@/app/components/support/ask-team-dialog';
import { SupportMessageRow, SupportSays } from '@/app/components/support/support-messages';
import { useSupportChat } from '@/app/components/support/use-support-chat';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { useSupportAccess } from '@/app/hooks/use-support-access';
import { MAX_QUESTION_CHARS, teamPrefill } from '@/app/data/support';
import { NotFoundPage } from '@/app/pages/not-found-page';
import { analytics } from '@/lib/mixpanel';

/** Founder-approved, word for word (P1555, founder decisions). */
const OPENING_LINE =
  "I'm ClarityPledge's AI support. Ask me anything about how to use ClarityPledge or where to start. The ClarityPledge team can read this chat, so we can help and improve.";

/** Nothing of the chat is drawn before the session recording is off, as on the chat pages. */
function useRecordingStopped(): boolean {
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    analytics.stopSessionRecording();
    setStopped(true);
  }, []);
  return stopped;
}

function SupportComposer({ draft, onDraft, waiting, onSend }: { draft: string; onDraft: (v: string) => void; waiting: boolean; onSend: () => void }) {
  return (
    <form
      className="flex items-end gap-2 rounded-2xl border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring"
      onSubmit={(e) => { e.preventDefault(); onSend(); }}
    >
      <textarea
        aria-label="Ask ClarityPledge Support"
        placeholder="Ask a question"
        rows={draft.length > 60 || draft.includes('\n') ? 3 : 1}
        value={draft}
        maxLength={MAX_QUESTION_CHARS}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
            e.preventDefault();
            onSend();
          }
        }}
        className="min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base leading-6 outline-none"
      />
      {draft.trim() && !waiting && (
        <Button type="submit" size="icon" aria-label="Send" className="h-10 w-10 shrink-0 rounded-full"><SendHorizontal aria-hidden="true" /></Button>
      )}
    </form>
  );
}

function SupportChat({ email, name, aiEnabled }: { email: string | null; name: string; aiEnabled: boolean }) {
  const { messages, loadFailed, notice, waiting, ask, reload } = useSupportChat(true);
  const [draft, setDraft] = useState('');
  const [teamOpen, setTeamOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const count = messages?.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [count, waiting]);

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
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">Help</h1>
        <Button type="button" variant="outline" className="min-h-10 shrink-0" onClick={askTeam}>Ask the team</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <ol role="log" aria-label="Support chat" className="mx-auto flex max-w-2xl flex-col gap-5">
          <li data-testid="support-opening"><SupportSays body={OPENING_LINE} /></li>
          {messages?.map((m) => (
            <SupportMessageRow key={m.clientId ? `${m.role}-${m.clientId}` : m.id} message={m} author={name} answerTo={email} onAskTeam={askTeam} onRetry={(q) => { if (q.clientId) void ask(q.body, q.clientId); }} />
          ))}
        </ol>
        {loadFailed && (
          <div role="alert" className="mx-auto mt-4 max-w-2xl text-sm">
            <p>Your earlier messages could not be loaded.</p>
            <Button type="button" variant="outline" className="mt-2 min-h-10" onClick={() => void reload()}>Try again</Button>
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="shrink-0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        <div className="mx-auto max-w-2xl">
          {notice === 'terms' && <p role="status" className="mb-2 text-sm text-muted-foreground">The AI can answer once you have accepted the current terms. The team can help you either way.</p>}
          {aiOff
            ? <SupportSays body="The AI can't answer right now. You can write to the ClarityPledge team instead." onAskTeam={askTeam} />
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
      <SupportChat key={user.id} email={session?.user.email ?? null} name={user.name} aiEnabled={aiEnabled} />
    </div>
  );
}
