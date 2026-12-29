/**
 * @file RemovedRejoin.tsx
 * @description P1865 §3: the Rejoin button for a person the host removed. Its own file so the call bar, which every opening
 * of the app loads, does not pull in the after-leave screen and its sign-up and meeting code (P1587 opening budget).
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import type { CallContextValue } from '@/app/contexts/call-context';
import { AFTER_LEAVE_COPY } from './call-screen-model';

/**
 * P1865 §3: a member the host removed (the server confirmed it) gets Rejoin next to "Only the host can let you back in."
 * While they are still removed, the press answers with the same two sentences (the pass is refused as 'removed'); after
 * Let back in it gets them in. Only while the call is still running, so Rejoin never starts a new call.
 */
export function RemovedRejoin({ ctx, testId }: { ctx: CallContextValue; testId: string }) {
  useLanguage();
  const { status, failure } = ctx.call;
  const id = ctx.lastConversationId;
  if (ctx.held === true || status !== 'failed' || (failure !== 'removed' && failure !== 'own_time_over') || ctx.removedByHost !== true) return null;
  if (!id || !ctx.running.has(id)) return null;
  return (
    <Button
      className="min-h-10 shrink-0"
      data-testid={testId}
      onClick={() => {
        ctx.dismiss();
        ctx.setScreenOpen(true);
        void ctx.start(id);
      }}
    >
      {AFTER_LEAVE_COPY.rejoin}
    </Button>
  );
}

