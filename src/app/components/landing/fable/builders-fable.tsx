/**
 * The builders page in the fable layout (P1665, P1667, P1670), rendered live on /builders
 * (build-right-thing-landing.tsx, which adds analytics, the invite redirects and SEO) and on the
 * dev-only /tree/landing-fable prototype (P1671).
 *
 * Against the older /builders layout: the hero carries the wordless example (one sentence, five
 * different builds); "How the platform works" is replaced by the team-norm path
 * (and the demo film near the top), because that section claimed an agent feature that is not built. Text-argument sections
 * are left-aligned and numbered; dark bands carry the stake and the promise.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { motion, MotionConfig } from "framer-motion";
import { ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FounderCredibility } from "@/app/components/landing/founder-credibility";
import { MisunderstandingVenn } from "@/app/components/landing/misunderstanding-venn";
import { HardTruthChat } from "@/app/components/landing/hard-truth-chat";
import { AGREED_BUILDERS, ASSUMED_STATS, REASONS_NOBODY_CHECKS, REFERENCES, SHELL } from "./fable-content";
import { STAGGER, VIEWPORT_ONCE } from "./fable-motion";
import { DotStat, Indented, RefSup, Reveal, SectionHeading } from "./fable-parts";
import { HowItWorksDemoSection } from "@/app/components/landing/how-it-works-demo";
import { CloseSection, FableHero, NormSection, PromiseSection, ReasonsSection, ReferencesSection, StakesBand } from "./fable-sections";
import { FableTrackingProvider, type FableTracking } from "./fable-tracking";

function Assumption() {
  useLanguage();
  return (
    <section className="border-t border-border px-4 py-16 lg:py-28">
      <div className={SHELL}>
        <Reveal>
          <SectionHeading index="01" title={<><Trans>Everybody <span className="text-blue-600">assumes</span> they understand</Trans></>} />
        </Reveal>
        <Indented>
          <motion.ul variants={STAGGER} initial="hidden" whileInView="show" viewport={VIEWPORT_ONCE} className="border-b border-foreground/15">
            {ASSUMED_STATS.map((s) => (
              <DotStat key={s.label} value={s.value} denom={s.denom}>
                {s.label}
                <RefSup n={s.ref} label={REFERENCES[s.ref - 1]?.label} />
              </DotStat>
            ))}
          </motion.ul>
        </Indented>
      </div>
    </section>
  );
}

function RootCause() {
  useLanguage();
  return (
    <section className="border-t border-border px-4 py-16 lg:py-28">
      <div className={SHELL}>
        <Reveal>
          <SectionHeading index="03" kicker={t`The root cause`} title={<><Trans>The illusion of <span className="text-blue-600">shared understanding</span></Trans></>} />
        </Reveal>
        <Reveal className="mx-auto max-w-4xl text-center">
          <MisunderstandingVenn />
        </Reveal>
      </div>
    </section>
  );
}

/** The builders page. `seo` and `tracking` are the caller's: /builders passes its live ones, /tree none. */
export function BuildersFable({ seo, tracking = {} }: { seo: ReactNode; tracking?: FableTracking }) {
  useLanguage();
  return (
    <FableTrackingProvider value={tracking}>
    <MotionConfig reducedMotion="user">
      <div className="bg-background text-foreground">
        {seo}
        {/* Hero copy is LOCKED (the P1004 UI Contract): eyebrow, headline and sub-line verbatim. */}
        <FableHero
          eyebrow={t`Prevent rework before work begins`}
          EyebrowIcon={ShieldCheckIcon}
          title={
            <>
              <span className="block text-foreground/70"><Trans>Your team agreed on the strategy.</Trans></span>{" "}
              <span className="block"><Trans>Each of your AIs ships 10x faster.</Trans></span>{" "}
              <span className="block text-blue-600"><Trans>In opposing directions.</Trans></span>
            </>
          }
          sub={t`Get your team off the treadmill.`}
          example={AGREED_BUILDERS}
          nextId="stakes"
          demo="builders"
          nextLabel={t`Why it matters`}
        />

        <StakesBand
          id="stakes"
          big={<Trans><span className="text-blue-400">1</span> in 3</Trans>}
          visual={
            <div className="flex gap-3" aria-hidden>
              <span className="h-14 flex-1 rounded-sm bg-blue-400" />
              <span className="h-14 flex-1 rounded-sm border border-white/25" />
              <span className="h-14 flex-1 rounded-sm border border-white/25" />
            </div>
          }
        >
          <Trans>failed startups built something the market never wanted.</Trans>
          <RefSup n={1} label={REFERENCES[0]?.label} tone="dark" />
        </StakesBand>
        <HowItWorksDemoSection location="builders" />

        <section className="border-t border-border bg-muted/40 px-4 py-16 lg:py-28">
          <HardTruthChat
            variant="they-withheld"
            heading={<><Trans>What your team member <span className="text-blue-500">didn't say</span>.</Trans></>}
            contact={t`Maya`}
            subtitle={t`your teammate`}
            received={t`Let's commit to this direction. Trust me, it's the right call 😄`}
            honest={t`"I don't actually understand why this is the right call. But asking again would make me look like I don't get it. So I'll run with it and hope I guessed right."`}
            sent={t`Sounds good, on it 👍`}
            consequence={t`3 months later · half the roadmap built on a guess`}
            thoughtTitle={t`Why didn't Maya say it?`}
            thoughtBody={t`"You sounded sure. Pushing back would've looked like I wasn't on board."`}
          />
        </section>

        <Assumption />
        <ReasonsSection index="02" reasons={REASONS_NOBODY_CHECKS} references={REFERENCES} muted />
        <RootCause />
        <PromiseSection
          index="04"
          // inline-block: the quoted phrase moves to the next line as one unit and is never split after "I".
          title={<><Trans>Make it normal to admit <span className="inline-block text-blue-400">&ldquo;I don&rsquo;t understand&rdquo;</span></Trans></>}
          sub={t`Reveal gaps easily. Bridge them safely.`}
        />
        <NormSection index="05" />
        <FounderCredibility />
        <CloseSection lead={t`Stop fighting the wrong disagreement.`} title={t`Start revealing hidden misunderstandings.`} />
        <ReferencesSection references={REFERENCES} />
      </div>
    </MotionConfig>
    </FableTrackingProvider>
  );
}
