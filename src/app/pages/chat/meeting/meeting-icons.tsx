/**
 * @file meeting-icons.tsx
 * @description P1820: Google Meet's "new meeting" mark, a camera with a plus in its body (lucide has no such icon).
 * Drawn on lucide's 24px grid and stroke so it sits beside the other header icons.
 */
export function VideoPlusIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="m16 10 6-3.5v11L16 14" />
      <path d="M9 9v6M6 12h6" />
    </svg>
  );
}
