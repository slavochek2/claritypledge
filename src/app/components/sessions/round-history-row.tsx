/**
 * @file round-history-row.tsx
 * @description P1778: one listening round in Session History. A link to the round's thread (or its chat); the final
 * number on the right, or "no numbers" (de-emphasized, as an abandoned session is, P813) when it ended without any.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { roundHref, type RoundHistoryItem } from '@/app/data/round-history';
import { formatGroupDate, formatRowTime } from './session-dates';

export function RoundHistoryRow({ item }: { item: RoundHistoryItem }) {
  useLanguage();
  const hasNumbers = item.finalNumber !== null;
  const outcome = hasNumbers ? `${item.finalNumber}/10` : t`no numbers`;
  const detail = [formatRowTime(item.date), item.chatName, item.topicText].filter(Boolean).join(' · ');

  return (
    <li>
      <Link
        to={roundHref(item)}
        data-testid="round-history-row"
        aria-label={t`Listening round with ${item.otherName} on ${formatGroupDate(item.date)} — ${outcome}`}
        className={`w-full flex items-center gap-3 px-4 py-4 min-h-[64px] rounded-lg hover:bg-muted/50 active:bg-muted transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2${hasNumbers ? '' : ' opacity-60'}`}
      >
        <GravatarAvatar name={item.otherName} size="sm" isPledger={false} />
        <div className="flex-1 min-w-0">
          <p className="font-medium text-foreground text-sm truncate">{item.otherName}</p>
          <p className="text-xs text-muted-foreground truncate">{detail}</p>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {hasNumbers ? (
            <span className="text-sm font-medium text-foreground tabular-nums">{outcome}</span>
          ) : (
            <span className="text-xs text-muted-foreground">{outcome}</span>
          )}
          <ChevronRight className="w-4 h-4 text-muted-foreground ml-1" />
        </div>
      </Link>
    </li>
  );
}
