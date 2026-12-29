/**
 * The change-managers page in the fable layout (P1667, P1670), rendered live on /change-managers
 * (change-managers-page.tsx, which adds analytics and SEO) and on the dev-only
 * /tree/landing-fable-change prototype (P1671). Copy, citations and section order are the ones
 * /change-managers had; the hero adds the wordless example (five said yes, one changed).
 *
 * The stat stays in IBM's own words: never reword it toward "understanding" (decisions.md, "the
 * page's thesis smuggled into a stat"). The builders twin is builders-fable.tsx.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { MotionConfig } from "framer-motion";
import { FlagIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FounderCredibility } from "@/app/components/landing/founder-credibility";
import { HardTruthChat } from "@/app/components/landing/hard-truth-chat";
import { AGREED_CHANGE, CHANGE_REASONS, CHANGE_REFERENCES } from "./fable-content";
import { RefSup } from "./fable-parts";
import { HowItWorksDemoSection } from "@/app/components/landing/how-it-works-demo";
import { CloseSection, FableHero, NormSection, PromiseSection, ReasonsSection, ReferencesSection, StakesBand } from "./fable-sections";
import { FableTrackingProvider, type FableTracking } from "./fable-tracking";

/** The change-managers page. `seo` and `tracking` are the caller's: /change-managers passes its live ones, /tree none. */
export function ChangeFable({ seo, tracking = {} }: { seo: ReactNode; tracking?: FableTracking }) {
  useLanguage();
  return (
    <FableTrackingProvider value={tracking}>
    <MotionConfig reducedMotion="user">
      <div className="bg-background text-foreground">
        {seo}
        <FableHero
          eyebrow={t`For change managers`}
          EyebrowIcon={FlagIcon}
          title={
            <>
              <span className="block"><Trans>Everyone agreed.</Trans></span>{" "}
              <span className="block text-blue-600"><Trans>Then nothing changed.</Trans></span>
            </>
          }
          sub={t`AI rollouts, new processes, reorganisations. People say yes in the meeting and mean different things.`}
          example={AGREED_CHANGE}
          nextId="stakes"
          demo="change-managers"
          nextLabel={t`Why it matters`}
        />

        <StakesBand
          id="stakes"
          big={<><span className="text-blue-400">59</span>%</>}
          visual={
            <div className="h-14 overflow-hidden rounded-sm border border-white/25" aria-hidden>
              <div className="h-full w-[59%] bg-blue-400" />
            </div>
          }
        >
          <Trans>of change projects missed at least one objective or failed entirely. The top obstacle was changing mindsets and attitudes, not technology.</Trans>
          <RefSup n={1} label={CHANGE_REFERENCES[0]?.label} tone="dark" />
        </StakesBand>
        <HowItWorksDemoSection location="change-managers" />

        <section id="what-nobody-said" className="scroll-mt-16 border-t border-border bg-muted/40 px-4 py-16 lg:py-28">
          <HardTruthChat
            variant="they-withheld"
            heading={t`What your team didn't say in the rollout meeting.`}
            contact={t`Marco`}
            subtitle={t`on your team`}
            received={t`From Monday we all use the AI assistant for weekly reports. Any questions?`}
            honest={t`"I don't see how it fits my reports. If I ask now, it sounds like I'm resisting."`}
            sent={t`Sounds good 👍`}
            consequence={t`3 weeks later · the rollout stalled · nobody said why`}
            thoughtTitle={t`Why didn't Marco ask?`}
            thoughtBody={t`"Everyone else nodded."`}
          />
        </section>

        <ReasonsSection index="01" reasons={CHANGE_REASONS} references={CHANGE_REFERENCES} />
        <PromiseSection index="02" title={<><Trans>Make it <span className="text-blue-400">normal</span> to ask how well we understand each other</Trans></>} />
        <NormSection index="03" />
        <FounderCredibility />
        <CloseSection title={t`Reveal gaps in understanding before your rollout stalls`} />
        <ReferencesSection references={CHANGE_REFERENCES} />
      </div>
    </MotionConfig>
    </FableTrackingProvider>
  );
}
