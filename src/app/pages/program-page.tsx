/**
 * /hiring — the key-hire landing (P987; re-homed from "/" by P1004). Since P1674 it renders the
 * fable layout of /builders and /change-managers, with the two-person hero drawing
 * (a founder and Katie, the new hire).
 *
 * Copy is unchanged; P1674 lifts P1004's freeze for style only. Stats are source-verified (lesson
 * #2): every citation resolves AND the wording matches. The stat stays in Leadership IQ's own words
 * ("attitude, not skill"); "Small understanding gaps compound." is the only bridge to the thesis
 * (decisions.md, "the page's thesis smuggled into a stat"). "How the platform works" was dropped for the
 * demo film (it claimed an agent feature that is not built, decisions.md 2026-10-28).
 *
 * Owns what only the live page does: `landing_page_viewed` (variant "program", referrer from the
 * query) once on load; `alignment_audit_cta_clicked` with location "hero" from BOTH discovery-call
 * buttons (the value the old layout sent, the button size); the invite redirects; SEO. The pledge link stays untracked.
 */
import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { CountUpPercent } from "@/app/components/landing/count-up-percent";
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { ShieldCheckIcon } from "lucide-react";
import { SEO } from "@/app/components/seo";
import { analytics } from "@/lib/mixpanel";
import { useInviteRedirects } from "@/app/hooks/useInviteRedirects";
import { HardTruthChat } from "@/app/components/landing/hard-truth-chat";
import { MisunderstandingVenn } from "@/app/components/landing/misunderstanding-venn";
import { FounderCredibility } from "@/app/components/landing/founder-credibility";
import { KeyHireCalculator } from "@/app/components/stakes/key-hire-calculator";
import { KEY_HIRE_FAQS } from "@/app/content/faqs";
import { AGREED_HIRING, type Reason, type Reference } from "@/app/components/landing/fable/fable-content";
import { PercentBar, RefSup } from "@/app/components/landing/fable/fable-parts";
import { HowItWorksDemoSection } from "@/app/components/landing/how-it-works-demo";
import { CloseSection, FableHero, PromiseSection, ReasonsSection, ReferencesSection, StakesBand } from "@/app/components/landing/fable/fable-sections";
import { AssumedSection, ChatSection, FablePage, FaqSection, IllusionSection, PartnerAgreementSpecimen, type AssumedStat } from "@/app/components/landing/fable/fable-use-case";
import type { FableTracking } from "@/app/components/landing/fable/fable-tracking";

// Ordered by first encounter scrolling the page. BOTH the `n` AND the array position must move
// together: the list prints `r.n` in array order.
const REFERENCES: Reference[] = copyOf(() => ([
  { n: 1, label: t`Gallup — This Fixable Problem Costs U.S. Businesses $1 Trillion (replacement cost: ~200% of salary for leaders and managers)`, url: "https://www.gallup.com/workplace/247391/fixable-problem-costs-businesses-trillion.aspx" },
  { n: 2, label: t`Leadership IQ — Why New Hires Fail (Hiring for Attitude study, 5,247 hiring managers / 20,000+ new hires)`, url: "https://www.leadershipiq.com/blogs/leadershipiq/35354241-why-new-hires-fail-emotional-intelligence-vs-skills" },
  { n: 3, label: t`Axios HQ — Internal Communications Statistics`, url: "https://www.axioshq.com/insights/internal-communications-statistics" },
  { n: 4, label: t`Radical Candor — The Trust Gap: State of the Workplace Insights (2026)`, url: "https://www.radicalcandor.com/trust-gap" },
  { n: 5, label: t`Newton (1990) — The Rocky Road from Actions to Intentions (Stanford dissertation; the tapper–listener study)`, url: "https://gwern.net/doc/psychology/cognitive-bias/illusion-of-depth/1990-newton.pdf" },
  { n: 6, label: t`Camerer, Loewenstein & Weber (1989) — The Curse of Knowledge in Economic Settings, Journal of Political Economy`, url: "https://doi.org/10.1086/261651" },
  { n: 7, label: t`Schegloff, Jefferson & Sacks (1977) — The Preference for Self-Correction in the Organization of Repair in Conversation, Language`, url: "https://doi.org/10.2307/413107" },
  { n: 8, label: t`Kendrick (2015) — The Intersection of Turn-Taking and Repair: The Timing of Other-Initiations of Repair, Frontiers in Psychology`, url: "https://doi.org/10.3389/fpsyg.2015.00250" },
]));

const ASSUMED_STATS: AssumedStat[] = copyOf(() => ([
  { value: 8, denom: 10, label: t`leaders believe they're clear`, ref: 3 },
  { value: 5, denom: 10, label: t`employees don't agree their leaders are clear`, ref: 3 },
  { value: 6, denom: 10, label: t`employees are afraid to speak up at work`, ref: 4 },
]));

const REASONS: Reason[] = copyOf(() => ([
  { title: t`Illusion of transparency`, text: t`We think our meaning is far more obvious than it is. Tap a song's rhythm: tappers expect 50% of listeners to name it; 2.5% do.`, refs: [5] },
  { title: t`Curse of knowledge`, text: t`Once you know something, you can't un-know it — which makes it hard to feel what the other person is missing.`, refs: [6] },
  { title: t`The social norm`, text: t`Conversation is built to let people fix their own meaning — stepping in to check what someone understood is a marked move. So we delay it, soften it, or skip it.`, refs: [7, 8] },
]));

const label = (n: number) => REFERENCES[n - 1]?.label;

const TRACKING: FableTracking = {
  cta: () => analytics.track("alignment_audit_cta_clicked", { location: "hero" }),
};

function HiringHero() {
  useLanguage();
  return (
    <FableHero
      eyebrow={t`Protecting high-stakes relationships`}
      EyebrowIcon={ShieldCheckIcon}
      title={
        <>
          <span className="block"><Trans>Keep the hire you can&apos;t</Trans></span>{" "}
          <span className="block text-blue-600"><Trans>afford to lose.</Trans></span>
        </>
      }
      sub={
        <>
          <Trans>Replacing a key hire costs 2x their annual salary.</Trans>
          <RefSup n={1} label={label(1)} />
        </>
      }
      example={AGREED_HIRING}
      nextId="stakes"
      demo="hiring"
      nextLabel={t`Why it matters`}
    />
  );
}

function HiringStakes() {
  useLanguage();
  return (
    <StakesBand
      id="stakes"
      big={<><span className="text-blue-400"><CountUpPercent target={46} unit="" /></span>%</>}
      visual={<PercentBar percent={46} />}
      after={<p className="text-lg italic text-white/70"><Trans>Small understanding gaps compound.</Trans></p>}
    >
      <Trans>of new hires fail within 18 months. <span className="whitespace-nowrap">9 out of 10</span> of them fail because of attitude, not a lack of technical skills.</Trans>
      <RefSup n={2} label={label(2)} tone="dark" />
    </StakesBand>
  );
}

function KatieChat() {
  useLanguage();
  // GENERIC/ANONYMIZED key-hire scenario, not a real person.
  return (
    <ChatSection>
      <HardTruthChat
        variant="they-withheld"
        heading={t`What your new hire didn't send you.`}
        contact={t`Katie`}
        subtitle={t`your new Head of Sales`}
        received={t`We're not going after enterprise. Long story — trust me on this one 😄`}
        honest={t`"I don't get why though. Without the long story I'll just guess — and every decision I make from here is built on my guess."`}
        sent={t`Got it, I trust you on this 👍`}
        consequence={t`6 months later · half the roadmap built on a guess · the long story took four minutes to explain`}
        thoughtTitle={t`Why didn't Katie send it?`}
        thoughtBody={t`"You asked me to trust you. Asking again would sound like I don't."`}
      />
    </ChatSection>
  );
}

export function ProgramPage() {
  useLanguage();
  const [searchParams] = useSearchParams();
  useEffect(() => {
    analytics.track("landing_page_viewed", {
      referrer: searchParams.get("referrer") || undefined,
      variant: "program",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useInviteRedirects();

  return (
    <FablePage
      tracking={TRACKING}
      seo={
        <SEO
          title={t`Keep the Key Hire You Can't Afford to Lose`}
          url="/hiring"
          description={t`A free alignment audit for founders making a key hire: a live 1:1 session that finds the blind spot in how you align with your team. Starts with a 15-min call.`}
        />
      }
    >
      <HiringHero />
      <HiringStakes />
      <HowItWorksDemoSection location="hiring" />
      <KatieChat />
      <KeyHireCalculator />
      <AssumedSection index="01" stats={ASSUMED_STATS} references={REFERENCES} />
      <ReasonsSection index="02" reasons={REASONS} references={REFERENCES} muted />
      <IllusionSection index="03" kicker={t`The root cause`}>
        <MisunderstandingVenn />
      </IllusionSection>
      <PromiseSection
        index="04"
        title={<><Trans>Protect the relationship before your interests <span className="text-blue-400">quietly diverge</span></Trans></>}
        specimen={<PartnerAgreementSpecimen />}
      />
      <FounderCredibility />
      <CloseSection lead={t`Your new hire nods. `} title={t`And maybe holds back.`} sub={t`Make hidden misunderstandings easy to reveal and safe to bridge.`} />
      <FaqSection faqs={KEY_HIRE_FAQS} />
      <ReferencesSection references={REFERENCES} />
    </FablePage>
  );
}

export default ProgramPage;
