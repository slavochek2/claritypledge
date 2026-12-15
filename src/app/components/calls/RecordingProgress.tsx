/**
 * @file RecordingProgress.tsx
 * @description The bar of a recording on its way: uploading from this browser (P1799), then joined by the server (P1853).
 */
export function RecordingProgress({ percent, label, className, testId }: { percent: number; label: string; className: string; testId: string }) {
  return (
    <div
      className={`h-2 overflow-hidden rounded-full ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-label={label}
      data-testid={testId}
    >
      <div className="h-full rounded-full bg-blue-600 transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </div>
  );
}
