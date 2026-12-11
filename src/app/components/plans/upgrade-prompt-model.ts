/** P1822: the one Upgrade action every limit prompt carries, and where it goes (the period kept). */
export const UPGRADE_LABEL = 'Upgrade to Premium';

/** Matches the pricing page's own `?period=yearly` (periodFromSearch); monthly is its default. */
export function upgradeHref(period?: 'monthly' | 'yearly'): string {
  return period === 'yearly' ? '/pricing?period=yearly' : '/pricing';
}
