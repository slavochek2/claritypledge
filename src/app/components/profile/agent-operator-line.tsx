import { t } from '@lingui/core/macro';
import { useLanguage } from '@/i18n/use-language';

/** P1104: who answers for an agent account. Only an agent account draws it, and it has an operator; a missing one prints nothing. */
export function AgentOperatorLine({ operatorName }: { operatorName: string | null | undefined }) {
  useLanguage();
  const operator = operatorName ?? '';
  return (
    <p
      className="text-sm text-muted-foreground break-words"
      data-testid="agent-operator-line"
    >
      {t`Operated by ${operator}`}
    </p>
  );
}
