/** P1945 B: the one place that talks to Microsoft's translation service (plain machine translation, `general`, its default). */
import type { Translated } from './handler.ts';

const URL = 'https://api.cognitive.microsofttranslator.com/translate?api-version=2026-06-06';
const TIMEOUT_MS = 15_000;

interface Answer { value?: { detectedLanguage?: { language?: unknown }; translations?: { text?: unknown }[] }[] }

export async function translateWithMicrosoft(
  config: { key: string; region: string }, text: string, language: string, log: (line: string) => void, send: typeof fetch = fetch,
): Promise<Translated> {
  if (!config.key) { log('translate-content: the key of the service is not set'); return 'failed'; }
  let res: Response;
  try {
    res = await send(URL, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'Ocp-Apim-Subscription-Key': config.key,
        ...(config.region ? { 'Ocp-Apim-Subscription-Region': config.region } : {}),
      },
      body: JSON.stringify({ inputs: [{ text, targets: [{ language }] }] }),
    });
  } catch (e) {
    log(`translate-content: service not reached (${e instanceof Error ? e.name : 'error'})`);
    return 'failed';
  }
  return res.ok ? await translationIn(res, log) : await refusal(res, log);
}

async function refusal(res: Response, log: (line: string) => void): Promise<'month' | 'failed'> {
  const code = String(((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code ?? '');
  log(`translate-content: service answered ${res.status} ${/^\w{1,20}$/.test(code) ? code : ''}`.trim());
  // 403001: the free allowance of the month is used up. Any other 403 is a wrong key or setting, which waiting does not cure.
  return res.status === 403 && code === '403001' ? 'month' : 'failed';
}

async function translationIn(res: Response, log: (line: string) => void): Promise<Translated> {
  const first = ((await res.json().catch(() => null)) as Answer | null)?.value?.[0];
  const said = first?.translations?.[0]?.text;
  const from = first?.detectedLanguage?.language;
  if (typeof said !== 'string' || !said.trim() || typeof from !== 'string') {
    log('translate-content: service gave an answer without a translation');
    return 'failed';
  }
  return { text: said, language: from };
}
