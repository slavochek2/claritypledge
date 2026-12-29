/**
 * @file copy.ts
 * @description P1945: a module of words (`*_COPY`, a list of menu entries) whose words follow the language.
 *
 *   export const X_COPY = copyOf(() => ({ close: t`Close`, by: (name: string) => t`${name} joined` }));
 *
 * A plain `{ close: t`Close` }` at module level would be read once, at import, and stay in that language. Here the words
 * are made again the first time they are read after a change, so `X_COPY.close` keeps working everywhere it is used. The
 * object handed out is the same one for as long as the language stays the same.
 *
 * Read the words where they are shown (in a component, a handler). `const { close } = X_COPY` at module level would
 * freeze them again. A component that shows them calls `useLingui()`, or `useLanguage()`, to be drawn again on a change.
 */
import { i18n } from './i18n';

export function copyOf<T extends object>(make: () => T): T {
  let made = make();
  let at = i18n.changeCount;
  const now = (): T => {
    if (at !== i18n.changeCount) {
      made = make();
      at = i18n.changeCount;
    }
    return made;
  };
  // An array stays a real array for `Array.isArray` and for spreading; its entries are read through the same path.
  const shell = (Array.isArray(made) ? [] : {}) as T;
  const live: ProxyHandler<T> = {
    get: (_target, key) => Reflect.get(now(), key) as unknown,
    has: (_target, key) => Reflect.has(now(), key),
    ownKeys: () => Reflect.ownKeys(now()),
    getOwnPropertyDescriptor: (target, key) => {
      const own = Reflect.getOwnPropertyDescriptor(now(), key);
      // A key the target really has and may not drop (an array's `length`) must be reported as the target has it.
      const fixed = Reflect.getOwnPropertyDescriptor(target, key);
      if (fixed && !fixed.configurable) return own ? { ...fixed, value: own.value as unknown } : fixed;
      return own ? { ...own, configurable: true } : undefined;
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  };
  return new Proxy(shell, live);
}

/** Words -> the wordings of each line that has read so. */
const sharing = new Map<string, Set<Set<string>>>();

/**
 * One exported line of words that follows the language. Importers read a `let` export live, so every use stays `X`:
 *
 *   export let USAGE_LINK = follow(() => t`See usage`, (words) => { USAGE_LINK = words; });
 *
 * Modules set their words before React draws again: the change event reaches every listener first, and React draws after.
 */
export function follow(make: () => string, set: (words: string) => void): string {
  const had = new Set<string>();
  const said = (): string => {
    const words = make();
    had.add(words);
    const lines = sharing.get(words);
    if (lines) lines.add(had);
    else sharing.set(words, new Set([had]));
    return words;
  };
  i18n.on('change', () => set(said()));
  return said();
}

/** How a followed line reads now, and how it read in the languages shown before in this tab. */
export const wordingsOf = (words: string): string[] => [...new Set([words, ...[...(sharing.get(words) ?? [])].flatMap((had) => [...had])])];

/**
 * True when `kept`, a sentence put in state earlier, is the followed line `now`, also when the language changed in
 * between. Prefer a code in state (`'failed'`), whose words are looked up when shown.
 */
export const isSameLine = (kept: string | null | undefined, now: string): boolean => kept != null && wordingsOf(now).includes(kept);
