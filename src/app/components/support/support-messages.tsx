/** P1555: the rows of the support chat, the same for the member and for the team's view. */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { MachineChip } from '@/app/components/shared/machine-chip';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';
import { answerLinks, type SupportMessage } from '@/app/data/support';
import type { SupportLink } from '../../../../supabase/functions/_shared/support-links.generated.ts';
import { SupportMark } from './support-mark';
import { shownState } from './use-support-chat';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

function LinkButton({ link }: { link: SupportLink }) {
  const className = 'h-auto min-h-10 max-w-full whitespace-normal text-left';
  if (link.to.startsWith('/')) {
    return <Button asChild variant="outline" className={className}><Link to={link.to}>{link.label}</Link></Button>;
  }
  const href = link.to.startsWith('mailto:') ? link.to : safeLinkHref(link.to);
  return (
    <Button asChild variant="outline" className={className}>
      <a href={href} target={link.to.startsWith('mailto:') ? undefined : '_blank'} rel="noreferrer">{link.label}</a>
    </Button>
  );
}

/** One thing Support says. `onAskTeam` draws the offer to write to the team under it. */
export function SupportSays({ body, links = [], onAskTeam }: { body: string; links?: readonly string[]; onAskTeam?: () => void }) {
  const shown = answerLinks(links);
  return (
    <div className="flex items-start gap-3">
      <SupportMark />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">ClarityPledge Support <MachineChip /></p>
        <p className="whitespace-pre-wrap break-words text-[15px] leading-[22px]">{body}</p>
        {(shown.length > 0 || onAskTeam) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {shown.map((l) => <LinkButton key={l.to} link={l} />)}
            {onAskTeam && <Button type="button" variant="outline" className="min-h-10" onClick={onAskTeam}>Ask the team</Button>}
          </div>
        )}
      </div>
    </div>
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

export function SupportMessageRow({ message, author, ...actions }: { message: SupportMessage; author: string } & RowActions) {
  if (message.role === 'agent') {
    return <li><SupportSays body={message.body} links={message.links} onAskTeam={message.offerTeam ? actions.onAskTeam : undefined} /></li>;
  }
  if (message.role === 'sent') {
    return (
      <li className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="support-sent">
        Sent to the team on {day(message.createdAt)}.{actions.answerTo ? ` The answer will come to ${actions.answerTo}.` : ''}
      </li>
    );
  }
  return (
    <li>
      <p className="text-sm font-semibold">{author}</p>
      <p className="whitespace-pre-wrap break-words text-[15px] leading-[22px]">{message.body}</p>
      <QuestionState message={message} {...actions} />
    </li>
  );
}
