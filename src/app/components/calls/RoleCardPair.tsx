/**
 * @file RoleCardPair.tsx
 * @description P1857 round 6, D86: wraps the two pictures of a round's pair on a desktop so their role cards share one size.
 */
import type { ReactNode } from 'react';
import { RolePairContext, usePairFit } from './role-card-pair';

export function RoleCardPair({ children }: { children: ReactNode }) {
  const api = usePairFit();
  return <RolePairContext.Provider value={api}>{children}</RolePairContext.Provider>;
}
