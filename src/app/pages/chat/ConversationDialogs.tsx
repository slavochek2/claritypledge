/**
 * @file ConversationDialogs.tsx
 * @description The dialogs one open conversation can raise: attach, mirror info, rename, block.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import type { ChatSummary } from '@/app/data/chat-service';
import type { Shareable } from '@/app/data/chat-ui-helpers';
import { ReportDialog } from '@/app/components/report/report-dialog';
import { AttachDialog, ConfirmDialog, RenameMirrorDialog } from './ChatDialogs';
import { attachConversationId } from './attach-canvases';
import { MirrorInfoDialog } from './MirrorInfoDialog';
import { RequestCallDialog } from './call/RequestCallDialog';
import { useChat } from './chat-state';
import { mirrorRole } from './chat-view-model';
import type { ConversationDialogFlags } from './use-conversation-dialogs';

export function ConversationDialogs({ summary, d, onPick }: { summary: ChatSummary; d: ConversationDialogFlags; onPick: (s: Shareable) => void }) {
  useLanguage();
  const chat = useChat();
  const other = summary.other;
  const blockId = other?.id ?? null;
  return (
    <>
      {d.attaching && (
        <AttachDialog
          viewerId={chat.userId}
          conversationId={attachConversationId(summary)}
          onClose={() => d.setAttaching(false)}
          onPick={(s) => {
            onPick(s);
            d.setAttaching(false);
          }}
        />
      )}
      {d.infoOpen && <MirrorInfoDialog chat={summary} onRename={() => d.setRenaming(true)} onClose={() => d.setInfoOpen(false)} />}
      {d.renaming && (
        <RenameMirrorDialog
          initial={summary.title ?? t`Mirror agent`}
          role={mirrorRole(summary)}
          onClose={() => d.setRenaming(false)}
          onSaved={() => void chat.refresh()}
        />
      )}
      {d.callRequest && other && (
        <RequestCallDialog conversationId={summary.conversationId} name={other.name} known={d.callRequest.state} onClose={() => d.setCallRequest(null)} onSent={() => chat.resync()} />
      )}
      {d.reporting && blockId && other && (
        <ReportDialog
          open
          onOpenChange={(o) => { if (!o) d.setReporting(false); }}
          kind="profile"
          itemId={blockId}
          onBlock={async () => { await chat.block(blockId); toast(t`Blocked ${other.name}`); }}
        />
      )}
      {d.blocking && blockId && other && (
        <ConfirmDialog
          title={t`Block ${other.name}?`}
          description={t`They will not be able to message you, start a new chat with you or find you in search. Your existing messages stay. You can unblock them any time.`}
          confirmLabel={t`Block`}
          onConfirm={async () => {
            await chat.block(blockId);
            toast(t`Blocked ${other.name}`);
          }}
          onClose={() => d.setBlocking(false)}
        />
      )}
    </>
  );
}
