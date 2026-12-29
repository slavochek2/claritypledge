/**
 * @file compile-message.ts
 * @description P1945: reads a message or its translation: "Hi {name}", "{n, plural, one {# day} other {# days}}", a select.
 * The library's own compiler does the same and reads dates and skeletons too, which the app never writes in a message; it
 * weighs about 9 KB in what every opening downloads. src/tests/p1945-i18n-compile-message.test.ts compares the two over every
 * message of the app and every translation.
 */
import type { CompiledMessage } from '@lingui/message-utils/compileMessage';

type Token = CompiledMessage extends string | (infer T)[] ? T : never;
type Cases = Record<string, Token[] | number | undefined>;

const TEXT = /''|'[{}#](?:[^']|'')*'(?!')|[^][^{}#']*/uy;
const NAME = /\s*([^\p{Pat_Syn}\p{Pat_WS}]+)\s*/uy;
const CHOICE = /,\s*(plural|selectordinal|select)\s*,\s*/uy;
const OFFSET = /\s*offset\s*:\s*(\d+)\s*/uy;
const CASE = /\s*(=\d+|[^\p{Pat_Syn}\p{Pat_WS}]+)\s*\{/uy;
const END = /\s*\}/uy;

function read(message: string, say: (words: string) => string): Token[] {
  let at = 0;
  const take = (what: RegExp): RegExpExecArray | null => {
    what.lastIndex = at;
    const found = what.exec(message);
    if (found) at = what.lastIndex;
    return found;
  };
  const need = (what: RegExp): RegExpExecArray => {
    const found = take(what);
    if (!found) throw new Error(`cannot read the message at ${at}`);
    return found;
  };
  const parts = {
    /** Up to the closing brace of a case, or the end of the message. */
    body(inCase: boolean, counted: boolean): Token[] {
      const out: Token[] = [];
      let text = '';
      const flush = () => { if (text) out.push(say(text)); text = ''; };
      while (at < message.length) {
        if (message[at] === '}') {
          if (!inCase) throw new Error(`a brace too many at ${at}`);
          break;
        }
        if (message[at] === '{') {
          at++;
          flush();
          out.push(parts.argument(counted));
        } else if (message[at] === '#' && counted) {
          at++;
          flush();
          out.push('#');
        } else {
          const [piece] = need(TEXT);
          // Outside a count a "#" is only a sign, so its quotes are signs too.
          text += piece === "''" ? "'" : /^'[{}#]./su.test(piece) && (counted || piece[1] !== '#') ? piece.slice(1, -1).replace(/''/g, "'") : piece;
        }
      }
      flush();
      if (inCase) need(END);
      return out;
    },
    argument(counted: boolean): Token {
      const [, name] = need(NAME);
      const choice = take(CHOICE);
      if (!choice) {
        need(END);
        return [name] as unknown as Token;
      }
      const cases: Cases = {};
      const offset = take(OFFSET);
      if (offset) cases.offset = Number(offset[1]);
      for (let c = take(CASE); c; c = take(CASE)) cases[(c[1] ?? '').replace(/^=/, '')] = parts.body(true, counted || choice[1] !== 'select');
      need(END);
      if (!cases.other) throw new Error(`"other" is missing for ${name}`);
      return [name, choice[1], cases] as unknown as Token;
    },
  };
  return parts.body(false, false);
}

/** English counts: "one" is exactly 1. Named by its number, so another active language does not pick the form by its own rule. */
function countInEnglish(tokens: Token[]): Token[] {
  return tokens.map((token) => {
    if (!Array.isArray(token) || !token[1]) return token;
    const [name, type, given] = token as unknown as [string, string, Cases];
    const cases: Cases = Object.fromEntries(Object.entries(given).map(([key, body]) => [key, Array.isArray(body) ? countInEnglish(body) : body]));
    if (type === 'plural' && cases.one) {
      const one = String(1 + Number(cases.offset ?? 0));
      cases[one] ??= cases.one;
      cases.one = cases.other;
    }
    return [name, type, cases] as unknown as Token;
  });
}

/** The English in the code, also where it stands in for a missing translation: Japanese would say "1 stories", French "0 story". */
export function compileEnglish(message: string): CompiledMessage {
  const read = compileMessage(message);
  return Array.isArray(read) ? countInEnglish(read as Token[]) as CompiledMessage : read;
}

/** A message that cannot be read is shown as it is written, as the library does. `say` changes its words (pseudo.ts). */
export function compileMessage(message: string, say: (words: string) => string = (words) => words): CompiledMessage {
  try {
    return read(message, say) as CompiledMessage;
  } catch (e) {
    console.error(`[i18n] ${e instanceof Error ? e.message : String(e)}: ${message}`);
    return [message] as CompiledMessage;
  }
}
