import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useLanguage } from "@/i18n/use-language";

/** How complete the pledge profile is: `filled` of the two optional fields, 0 percent until the required ones are in. */
export function ProfileStrengthBar({ filled, percentage }: { filled: number; percentage: number }) {
  useLanguage();
  const strengthLabel = percentage === 0
    ? ""
    : filled === 0
      ? t`Good`
      : filled === 1
        ? t`Strong`
        : t`Complete`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#1A1A1A]/60"><Trans>Profile strength</Trans></span>
        <span className="font-medium text-blue-600">
          {strengthLabel}
        </span>
      </div>
      <div className="h-1.5 bg-[#002B5C]/10 rounded-full overflow-hidden">
        <div
          className="h-full transition-all duration-300 rounded-full"
          style={{
            width: `${percentage}%`,
            backgroundColor: filled === 2
              ? "#002B5C"  // Complete
              : filled === 1
                ? "#2563eb"  // Strong
                : "#3366DD"  // Good
          }}
        />
      </div>
    </div>
  );
}
