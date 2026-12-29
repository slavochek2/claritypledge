/**
 * @file card-text.tsx
 * @description The paragraph of a story card and of a point card (`story-card-with-links.tsx`, `point-card-with-links.tsx`), drawn from the
 * original words or their translation (P1945). In an embed a long text is cut, to keep the frame compact, and opens on its own page.
 */
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { useLanguage } from '@/i18n/use-language';
import { linkifyText } from '@/app/utils/linkify';

const EMBED_TRUNCATE = 750;
/** P1259 change 5 — 3x the old 280. Founder: "i think we can allow in all app more chars before we cut of maybe 3x more?" */
const COMPACT_TRUNCATE = 840;

const embedCut = (text: string) => text.slice(0, EMBED_TRUNCATE).trimEnd() + '...';

interface CardTextProps {
  /** As shown: hashtags and the quote label already stripped. */
  text: string;
  /** Set when `text` is a translation. */
  lang?: string;
  compact?: boolean;
  isEmbed: boolean;
  /** Opens the item's own page from an embed. */
  onShowMore: () => void;
  /** Drawn before the words. */
  icon?: ReactNode;
}

export function CardText({ text, lang, compact, isEmbed, onShowMore, icon }: CardTextProps) {
  useLanguage();
  const cut = isEmbed && text.length > EMBED_TRUNCATE;
  return (
    <p lang={lang} className={`text-gray-900 break-words ${compact ? 'text-sm' : 'text-base'}`}>
      {icon && <>{icon}{' '}</>}
      {linkifyText(cut ? embedCut(text) : text)}
      {cut && (
        <button
          onClick={(e) => { e.stopPropagation(); onShowMore(); }}
          className="ml-1 text-blue-600 hover:text-blue-700 text-sm"
        >
          <Trans>show more</Trans>
        </button>
      )}
    </p>
  );
}

/** A story's text, which a compact card also cuts until the reader opens it in place. */
export function StoryCardText({ expanded, onExpand, ...rest }: CardTextProps & { expanded: boolean; onExpand: () => void }) {
  useLanguage();
  const shown = rest.isEmbed && rest.text.length > EMBED_TRUNCATE ? embedCut(rest.text) : rest.text;
  if (!rest.compact || expanded || shown.length <= COMPACT_TRUNCATE) return <CardText {...rest} />;
  return (
    <p lang={rest.lang} className="text-sm text-gray-900 break-words">
      {linkifyText(shown.slice(0, COMPACT_TRUNCATE))}
      <span
        data-testid="more-link"
        role="button"
        tabIndex={0}
        className="text-blue-600 font-medium cursor-pointer"
        onClick={(e) => { e.stopPropagation(); onExpand(); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onExpand(); } }}
      > <Trans>...more</Trans></span>
    </p>
  );
}
