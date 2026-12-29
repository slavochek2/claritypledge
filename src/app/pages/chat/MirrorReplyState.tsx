/**
 * @file MirrorReplyState.tsx
 * @description P1520 / P1576: the line under an owner's message in the mirror that says what the mirror is doing
 * about it (thinking, could not answer, capped, terms, or a voice note it cannot transcribe).
 */
import { Trans } from '@lingui/react/macro';
import { Button } from '@/components/ui/button';
import { PlanLimitPrompt } from '@/app/components/plans/PlanLimitPrompt';
import { MirrorMark } from './chat-kit';
import { useMirror } from './mirror-state';

/** The mirror's thinking line, shared by a reply in progress and a Clarify draft being made. */
export function MirrorThinking({ name, testId, className = 'mt-1' }: { name: string; testId: string; className?: string }) {
  return (
    <p role="status" data-testid={testId} className={`${className} flex items-center gap-1.5 text-sm text-muted-foreground`}>
      <MirrorMark size="xs" />
      <span className="animate-pulse"><Trans>{name} is thinking…</Trans></span>
    </p>
  );
}

/**
 * P1520: what the mirror is doing about this message of its owner: thinking, could not answer (Try again), or out of
 * today's allowance. Nothing once it has answered. A voice note still being transcribed shows nothing here:
 * its own bubble says "Transcribing…".
 */
export function MirrorReplyState({ messageId, name }: { messageId: string; name: string }) {
  const mirror = useMirror();
  const status = mirror?.statusFor(messageId);
  if (!mirror || !status) return null;
  if (status === 'thinking') return <MirrorThinking name={name} testId="mirror-thinking" />;
  if (status === 'transcribing') return null;
  if (status === 'transcript_failed') {
    return (
      <p role="alert" data-testid="mirror-transcript-failed" className="mt-1 text-sm text-muted-foreground">
        {/* [FOUNDER COPY: pending approval] */}
        <Trans>Couldn't transcribe this voice message, so I can't answer it. Type it or record again.</Trans>
      </p>
    );
  }
  if (status === 'plan_limit') {
    return <PlanLimitPrompt align="start" className="mt-1" />;
  }
  if (status === 'capped') {
    return (
      <p role="status" data-testid="mirror-capped" className="mt-1 text-sm text-muted-foreground">
        <Trans>{name} has answered as much as it can today. Try again tomorrow.</Trans>
      </p>
    );
  }
  if (status === 'terms') {
    return (
      <div role="alert" data-testid="mirror-terms" className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span><Trans>Accept the updated terms to use your mirror agent.</Trans></span>
        <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={() => window.location.reload()}>
          <Trans>Reload</Trans>
        </Button>
      </div>
    );
  }
  return (
    <div role="alert" data-testid="mirror-failed" className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <span><Trans>{name} could not answer.</Trans></span>
      <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={() => mirror.requestReply(messageId)}>
        <Trans>Try again</Trans>
      </Button>
    </div>
  );
}

