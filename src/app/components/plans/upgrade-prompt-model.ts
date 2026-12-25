/** P1822: the one Upgrade action every limit prompt carries, and where it goes (the period kept). */
export const UPGRADE_LABEL = 'Upgrade to Premium';

/** Always names the period (P1894): a link that leaves it out would mean whatever the page's default is that day. */
export function upgradeHref(period: 'monthly' | 'yearly' = 'yearly'): string {
  return `/pricing?period=${period}`;
}
