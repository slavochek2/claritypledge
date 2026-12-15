/**
 * @file held-context.ts
 * @description P1809: whether the signed-in session is a guest's held account, given by HeldSessionGate to the screens under
 * it. False outside the gate (a screen rendered on its own, as in tests, is a registered person's).
 */
import { createContext } from 'react';

export const HeldContext = createContext(false);
