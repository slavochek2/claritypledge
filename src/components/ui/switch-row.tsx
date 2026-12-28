import { useId } from "react";
import { cn } from "@/lib/utils";

/** One setting with its switch. The visible track is 24px; the button around it is the 40px touch target. */
export function SwitchRow({ label, hint, on, busy = false, onToggle, testId }: { label: string; hint?: string; on: boolean; busy?: boolean; onToggle: () => void; testId?: string }) {
  const hintId = useId();
  return (
    <div className="flex min-h-10 items-center justify-between gap-4">
      <span className="text-sm">
        {label}
        {hint && <span id={hintId} className="block text-muted-foreground">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        data-testid={testId}
        aria-checked={on}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        aria-busy={busy}
        onClick={onToggle}
        className={cn(
          "inline-flex h-10 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          busy && "opacity-60",
        )}
      >
        <span
          className={cn(
            "relative inline-flex h-6 w-11 items-center rounded-full border border-blue-600 transition-colors",
            on ? "bg-blue-600" : "bg-background",
          )}
        >
          <span
            className={cn(
              "inline-block h-4 w-4 rounded-full transition-transform",
              on ? "translate-x-6 bg-white" : "translate-x-1 bg-blue-600",
            )}
          />
        </span>
      </button>
    </div>
  );
}
