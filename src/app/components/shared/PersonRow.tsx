/**
 * @file PersonRow.tsx
 * @description Shared component for displaying a person row with avatar, name, and optional action.
 * Used in Dashboard (people from events) and EventDetail (participants list).
 */
import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { GravatarAvatar } from "@/components/ui/gravatar-avatar";
import { EarBadge } from "@/components/ui/ear-badge";
import { profilePath } from "@/lib/profile-path";

export interface PersonRowProps {
  profileId: string;
  slug: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string | null;
  /** Whether this person has signed the pledge (shows blue ring around avatar) */
  isPledger?: boolean;
  /** Number of confirmed understanding events */
  earCount?: number;
  /**
   * P1336: false hides the ear badge. Default true — every existing caller renders it. The
   * registration roster lists people before any evening, where a row of "0" ears says nothing.
   */
  showEarBadge?: boolean;
  /** Show status label or nothing */
  action?: "going" | "attended" | "none";
  /**
   * Whether the avatar and name link to /p/:slug. Defaults to true.
   * P1114 sets this false for event-room walk-ins, who have no profile — without it
   * every guest row on the projected roster renders `<Link to="/p/">`, a dead end.
   */
  linkToProfile?: boolean;
  /**
   * "lg" enlarges the avatar, name, and ear badge — for a projected/wall view where
   * the row needs to read from across a room. Defaults to "sm", unchanged from every
   * pre-existing caller. P1114's room Present mode is the first "lg" consumer.
   */
  size?: "sm" | "lg";
  /**
   * Optional content pinned to the row's right edge, INSIDE the card. Additive and
   * optional — every pre-existing caller renders identically without it.
   *
   * P1114's room roster is the first consumer: it shows what each person answered
   * ("understood at 6/10"). Rendering that as a sibling NEXT TO PersonRow instead left it
   * floating outside the card's own border, which reads as a stray label rather than as
   * part of the row (founder screenshot, 2026-08-21 — the annotation pointed at the empty
   * space INSIDE the card).
   *
   * Sits in the same slot as `action`, so pass one or the other, not both.
   */
  trailing?: React.ReactNode;
  /**
   * Phones: let the NAME win the row. The name may take two lines and the ear badge sits under it (side by side again from
   * `sm`), so a trailing control does not squeeze the name to an initial. Default false: every other caller is unchanged.
   */
  stackOnPhone?: boolean;
}

export function PersonRow({
  profileId: _profileId, // Used by parent as React key
  slug,
  name,
  avatarColor,
  avatarUrl,
  isPledger,
  earCount = 0,
  showEarBadge = true,
  action = "none",
  // P1114: room walk-ins have no profile, so there is nothing to link to. Defaults to
  // true so every pre-existing caller keeps its current behaviour unchanged.
  linkToProfile = true,
  size = "sm",
  trailing,
  stackOnPhone = false,
}: PersonRowProps) {
  const nameWrap = stackOnPhone ? "line-clamp-2 break-words sm:line-clamp-none sm:truncate" : "truncate";
  const wrapLink = (children: React.ReactNode) =>
    linkToProfile ? <Link to={profilePath(slug)}>{children}</Link> : <>{children}</>;
  return (
    <div className={`flex items-center gap-3 bg-card border border-border rounded-xl hover:border-blue-200 transition-colors ${size === "lg" ? "p-5" : "p-4"}`}>
      {wrapLink(
        <GravatarAvatar
          name={name}
          avatarColor={avatarColor}
          photoUrl={avatarUrl ?? undefined}
          size={size === "lg" ? "lg" : "sm"}
          isPledger={isPledger ?? false}
        />
      )}
      <div className={stackOnPhone ? "flex-1 min-w-0 flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-1.5" : "flex-1 min-w-0 flex items-center gap-1.5"}>
        {linkToProfile ? (
          <Link
            to={profilePath(slug)}
            className={`font-medium ${nameWrap} hover:text-blue-500 transition-colors ${size === "lg" ? "text-lg" : ""}`}
          >
            {name}
          </Link>
        ) : (
          <span className={`font-medium ${nameWrap} ${size === "lg" ? "text-lg" : ""}`}>{name}</span>
        )}
        {showEarBadge && (
          <EarBadge count={earCount} name={name} size={size === "lg" ? 16 : 12} className="flex-shrink-0" />
        )}
      </div>
      {trailing}
      {action === "going" && (
        <span className="flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-green-50 text-green-700 border border-green-200">
          <CheckCircle2 className="w-3 h-3" />
          <Trans>Going</Trans>
        </span>
      )}
      {action === "attended" && (
        <span className="flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-green-50 text-green-700 border border-green-200">
          <CheckCircle2 className="w-3 h-3" />
          <Trans>Attended</Trans>
        </span>
      )}
    </div>
  );
}
