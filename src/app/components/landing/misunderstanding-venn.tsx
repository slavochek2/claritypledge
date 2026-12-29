import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useId } from "react";
import { useVennLoop } from "./use-venn-loop";
import { VennCaption, VennGhostAndDot } from "./venn-parts";

/**
 * Animated illusion Venn — one diagram, two states, looping:
 * problem (huge blue fog = assumed shared understanding, red dot far out in thin
 * fog, dashed ghost near the core = where they BELIEVE the dot is, "Assumed
 * Shared Understanding: They wrongly believe…") → verified (fog condenses into
 * the small crisp blue overlap, dot moves inside, turns blue, "Verified
 * Understanding: You both know they understand you" — caption stays in the
 * diagram's second-person frame: What YOU mean / what THEY understand).
 * Fuzzy-vs-crisp maps the epistemic state to visual texture: unverified
 * understanding has no known boundary (fog), verification draws one (crisp lens).
 * The fog is the same hue as the verified core, just diffuse — assumed and
 * verified are the same substance at different epistemic intensity. It spans
 * most of BOTH private circles (people assume nearly everything they said
 * landed), with radial falloff instead of a boundary: assumption density thins
 * with distance, it never "ends". The ghost-vs-real dot gap is the illusion:
 * they place the dot at ~9, it actually sits at ~3.
 * Echoes the st3 story image (assumed lens ⊃ verified core), radicalized.
 *
 * Extracted from coach-partnership-page (P916) into a shared landing component
 * so both the coach landing and the founder program page render the same v2
 * fog-vs-verified diagram. Moved verbatim — no logic change.
 */
export function MisunderstandingVenn() {
  useLanguage();
  const { verified, ref } = useVennLoop();
  // Per-instance prefix for the SVG clipPath/mask/gradient ids — without this, two
  // instances in the same DOM (the component is shared by / and /program) would
  // collide on global SVG ids and cross-wire each other's clips/masks.
  const uid = useId().replace(/:/g, "");

  return (
    <svg
      ref={ref}
      viewBox="0 0 640 384"
      role="img"
      aria-label={t`Two circles barely overlapping: what you mean and what they understand. A diffuse blue fog covering most of both circles is the assumed shared understanding: they wrongly believe they understand you. A red dot far out in the thin fog is where their understanding actually sits; a dashed ghost near the small true overlap is where they believe it sits. On verification the fog condenses into a small crisp blue overlap and the dot moves inside and turns blue: verified understanding, you both know they understand you.`}
      className="w-full max-w-xl lg:max-w-2xl mx-auto"
    >
      <defs>
        <clipPath id={`${uid}-root-cause-left-circle`}>
          <circle cx="195" cy="160" r="140" />
        </clipPath>
        {/* union of both circles — the fog lives only inside what someone holds */}
        <clipPath id={`${uid}-circles-union`}>
          <circle cx="195" cy="160" r="140" />
          <circle cx="445" cy="160" r="140" />
        </clipPath>
        {/* arc masks — split each circle's stroke at the other circle's boundary.
            Outer arcs (outside the other circle) are always shown; the inner arcs
            that outline the lens only appear on verify. An unverified overlap has
            no drawable boundary — showing the crossing arcs in the assumed state
            would claim the target region is already known (founder feedback). */}
        <mask id={`${uid}-outside-right`}>
          <rect x="0" y="0" width="640" height="384" fill="white" />
          <circle cx="445" cy="160" r="141.5" fill="black" />
        </mask>
        <mask id={`${uid}-outside-left`}>
          <rect x="0" y="0" width="640" height="384" fill="white" />
          <circle cx="195" cy="160" r="141.5" fill="black" />
        </mask>
        <mask id={`${uid}-inside-right`}>
          <rect x="0" y="0" width="640" height="384" fill="black" />
          <circle cx="445" cy="160" r="141.5" fill="white" />
        </mask>
        <mask id={`${uid}-inside-left`}>
          <rect x="0" y="0" width="640" height="384" fill="black" />
          <circle cx="195" cy="160" r="141.5" fill="white" />
        </mask>
        {/* radial falloff: assumption density thins with distance from the core —
            no boundary, because unverified understanding has none */}
        <radialGradient id={`${uid}-assumed-fog`}>
          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.28" />
          <stop offset="50%" stopColor="#2563eb" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* assumed fog — same hue as the verified core, just diffuse. Spans most of
          both private circles: people assume nearly everything they said landed.
          Condenses into the crisp core on verify. */}
      <ellipse
        cx="320" cy="160" rx="235" ry="150"
        fill={`url(#${uid}-assumed-fog)`}
        clipPath={`url(#${uid}-circles-union)`}
        className="transition-opacity duration-1000 ease-in-out"
        style={{ opacity: verified ? 0 : 1 }}
      />
      {/* the small true overlap — crisp. Fully hidden in the problem state (an
          unverified target region doesn't exist yet), solid blue once verified:
          the fog condenses into this. */}
      <circle
        cx="445" cy="160" r="140"
        className="fill-blue-500/25 transition-opacity duration-1000 ease-in-out"
        clipPath={`url(#${uid}-root-cause-left-circle)`}
        style={{ opacity: verified ? 1 : 0 }}
      />
      {/* circle outlines — outer arcs always visible; the inner arcs that outline
          the lens fade in WITH verification: verifying is what draws the boundary.
          In the assumed state the two minds read as one open blob under fog. */}
      <circle cx="195" cy="160" r="140" fill="none" className="stroke-muted-foreground/50" strokeWidth="2" mask={`url(#${uid}-outside-right)`} />
      <circle cx="445" cy="160" r="140" fill="none" className="stroke-blue-500" strokeWidth="2" mask={`url(#${uid}-outside-left)`} />
      <g className="transition-opacity duration-1000 ease-in-out" style={{ opacity: verified ? 1 : 0 }}>
        <circle cx="195" cy="160" r="140" fill="none" className="stroke-muted-foreground/50" strokeWidth="2" mask={`url(#${uid}-inside-right)`} />
        <circle cx="445" cy="160" r="140" fill="none" className="stroke-blue-500" strokeWidth="2" mask={`url(#${uid}-inside-left)`} />
      </g>
      <text x="180" y="152" textAnchor="middle" className="fill-foreground" fontSize="22" fontWeight="600">
        <Trans>What you</Trans>
        <tspan x="180" dy="28"><Trans>mean</Trans></tspan>
      </text>
      <text x="460" y="152" textAnchor="middle" className="fill-foreground" fontSize="22" fontWeight="600">
        <Trans>What they</Trans>
        <tspan x="460" dy="28"><Trans>understand</Trans></tspan>
      </text>
      <VennGhostAndDot verified={verified} />
      <VennCaption verified={verified} />
    </svg>
  );
}
