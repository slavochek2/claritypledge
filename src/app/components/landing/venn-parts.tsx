/**
 * @file venn-parts.tsx
 * @description The parts both illusion Venns draw the same: the ghost and real dot, and the caption.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";

export function VennGhostAndDot({ verified }: { verified: boolean }) {
  useLanguage();
  return (
    <>
      {/* ghost dot + gap line — where they BELIEVE their understanding sits vs
          where it actually is (the red dot, demonstratively far). The ghost is
          NEAR the verified core but deliberately OUTSIDE it: they can't believe
          it's verified (it isn't) — they believe it's much CLOSER to verified
          than it actually is. Soft blue dashed = it belongs to the ASSUMED system
          (fog, caption header); red is reserved for the real dot alone. The
          neutral dashed gap between the two IS the illusion. Problem state only. */}
      <g className="transition-opacity duration-700" style={{ opacity: verified ? 0 : 1 }}>
        <circle cx="348" cy="180" r="6.5" fill="none" stroke="#60a5fa" strokeWidth="1.75" strokeDasharray="3 3" />
        {/* bowed below the "What they understand" label so the gap line never
            collides with the text */}
        <path d="M 356 186 Q 450 224 545 194" fill="none" className="stroke-muted-foreground/50" strokeWidth="1.25" strokeDasharray="4 4" />
        {/* micro-labels — each dot names its own referent, color-matched, so the
            caption lines below don't have to do the pointing (founder finding:
            "Assumed…" read as fog OR ghost, "They wrongly believe…" as the red
            dot — two referents, no pointers) */}
        <text x="338" y="208" textAnchor="end" fontSize="13.5" fontStyle="italic" fill="#60a5fa">
          <Trans>they think it&apos;s here</Trans>
        </text>
        <text x="560" y="222" textAnchor="end" fontSize="13.5" fontStyle="italic" fill="#ef4444">
          <Trans>it&apos;s actually here</Trans>
        </text>
      </g>
      {/* belief dot — demonstratively far: near the FAR edge of their circle,
          opposite the overlap (red: feels shared, couldn't be further from it)
          → inside the crisp overlap (blue, verified). The expanding ring pulses
          in the problem state to draw the eye to the element that's about to move. */}
      <circle
        cx="552"
        cy="192"
        r="6"
        fill="none"
        stroke="#ef4444"
        strokeWidth="2"
        className={verified ? "opacity-0" : "animate-ping origin-center [transform-box:fill-box]"}
      />
      <circle
        cx="552"
        cy="192"
        r="6"
        className="transition-all duration-1000 ease-in-out"
        style={{
          fill: verified ? "#2563eb" : "#ef4444",
          transform: verified ? "translate(-232px, -42px)" : "translate(0, 0)",
        }}
      />
    </>
  );
}

export function VennCaption({ verified }: { verified: boolean }) {
  useLanguage();
  return (
    <>
      {/* single-line caption below the diagram (zone-name headers removed — the
          color-matched dot micro-labels carry the referents now; founder call).
          Flip sequence: strike draws through the wrong belief (0–400ms) → struck
          sentence fades (450–950ms) → verified sentence fades in (1000–1500ms).
          Verification visibly cancels the illusion before replacing it. The
          sequenced fade (not a plain crossfade) prevents the two strings
          rendering overlapped as garbled text (visual QA finding). */}
      <g
        className="transition-opacity duration-500"
        style={{ opacity: verified ? 0 : 1, transitionDelay: verified ? "450ms" : "550ms" }}
      >
        <text x="320" y="362" textAnchor="middle" fill="#ef4444" fontSize="18" fontStyle="italic">
          <Trans>They wrongly believe they understand you</Trans>
        </text>
        {/* strikethrough — draws left-to-right via dashoffset on verify; solid
            verified-blue: the verifying act is what cancels the wrong belief */}
        <line
          x1="160" y1="356" x2="480" y2="356"
          stroke="#2563eb" strokeWidth="1.75" strokeDasharray="320"
          style={{ strokeDashoffset: verified ? 0 : 320, transition: "stroke-dashoffset 400ms ease-in-out" }}
        />
      </g>
      <g
        className="transition-opacity duration-500"
        style={{ opacity: verified ? 1 : 0, transitionDelay: verified ? "1000ms" : "0ms" }}
      >
        <text x="320" y="362" textAnchor="middle" fill="#2563eb" fontSize="18" fontStyle="italic">
          <Trans>You both know they understand you</Trans>
        </text>
      </g>
    </>
  );
}
