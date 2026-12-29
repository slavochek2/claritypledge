import { useLanguage } from '@/i18n/use-language';
import { plural, t } from '@lingui/core/macro';
import { useId, type ReactNode } from 'react';
import { formatTimecode, getTimestampUrl, type VideoQuote } from '@/lib/video';

interface StoryVideoQuotesProps {
  videoUrl: string;
  quotes: VideoQuote[];
  /**
   * Seeks the live player in place. Absent (or blocked) means every timecode
   * becomes a new-tab link opening the source at the right second instead.
   */
  onSeek?: (seconds: number) => void;
  playerBlocked?: boolean;
}

/**
 * P1141 — the supporting quotes, sitting BELOW the argument rather than inside it.
 *
 * The separation is the honesty signal, and it does the job no disclaimer does:
 * unverified caption text sitting inside the argument hides the boundary between
 * what the machine wrote and what a transcript robot guessed. Two alternatives
 * (quotes inline in the prose; a hinge line before each quote) were built and
 * rejected for exactly that.
 *
 * P1348 — NEVER FOLDED, ON EVERY SURFACE (reverses P1296 item 8, founder 2026-09-22: "if we want
 * uncollapsed .. so be it everywhere"). The fold lived here, so removing it here covers all call
 * sites. The heading is a plain h3 stating the count; the byline above already names the person.
 * The count is whatever the caller passes — live sessions and letters pass only the quotes their
 * prose does not already print.
 *
 * Renders nothing when there are no quotes — the argument and player stand alone.
 */
export function StoryVideoQuotes({
  videoUrl,
  quotes,
  onSeek,
  playerBlocked = false,
}: StoryVideoQuotesProps) {
  useLanguage();
  if (!quotes || quotes.length === 0) return null;

  const canSeek = !!onSeek && !playerBlocked;

  // P1449: the list's markup is SupportingQuotes below (the Day board renders it with no timecode).
  return (
    <SupportingQuotes
      quotes={quotes.map((quote, index) => {
        const timecode = formatTimecode(quote.seconds);
        const timestampUrl = getTimestampUrl(videoUrl, quote.seconds);
        return {
          key: `${quote.seconds}-${index}`,
          text: quote.text,
          lead: canSeek ? (
                      <button
                        type="button"
                        onClick={() => onSeek?.(quote.seconds)}
                        data-testid="story-video-quote-timecode"
                        data-seconds={quote.seconds}
                        aria-label={t`Play from ${timecode}`}
                        className="-ml-2 flex h-10 w-fit shrink-0 items-center gap-1 rounded-full border border-blue-200 bg-blue-50/60 px-2.5 text-sm font-medium text-blue-600 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-400 dark:hover:bg-blue-900"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3 fill-current" aria-hidden="true">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                        {timecode}
                      </button>
                    ) : (
                      <a
                        href={timestampUrl ?? videoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="story-video-quote-timecode"
                        data-seconds={quote.seconds}
                        aria-label={t`Open the source at ${timecode} in a new tab`}
                        className="-ml-2 flex h-10 w-fit shrink-0 items-center gap-1 rounded-full border border-blue-200 bg-blue-50/60 px-2.5 text-sm font-medium text-blue-600 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-400 dark:hover:bg-blue-900"
                      >
                        <svg viewBox="0 0 24 24" className="h-3 w-3 fill-current" aria-hidden="true">
                          <path d="M8 5v14l11-7z" />
                        </svg>
                        {timecode}
                      </a>
                    ),
        };
      })}
    />
  );
}

/**
 * P1449 — the supporting-quotes list with no product dependencies: the heading, then one row per
 * quote — an optional lead (StoryVideoQuotes: the timecode control) and the quote in its blockquote.
 * StoryVideoQuotes renders it with timecodes; the Day board (tools/kanban) renders it with none.
 * This file imports only '@/lib/video', which is product-free; keep it that way — the kanban
 * boundary test follows imports transitively.
 */
export interface SupportingQuote {
  key: string;
  text: ReactNode;
  /** before the quote (CP: the timecode button / link) */
  lead?: ReactNode;
  /** extra attributes on the row (CP: none) */
  rowProps?: Record<string, string>;
}

export function SupportingQuotes({ quotes }: { quotes: SupportingQuote[] }) {
  useLanguage();
  const listId = useId();

  if (!quotes || quotes.length === 0) return null;

  const count = quotes.length;
  return (
    <section className="mt-4" data-testid="story-video-quotes">
      {/* P1141 amendment 2026-08-24: the `{n} marks · {duration}` meta line was removed.
          The count is visible by looking, and the video's total length answers a question
          nobody asked at this position. The blocked-player fallback gets its own duration
          from StoryMedia, not from here. */}
      {/* P1348 — never folded. The heading is a plain label stating the count. */}
      <h3 id={`${listId}-heading`} className="text-sm font-medium text-muted-foreground" data-testid="story-video-quotes-heading">
        {plural(count, { one: '# supporting quote', other: '# supporting quotes' })}
      </h3>

      {/*
        The timecode measures 40px tall — verified by boundingBox in
        e2e/p1141-story-video.spec.ts, at 320, 375 and desktop. But TWO
        independent blind reviewers, given the renders alone, both read it as a
        label rather than a control and both reported it as an undersized touch
        target. A hit area the eye cannot see is not a hit area a reader will
        use. The measurement was never the disagreement; the affordance was.
      */}
      <ul id={listId} aria-labelledby={`${listId}-heading`} className="mt-2 space-y-3" data-testid="story-video-quotes-list">
          {quotes.map((quote) => (
              <li
                key={quote.key}
                // Blind review, round 2, defect 5: at 320px a fixed timecode
                // column squeezed the quote to a ragged three-words-per-line
                // ribbon. The row stacks below `sm` and only becomes two columns
                // once there is width for both. Defect 8: `items-baseline` so the
                // timecode and the quote's first line read as one row.
                className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-3"
                data-testid="story-video-quote"
                {...quote.rowProps}
              >
                {quote.lead}
                <blockquote className="min-w-0 flex-1 border-l-4 border-border pl-3 text-sm italic text-gray-700 dark:border-gray-700 dark:text-gray-300">
                  {quote.text}
                </blockquote>
              </li>
          ))}
      </ul>
    </section>
  );
}


export default StoryVideoQuotes;
