/**
 * @file ClarifyThreadFooter.tsx
 * @description P1631/P1632: the bottom of a Clarify thread: the hint while there is no draft, the composer, and "Write it myself".
 */
import { useLanguage } from '@/i18n/use-language';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyStartKind } from '@/app/data/clarify-story-types';
import { ClarifyComposer } from './ClarifyComposer';
import { ClarifyGuesses } from './ClarifyGuesses';
import { WriteMyself } from './WriteMyself';
import type { ClarifyThreadState } from './use-clarify-thread';
import { CLARIFY_NO_DRAFT_HINT } from './clarify-copy';

export function ClarifyThreadFooter({ rootId, userId, thread, mentioned, onClearMention, autoFocus, startKind, quiet, self }: {
  rootId: string;
  userId: string;
  thread: ClarifyThreadState;
  /** The card a Mention in chat names, if any. */
  mentioned: ClarifyDraft | undefined;
  onClearMention: () => void;
  autoFocus: boolean;
  startKind: ClarifyStartKind | null | undefined;
  /** Something else already speaks in the empty thread (a question, or the owner's existing story): no hint. */
  quiet: boolean;
  self: string | null;
}) {
  useLanguage();
  const { drafts } = thread;
  // a guess run being made never holds the box: typing (or a pick, a tick, a press) cancels it on the server
  const working = drafts.some((d) => (d.state === 'queued' || d.state === 'running') && d.runKind !== 'guess');
  // decisions 26 and 29: guesses show while the latest card is the guesses row; a tap takes the guess (the box is never filled)
  const latest = drafts[drafts.length - 1];
  const guessing = latest?.state === 'guesses' && !mentioned ? latest : null;
  return (
    <>
      {/* New point opens a thread with no draft: until the first one exists the box says what to type */}
      {thread.loaded && !thread.failed && drafts.length === 0 && !quiet && (
        <p className="px-3 pt-2 text-sm text-muted-foreground" data-testid="clarify-no-draft-hint">{CLARIFY_NO_DRAFT_HINT}</p>
      )}
      {guessing && <ClarifyGuesses draft={guessing} rootId={rootId} mode={thread.mode} />}
      <ClarifyComposer
        rootId={rootId} userId={userId} working={working} onClearMention={onClearMention} autoFocus={autoFocus}
        limit={mentioned ? null : thread.messageLimit} mode={mentioned ? null : thread.mode} upload={startKind === 'story'}
        mention={mentioned?.point ? { id: mentioned.id, words: mentioned.point.statement } : null}
      />
      {self && <WriteMyself href={self} startKind={startKind ?? ''} />}
    </>
  );
}
