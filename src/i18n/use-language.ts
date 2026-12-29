/**
 * @file use-language.ts
 * @description P1945: what the `useLingui` macro compiles to (scripts/i18n/lingui.config.ts `runtimeConfigModule`; `<Trans>` is in trans.tsx).
 *
 * Lingui's own pair needs a provider above every component and throws without one. These read the app's one translation
 * object directly and re-render on a language change, so a component works in any tree: a unit test that renders it
 * alone, a portal, the call's floating window. Nothing remounts on a change, so a call keeps its connection.
 */
import { useSyncExternalStore } from 'react';
import { i18n } from './i18n';
import { effectiveLanguage } from './language-store';

const makeSnapshot = () => ({ i18n, _: i18n._.bind(i18n), locale: i18n.locale });
let snapshot = makeSnapshot();
let seen = i18n.changeCount;

/** A new object per language change, so React sees one; the same object in between. */
function getSnapshot() {
  if (seen !== i18n.changeCount) {
    seen = i18n.changeCount;
    snapshot = makeSnapshot();
  }
  return snapshot;
}

const subscribe = (onChange: () => void) => i18n.on('change', onChange);

/** Subscribes the component to the language. The macro turns `const { t } = useLingui()` into this. */
export function useLingui() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Draws the component again when the language changes, and returns the language.
 *
 * The rule of this app (checked by scripts/i18n/check.mjs): text is always `t` from '@lingui/core/macro', which reads the
 * language at the moment it runs, and a component that shows such text calls this once at its top. Lingui's
 * `const { t } = useLingui()` is not used: that `t` changes with the language, so an effect or a callback that shows a
 * message would have to depend on it and would run again on a change, which for a call means joining again.
 * A `useMemo` that makes text lists the returned language in its dependencies.
 */
export function useLanguage(): string {
  return useLingui().locale;
}

/** The language of this device, also while the page shows the English of a signed text (translated-note.tsx). */
export function useOwnLanguage(): string {
  useLanguage();
  return effectiveLanguage().tag;
}
