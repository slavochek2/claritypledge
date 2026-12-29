/**
 * @file ClarifyCardActions.tsx
 * @description P1857 round 7, D97: the one quiet row of a Clarify draft card, shared by the point draft and the story draft so they carry the same buttons in the same place and
 * order: Edit, Delete, then Mention in chat, at the bottom on the right. A story draft passes no `onMention` (the server refuses a story as a mention target), so it has no Mention button.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Check, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MobileTooltip } from '@/app/components/shared/mobile-tooltip';
import { MENTIONED_LABEL, MENTION_IN_CHAT_LABEL } from '@/app/components/canvas/canvas-label-copy';
import { CANVAS_QUIET_ACTION } from '@/app/components/canvas/canvas-pill-styles';

/** "Mention in chat", as the canvas card wears it: quiet grey, "Mentioned" with a tick while its pill is in the typing box. */
function MentionButton({ mentioned, onClick, id }: { mentioned: boolean; onClick: () => void; id: string }) {
  useLanguage();
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      aria-pressed={mentioned}
      aria-label={mentioned ? MENTIONED_LABEL : MENTION_IN_CHAT_LABEL}
      data-testid={`clarify-mention-${id}`}
      data-mentioned={mentioned || undefined}
      className={`${CANVAS_QUIET_ACTION} h-auto shrink-0 whitespace-normal text-left`}
    >
      {mentioned ? <Check aria-hidden="true" /> : <MessageSquare aria-hidden="true" />}
      <span>{mentioned ? MENTIONED_LABEL : MENTION_IN_CHAT_LABEL}</span>
    </Button>
  );
}

export function CardActions({ id, onEdit, onDelete, mentioned = false, onMention, noun = '' }: {
  id: string;
  /** Absent where the card is no longer edited by hand (Delete and Mention in chat stay). */
  onEdit?: () => void;
  onDelete?: () => void;
  mentioned?: boolean;
  /** Absent: no Mention button (a story draft). */
  onMention?: () => void;
  /** Said after the verb in the buttons' names: "Edit story". The point card says nothing more than "Edit". */
  noun?: string;
}) {
  useLanguage();
  const icon = `${CANVAS_QUIET_ACTION} h-auto min-h-11 w-11 px-0`;
  const name = (verb: string) => (noun ? `${verb} ${noun}` : verb);
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-1" data-testid={`clarify-actions-${id}`}>
      {onEdit && (
        <MobileTooltip content={t`Edit`}>
          <Button type="button" variant="ghost" className={icon} aria-label={name(t`Edit`)} data-testid={`clarify-edit-${id}`} onClick={onEdit}>
            <Pencil className="h-4 w-4" aria-hidden />
          </Button>
        </MobileTooltip>
      )}
      {onDelete && <MobileTooltip content={t`Delete`}>
        <Button type="button" variant="ghost" className={icon} aria-label={name(t`Delete`)} data-testid={`clarify-delete-${id}`} onClick={onDelete}>
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </MobileTooltip>}
      {onMention && <MentionButton id={id} mentioned={mentioned} onClick={onMention} />}
    </div>
  );
}
