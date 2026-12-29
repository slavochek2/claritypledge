/**
 * P1945: a source file as it reads without the translation marks, for tests that look for its English:
 * t`Back` is "Back", label={t`Back`} is label="Back", <Trans>Back</Trans> is Back, t`Join ${name}` stays `Join ${name}`.
 * A test that checks a text is absent needs it as much: `label="Back"` can never be found in marked source.
 */
export function plainSource(source: string): string {
  return source
    .replace(/<\/?Trans>/g, '')
    .replace(/=\{t`([^`$"\\]*)`\}/g, '="$1"')
    .replace(/(?<![\w$.])t`([^`$"\\]*)`/g, '"$1"')
    .replace(/(?<![\w$.])t`/g, '`');
}
