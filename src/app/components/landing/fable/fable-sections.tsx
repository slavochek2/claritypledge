/**
 * The sections of the fable layout (P1667; live since P1671): every use-case page renders the same
 * sections with its own copy. Text-argument sections are left-aligned and numbered; the two chat
 * exhibits (HardTruthChat, the gap exchange) keep their own centred headings. The options added for
 * the remaining use-case pages (P1674) all default to what /builders and /change-managers render.
 * The hero is in fable-hero.tsx, re-exported here.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { NormChart } from "@/app/components/landing/team-norm-section";
import { PeopleStrip } from "@/app/components/hospitals/hospital-icons";
import { GapExchangeSection } from "@/app/components/hospitals/gap-exchange";
import { CertificateFrame, CertificateOathBody } from "@/app/components/agreements/certificate-frame";
import { TemplateStamp } from "@/app/components/agreements/template-stamp";
import { COA_VERSIONS, CURRENT_COA_VERSION } from "@/app/content/coa-versions";
import { NORM_PATH, SHELL, type Reason, type Reference } from "./fable-content";
import type { ExchangeCast } from "@/app/content/exchange-casts";
import { RISE, STAGGER, VIEWPORT_ONCE } from "./fable-motion";
import { AuditCTA, Indented, RefSup, Reveal, SectionHeading } from "./fable-parts";
export { FableHero } from "./fable-hero";

/** A dark band for the one number that should stop the scroll. */
export function StakesBand({ id, big, visual, children, after }: { id: string; big: ReactNode; visual: ReactNode; children: ReactNode; after?: ReactNode }) {
  return (
    <section id={id} data-testid="stat-card" className="scroll-mt-16 bg-slate-950 px-4 py-16 text-white lg:py-32">
      <Reveal className={`${SHELL} grid items-end gap-10 lg:grid-cols-12`}>
        <p className="whitespace-nowrap text-[24vw] font-semibold leading-[0.8] tracking-tighter lg:col-span-6 lg:text-[10rem] xl:text-[11rem]">{big}</p>
        <div className="space-y-7 lg:col-span-6">
          {visual}
          <p className="text-xl font-medium leading-snug text-balance sm:text-2xl">{children}</p>
          {after}
        </div>
      </Reveal>
    </section>
  );
}

/** "Why almost nobody verifies understanding": three reasons, lettered. `references` labels each citation for screen readers. */
export function ReasonsSection({ index, reasons, references, muted = false }: { index: string; reasons: Reason[]; references: Reference[]; muted?: boolean }) {
  return (
    <section className={`border-t border-border px-4 py-16 lg:py-28 ${muted ? "bg-muted/40" : ""}`}>
      <div className={SHELL}>
        <Reveal>
          <SectionHeading index={index} title={<><Trans>Why almost nobody <span className="text-blue-600">verifies</span> understanding</Trans></>} />
        </Reveal>
        <Indented>
          <motion.div variants={STAGGER} initial="hidden" whileInView="show" viewport={VIEWPORT_ONCE} className="grid gap-x-10 gap-y-10 sm:grid-cols-3">
            {reasons.map((r, i) => (
              <motion.div key={r.title} variants={RISE} className="border-t-2 border-foreground pt-5">
                <p className="font-mono text-xs tracking-[0.25em] text-blue-700" aria-hidden>
                  {String.fromCharCode(65 + i)}
                </p>
                <h3 className="mt-5 text-xl sm:text-2xl font-semibold tracking-tight">{r.title}</h3>
                <p className="mt-3 leading-relaxed text-foreground/75">
                  {r.text}
                  {r.refs.map((n) => (
                    <RefSup key={n} n={n} label={references.find((r) => r.n === n)?.label} />
                  ))}
                </p>
              </motion.div>
            ))}
          </motion.div>
        </Indented>
      </div>
    </section>
  );
}

/** The gap exchange: a centred chat exhibit with its own heading. `cast` carries the view event, so each page reports its own. */
export function ExchangeSection({ cast, muted = false }: { cast: ExchangeCast; muted?: boolean }) {
  return (
    <section className={`border-t border-border px-4 py-16 lg:py-28 ${muted ? "bg-muted/40" : ""}`}>
      <GapExchangeSection cast={cast} />
    </section>
  );
}

/** The Clarity Group Terms specimen, the default exhibit of the promise band. */
function GroupTermsSpecimen() {
  useLanguage();
  const coa = COA_VERSIONS[CURRENT_COA_VERSION];
  return (
    <CertificateFrame ariaLabel={t`Clarity Group Terms`} title={coa.title} kicker={t`A commitment to every member`} epigraph={t`We all crave being understood. Let's commit to listen.`}>
      <CertificateOathBody sections={[coa.yourRight, coa.myPromise, coa.exception]} />
    </CertificateFrame>
  );
}

/**
 * The norm in writing on a dark band: by default the Clarity Group Terms specimen under a TEMPLATE
 * stamp. `specimen` swaps the exhibit (/hiring, /coach, /founder show their partner agreement),
 * `stamp={false}` drops the stamp (/communities), `id` is an anchor a link targets.
 */
export function PromiseSection({ index, title, sub, id, specimen, stamp = true }: { index: string; title: ReactNode; sub?: string; id?: string; specimen?: ReactNode; stamp?: boolean }) {
  return (
    <section id={id} className={`overflow-hidden bg-slate-950 px-4 py-16 text-white lg:py-28${id ? " scroll-mt-16" : ""}`}>
      <div className={SHELL}>
        <Reveal>
          <SectionHeading index={index} tone="dark" title={title} sub={sub} />
        </Reveal>
        <Indented>
          <Reveal className="relative max-w-3xl text-foreground">
            {specimen ?? <GroupTermsSpecimen />}
            {stamp && <TemplateStamp animate />}
          </Reveal>
        </Indented>
      </div>
    </section>
  );
}

/** "How revealing gaps becomes a team norm": the workshop-fades chart beside the five-step path. `maintainText`: the page's own last step (/hospitals: "New staff …"). */
export function NormSection({ index, muted = false, maintainText }: { index: string; muted?: boolean; maintainText?: string }) {
  useLanguage();
  const path = maintainText ? NORM_PATH.map((p, i) => (i === NORM_PATH.length - 1 ? { ...p, text: maintainText } : p)) : NORM_PATH;
  return (
    <section className={`border-t border-border px-4 py-16 lg:py-28 ${muted ? "bg-muted/40" : ""}`}>
      <div className={SHELL}>
        <Reveal>
          <SectionHeading index={index} title={<><Trans>How revealing gaps becomes a <span className="text-blue-600">team norm</span></Trans></>} />
        </Reveal>
        <Indented className="grid items-center gap-x-12 gap-y-10 lg:grid-cols-2">
          <Reveal>
            <NormChart />
          </Reveal>
          <motion.ol variants={STAGGER} initial="hidden" whileInView="show" viewport={VIEWPORT_ONCE} className="border-b border-foreground/15">
            {path.map((p, i) => (
              <motion.li key={p.title} variants={RISE} className="flex items-center gap-4 border-t border-foreground/15 py-4">
                <span className="w-7 shrink-0 font-mono text-xs tracking-[0.2em] text-blue-700" aria-hidden>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-lg font-semibold leading-snug">{p.title}</b>
                  <span className="text-foreground/75">{p.text}</span>
                </span>
                <span className="w-20 shrink-0 min-[360px]:w-24 sm:w-28">
                  <PeopleStrip {...p.strip} />
                </span>
              </motion.li>
            ))}
          </motion.ol>
        </Indented>
      </div>
    </section>
  );
}

/**
 * The closing band: one statement and the page's action again. `sub`: a line under the heading.
 * `actions`: the page's own (default: the discovery call). `id`: an anchor a link targets (/coach #book).
 */
export function CloseSection({ lead, title, sub, actions, id }: { lead?: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} className={`overflow-hidden bg-blue-600 px-4 py-24 text-white lg:py-32${id ? " scroll-mt-16" : ""}`}>
      <Reveal className={SHELL}>
        <h2 className="max-w-4xl text-[1.75rem] sm:text-5xl lg:text-6xl font-semibold leading-[1.1] tracking-tight text-balance break-words">
          {lead && <span className="block text-blue-100">{lead}</span>}
          <span className="block">{title}</span>
        </h2>
        {sub && <p className="mt-6 max-w-3xl text-xl lg:text-2xl font-medium leading-snug text-blue-100 text-balance">{sub}</p>}
        <div className="mt-10">{actions ?? <AuditCTA location="closing" tone="inverse" />}</div>
      </Reveal>
    </section>
  );
}

export function ReferencesSection({ references }: { references: Reference[] }) {
  return (
    <section id="references" className="scroll-mt-16 px-4 py-12">
      <div className={SHELL}>
        <p className="mb-4 font-mono text-xs uppercase tracking-[0.25em] text-muted-foreground"><Trans>References</Trans></p>
        <ol className="text-sm text-muted-foreground lg:columns-2 lg:gap-x-10">
          {references.map((r) => (
            <li key={r.n} className="mb-2 flex break-inside-avoid gap-2">
              <span className="shrink-0 tabular-nums">{r.n}.</span>
              <a href={r.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
                {r.label}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
