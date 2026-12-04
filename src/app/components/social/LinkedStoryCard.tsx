/**
 * @file LinkedStoryCard.tsx
 * @description The compact story card shown inside a quoted point's linked-stories section (moved out of
 * StoryCardDetail.tsx unchanged, to keep that file under its size limit).
 */
import { linkifyText } from '@/app/utils/linkify';
import { EarBadge } from '@/components/ui/ear-badge';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { useAgentAccountIds } from '@/app/contexts/agent-accounts-context';
import { AgentByline } from '@/app/components/shared/agent-byline';
import type { StoryWithAuthor } from '@/app/types';

/** Minimal story shape needed to display a linked story card inside QuotedPoint */
export type LinkedStory = Pick<
  StoryWithAuthor,
  'id' | 'content' | 'authorId' | 'authorName' | 'authorSlug' | 'authorAvatarUrl' | 'authorEarsCount' | 'authorHasPledged' | 'authorAvatarColor'
>;

/**
 * Compact story card shown inside a QuotedPoint's linked-stories section.
 */
export function LinkedStoryCard({
  story,
  onClick,
  onAuthorClick,
}: {
  story: LinkedStory;
  onClick: () => void;
  /**
   * P1259 change 2 — navigate to the AUTHOR's profile, where the agent disclosure now
   * lives. Supplied by the caller because `profileRoute` (which a `routes` prop can
   * override for the embed context) is scoped to the outer component.
   */
  onAuthorClick?: (e: React.MouseEvent) => void;
}) {
  const { isAgentAccountId, isLoading: identityPending } = useAgentAccountIds();
  const isAgent = isAgentAccountId(story.authorId);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className={`w-full text-left p-3 rounded-lg border border-border bg-card hover:bg-accent hover:border-border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2${isAgent ? ' agent-card-drained' : ''}`}
      {...(isAgent ? { 'data-agent-row': 'true' } : {})}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <GravatarAvatar
          name={story.authorName}
          photoUrl={story.authorAvatarUrl}
          avatarColor={story.authorAvatarColor}
          size="sm"
          isPledger={story.authorHasPledged ?? false}
          isAgent={isAgent}
          identityPending={identityPending}
          className="!w-5 !h-5 !text-[10px]"
        />
        {/* P1212 §4d — THIS CARD WAS THE ONE FILE THE BYLINE CONTRACT MISSED.
            It rendered `{story.authorName}` raw, which on an agent account is the STORED
            name and therefore leaks the reserved `Agent · ` prefix that `stripAgentPrefix`
            exists to keep off screen. That is the exact defect agent-byline.tsx:39-41
            records as fixed on every other surface — "the feed said `Machine reading of X`
            while the profile header and every stance row said `Agent · X` … Same account,
            two identities, decided by which file a reader happened to be looking at."

            AgentByline is deliberately the whole fix rather than a `stripAgentPrefix` call:
            it is "the one place an agent account is named", and it carries the MachineChip
            with it, so this card gains the disclosure marker in the same change.

            P1259 REVERSED THE `onNameClick` DECISION RECORDED HERE. The old reasoning — the
            card root is itself the link, so a name-button inside it is redundant — held
            while a two-sentence footer under every agent story carried the disclosure. That
            footer is gone from every surface, and the byline NAME is now the only route to
            it, so a name that does not navigate leaves this surface with no route at all.
            Nested is fine: `AgentByline` puts the button around the NAME only and the
            handler stops propagation, so the card's own click still owns everywhere else.
            The prop is spread conditionally, so a caller that cannot navigate still gets a
            `<span>` rather than a dead `<button>` (that component's note 2). */}
        {isAgent ? (
          <AgentByline
            name={story.authorName}
            className="min-w-0 flex-1"
            {...(onAuthorClick ? { onNameClick: onAuthorClick } : {})}
          />
        ) : (
          <span className="text-xs font-medium text-muted-foreground">{story.authorName}</span>
        )}
        {!isAgent && !identityPending && <EarBadge count={story.authorEarsCount ?? 0} name={story.authorName} size={11} />}
      </div>
      {/* P1296 item 6 — 40 lines of `text-base`, the measure every story and point body uses
          (founder: *"lets do 40 lines everywhere on all surfaces for story and point text"*).
          Arbitrary value: Tailwind 3.4 generates line-clamp 1-6 only, so a bare class would
          compile to nothing and silently unclamp this preview. */}
      <p className="text-base text-foreground line-clamp-[40] break-words">{linkifyText(story.content)}</p>
    </div>
  );
}
