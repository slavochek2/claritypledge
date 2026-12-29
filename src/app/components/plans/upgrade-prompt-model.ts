/** P1822: the one Upgrade action every limit prompt carries, and where it goes (the period kept). */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export let UPGRADE_LABEL = follow(() => t`Upgrade to Premium`, (words) => { UPGRADE_LABEL = words; });

/** Always names the period (P1894): a link that leaves it out would mean whatever the page's default is that day. */
export function upgradeHref(period: 'monthly' | 'yearly' = 'yearly'): string {
  return `/pricing?period=${period}`;
}
