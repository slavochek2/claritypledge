/**
 * @file trans.tsx
 * @description P1945: what the `<Trans>` macro compiles to. No provider, drawn again on a language change
 * (use-language.ts says why).
 */
import { TransNoContext, type TransProps } from '@lingui/react/server';
import { useLingui } from './use-language';

export function Trans(props: TransProps) {
  const lingui = useLingui();
  return <TransNoContext {...props} lingui={lingui} />;
}
