/**
 * @file p1825-sweep-definition.test.ts
 * @description P1825: a meeting host alone gets 20 minutes and Stay because `chat_call_sweep_call` carries the
 * `v_long_alone` rule. Other branches redefine the same function (P1822's plan limits did, from P1793's body), and the
 * last migration applied wins, silently dropping the other's change (decisions.md, P1312: "two current branches can
 * still overwrite each other's own function changes"). This pins the rule to the NEWEST definition, so whichever branch
 * ships second fails here until its migration is rebuilt from the other's body.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');

/** The newest migration that defines the function, by sorted file name (never ugrep order, decisions.md P1604). */
function newestDefinition(fn: string): { file: string; body: string } {
  const definers = readdirSync(DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .filter((f) => readFileSync(join(DIR, f), 'utf8').includes(`FUNCTION public.${fn}(`));
  const file = definers.at(-1);
  if (!file) throw new Error(`no migration defines ${fn}`);
  return { file, body: readFileSync(join(DIR, file), 'utf8') };
}

describe('P1825 sweep definition', () => {
  it('the newest chat_call_sweep_call still gives a meeting chat (kind circle) the 21-minute alone rule', () => {
    const { file, body } = newestDefinition('chat_call_sweep_call');
    const why = `${file} redefines chat_call_sweep_call without P1825's meeting rule: rebuild it from the newest body`;
    expect(body, why).toContain('v_long_alone');
    expect(body, why).toMatch(/cv\.kind = 'circle'/);
    expect(body, why).toContain("interval '21 minutes'");
  });
});
