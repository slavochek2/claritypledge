import { Trans } from "@lingui/react/macro";
import { plural } from "@lingui/core/macro";
import { type Profile } from "@/app/data/api";
import { WitnessList } from "@/app/components/social/witness-list";
import { useLanguage } from "@/i18n/use-language";

/** Everyone who accepted the pledge: the full list, shown to its owner. */
export function OwnerWitnesses({ profile }: { profile: Profile }) {
  useLanguage();
  return (
    <div className="max-w-4xl mx-auto">
      <div className="text-center mb-8">
        <h2 className="text-2xl md:text-3xl font-bold mb-2">
          <Trans>People who accepted</Trans>
        </h2>
        <p className="text-lg text-muted-foreground">
          {plural(profile.witnesses.length, { one: "# person accepted", other: "# people accepted" })}
        </p>
      </div>
      <WitnessList witnesses={profile.witnesses} />
    </div>
  );
}
