/** P1555: the rows of the support chat, the same for the member and for the team's view. */
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { MachineChip } from '@/app/components/shared/machine-chip';
import { answerLinks, answerWords, type SupportMessage } from '@/app/data/support';
import { PersonMark, type PersonLike } from '@/app/pages/chat/chat-kit';
import { HEADER_LINE, HEADER_NAME, HEADER_TIME, MARK_COLUMN, MESSAGE_WORDS, ROW_FRAME, ROW_SPACE } from '@/app/pages/chat/chat-look';
import { messageTime } from '@/app/pages/chat/chat-view-model';
import { cn } from '@/lib/utils';
import { SupportCard } from './support-cards';
import { LinkButton } from './support-link-button';
import { splitLinks } from './support-link-kind';
import { SupportMark } from './support-mark';
import { shownState } from './use-support-chat';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

function Row({ mark, name, chip, at, children }: { mark: ReactNode; name: string; chip?: ReactNode; at?: string; children: ReactNode }) {
  return (
    <div className={cn(ROW_FRAME, ROW_SPACE)} data-testid="support-row">
      <div className={MARK_COLUMN}>{mark}</div>
      <div className="min-w-0 flex-1">
        <div className={HEADER_LINE}>
          <span className={cn('font-semibold', HEADER_NAME)}>{name}</span>
          {chip}
          {at && <span className={HEADER_TIME}>{messageTime(at)}</span>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** One thing Support says. `viewerId` draws what it recommends as cards (the member's own page only); `onAskTeam` the offer to write to the team. */
export function SupportSays({ body, at, links = [], viewerId, onAskTeam }: { body: string; at?: string; links?: readonly string[]; viewerId?: string; onAskTeam?: () => void }) {
  const shown = answerLinks(links);
  const [failed, setFailed] = useState<string[]>([]);
  const { cards, buttons } = viewerId ? splitLinks(shown, failed) : { cards: [], buttons: shown };
  return (
    <Row mark={<SupportMark />} name="ClarityPledge Support" chip={<MachineChip />} at={at}>
      <p className={MESSAGE_WORDS}>{answerWords(body, links)}</p>
      {viewerId && cards.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">{cards.map((c) => <SupportCard key={c.link.to} card={c} viewerId={viewerId} onFail={() => setFailed((f) => [...f, c.link.to])} />)}</div>
      )}
      {(buttons.length > 0 || onAskTeam) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {buttons.map((l) => <LinkButton key={l.to} link={l} />)}
          {onAskTeam && <Button type="button" variant="outline" className="min-h-10" onClick={onAskTeam}>Ask the team</Button>}
        </div>
      )}
    </Row>
  );
}

interface RowActions {
  /** Absent in the team's view, which only reads. */
  onRetry?: (m: SupportMessage) => void;
  onAskTeam?: () => void;
  answerTo?: string | null;
}

function QuestionState({ message, onRetry, onAskTeam }: { message: SupportMessage } & RowActions) {
  const state = shownState(message);
  if (state === 'running') return <p role="status" className="mt-1 text-sm text-muted-foreground">Support is answering…</p>;
  if (state !== 'failed' && state !== 'capped') return null;
  return (
    <div className="mt-1 text-sm text-muted-foreground">
      <p>{state === 'capped' ? 'The AI has reached its limit for today. You can ask the team, or try again tomorrow.' : 'The AI could not answer this.'}</p>
      {onAskTeam && (
        <div className="mt-2 flex flex-wrap gap-2">
          {state === 'failed' && onRetry && <Button type="button" variant="outline" className="min-h-10" onClick={() => onRetry(message)}>Try again</Button>}
          <Button type="button" variant="outline" className="min-h-10" onClick={onAskTeam}>Ask the team</Button>
        </div>
      )}
    </div>
  );
}

/** `viewerId`: the member reading their own chat. Without it (the team's view) there are no cards: a card acts for whoever is signed in. */
export function SupportMessageRow({ message, author, viewerId, ...actions }: { message: SupportMessage; author: PersonLike; viewerId?: string } & RowActions) {
  if (message.role === 'agent') {
    return <li><SupportSays body={message.body} at={message.createdAt} links={message.links} viewerId={viewerId} onAskTeam={message.offerTeam ? actions.onAskTeam : undefined} /></li>;
  }
  if (message.role === 'sent') {
    return (
      <li className="mx-4 my-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="support-sent">
        Sent to the team on {day(message.createdAt)}.{actions.answerTo ? ` The answer will come to ${actions.answerTo}.` : ''}
      </li>
    );
  }
  return (
    <li>
      <Row mark={<PersonMark person={author} />} name={author.name} at={message.createdAt}>
        <p className={MESSAGE_WORDS}>{message.body}</p>
        <QuestionState message={message} {...actions} />
      </Row>
    </li>
  );
}
