/**
 * P1945 B1: is there nothing to translate, by the look of the letters alone? Thai script, Hangul and kana each belong to one of the
 * app's languages; Latin, Cyrillic, Devanagari, Myanmar and Khmer script are shared by several, so those say nothing.
 */
const NOT_WORDS = /https?:\/\/\S+|#[\p{L}\p{N}_-]+/gu;
const ONLY: Record<string, RegExp> = {
  th: /^\p{Script=Thai}+$/u,
  ko: /^\p{Script=Hangul}+$/u,
  // Han alone may be Chinese; with kana among it, it is Japanese.
  ja: /^(?=.*[\p{Script=Hiragana}\p{Script=Katakana}])[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]+$/u,
};

export function alreadyReadable(text: string, language: string): boolean {
  const letters = text.replace(NOT_WORDS, '').match(/\p{L}/gu)?.join('');
  return !letters || (ONLY[language]?.test(letters) ?? false);
}
