import { copyOf } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { EXCHANGE_COPY } from "./hospitals-exchange";

/** Who is in the chat. The hospital cast is the default; /change-managers passes TEAM_CAST. */
export type ExchangeCast = { other: string; otherRole: string; meLabel: string; intro: string; close: string; viewEvent: string; surface: string; avatars: { other: string; me: string } };
export const HOSPITAL_CAST: ExchangeCast = copyOf(() => ({
  other: t`Dr. Mai`,
  otherRole: t`Ward doctor`,
  meLabel: t`Nurse`,
  intro: t`The nurse sends Dr. Mai a voice message explaining something.`,
  close: EXCHANGE_COPY.close,
  viewEvent: "hospitals_exchange_viewed",
  surface: "hospitals-exchange",
  // Illustrated, not photographs: generic colleagues, nobody real.
  avatars: { other: "/hospitals/colleague-a.jpg", me: "/hospitals/colleague-b.jpg" },
}));
export const TEAM_CAST: ExchangeCast = copyOf(() => ({
  other: t`Sam`,
  otherRole: t`Teammate`,
  meLabel: t`You`,
  intro: t`You send Sam a voice message explaining something.`,
  close: t`To close it, Sam explains back what they understood and you correct. Or move on if the stakes are low.`,
  viewEvent: "change_managers_exchange_viewed",
  surface: "change-managers-exchange",
  avatars: { other: "/change-managers/teammate-a.jpg", me: "/change-managers/teammate-b.jpg" },
}));
export const COMMUNITY_CAST: ExchangeCast = copyOf(() => ({
  other: t`Alex`,
  otherRole: t`Member`,
  meLabel: t`You`,
  intro: t`You send Alex a voice message explaining something.`,
  close: t`To close it, Alex explains back what they understood and you correct. Or move on if the stakes are low.`,
  viewEvent: "communities_exchange_viewed",
  surface: "communities-exchange",
  // Same illustrated colleagues as /change-managers: generic people, nobody real.
  avatars: { other: "/change-managers/teammate-a.jpg", me: "/change-managers/teammate-b.jpg" },
}));
