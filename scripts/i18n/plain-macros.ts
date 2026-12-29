/**
 * P1945: the macros (`t`, `plural`...) for code that is run without the app's build: a browser test that imports the words it
 * looks for, or a script (`npx tsx scripts/create-event.ts`). The build compiles the macros away; unbuilt, the package only
 * throws. tsconfig.json points `@lingui/core/macro` here, which tsx and Playwright read, and Vite and Vitest do not.
 * Always English: these run where no person picks a language.
 */
type Value = string | number;
type Descriptor = { id?: string; message?: string; comment?: string; context?: string };

export function t(words: TemplateStringsArray | Descriptor, ...values: Value[]): string {
  return 'raw' in words ? words.reduce((text, part, i) => `${text}${values[i - 1]}${part}`) : words.message ?? words.id ?? '';
}

export function msg(words: TemplateStringsArray | Descriptor, ...values: Value[]): Descriptor {
  const message = t(words, ...values);
  return { id: message, message };
}
export const defineMessage = msg;

type Forms = Record<string, string | number | undefined> & { other: string };
const withForms = (type: Intl.PluralRuleType) => (value: Value, { offset, ...forms }: Forms): string => {
  const n = Number(value) - Number(offset ?? 0);
  const form = forms[`=${value}`] ?? forms[String(value)] ?? forms[new Intl.PluralRules('en-US', { type }).select(n)] ?? forms.other;
  return String(form).replaceAll('#', new Intl.NumberFormat('en-US').format(n));
};
export const plural = withForms('cardinal');
export const selectOrdinal = withForms('ordinal');
export const select = (value: string, forms: Forms): string => String(forms[value] ?? forms[`_${value}`] ?? forms.other);
