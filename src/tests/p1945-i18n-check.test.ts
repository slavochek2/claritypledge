import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** The commit check and the wrapping tool, run as the commands they are, on a small app of their own. */
const REPO = process.cwd();
let app: string;

const put = (rel: string, code: string) => {
  mkdirSync(path.dirname(path.join(app, rel)), { recursive: true });
  writeFileSync(path.join(app, rel), code);
};
const run = (script: string, ...args: string[]) => {
  const r = spawnSync('node', [path.join(app, 'scripts/i18n', script), ...args], { cwd: app, encoding: 'utf8', env: { ...process.env, I18N_CHECK_SMALL: '1' } });
  return { code: r.status, out: r.stdout + r.stderr };
};
/** One page, reached from main.tsx, checked alone. */
const check = (code: string) => {
  put('src/Page.tsx', code);
  return run('check.mjs', 'src/Page.tsx');
};

beforeAll(() => {
  app = mkdtempSync(path.join(tmpdir(), 'p1945-'));
  cpSync(path.join(REPO, 'scripts/i18n'), path.join(app, 'scripts/i18n'), { recursive: true });
  symlinkSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'));
  put('scripts/i18n/pending.txt', '');
  put('package.json', '{"type":"module"}');
  put('src/main.tsx', "import { Page } from './Page';\nvoid Page;\n");
});
afterAll(() => rmSync(app, { recursive: true, force: true }));

describe('P1945 the check refuses', () => {
  it.each([
    ['text between tags', 'export const Page = () => <p>Start call</p>;'],
    ['words in an attribute', 'export const Page = () => <img alt="The people in this call" />;'],
    ['a toast', "import { toast } from 'sonner';\nexport const Page = () => { toast.error('Could not save. Try again.'); return null; };"],
    ['text below a statement that is excused', "// i18n-ignore-statement: read by an AI\nconst PROMPT = 'Write a list of points.';\nexport const Page = () => <p title={PROMPT}>Start call</p>;"],
    ['sentences inside a constant named like an address', "const NORM_PATH = [{ title: 'See the cost', text: 'Where gaps cost the most.' }];\nexport const Page = () => <p title={NORM_PATH[0]!.text} />;"],
    ['a label under a key that dates use too', "export const Page = () => { const ROLE = { second: 'Peer' }; return <p title={ROLE.second} />; };"],
    ['a sentence assigned to a name', 'export const Page = () => { const e: { name?: string } = {}; e.name = "Type the name of it."; return <p title={e.name} />; };'],
    ['a label set from code', "export const Page = () => { document.body.setAttribute('aria-label', 'View image'); return null; };"],
    ['the words of a tooltip of our own', 'const Tip = (p: { content: string }) => <p title={p.content} />;\nexport const Page = () => <Tip content="Delete" />;'],
    ['a sentence with a value', 'export const Page = ({ n }: { n: string }) => <p title={`${n} left the call`} />;'],
    ['a word with a colon and a value', 'export const Page = ({ n }: { n: string }) => <p title={`Point: ${n}`} />;'],
    ['the same between two values', 'export const Page = ({ n, why }: { n: string; why: string }) => <p title={`${n} declined: ${why}`} />;'],
    ['a small word beside a number', "export const Page = ({ n }: { n: number }) => <p>{n} {n === 1 ? 'story' : 'stories'}</p>;"],
    ['the same in a text', "export const Page = ({ n }: { n: number }) => <p title={`${n} ${n === 1 ? 'person' : 'people'}`} />;"],
    ['a small word kept in a table', "const ROLE = { first: 'speaker', second: 'listener' } as const;\nexport const Page = ({ r }: { r: 'first' | 'second' }) => <p>{ROLE[r]}</p>;"],
    ['a small word that goes through a variable', "export const Page = ({ up }: { up: boolean }) => { const way = up ? 'more' : 'less'; return <p>{way}</p>; };"],
    ['a word with three dots', "export const Page = ({ busy }: { busy: boolean }) => <p>{busy ? 'Saving...' : null}</p>;"],
    ['a label with brackets', "const UNDO = 'Undo (reopen)';\nexport const Page = () => <p>{UNDO}</p>;"],
    ['a plain word in a table of screen words', "import { copyOf } from '@/i18n/copy';\nexport const COPY = copyOf(() => ({ you: '(you)' }));\nexport const Page = () => null;"],
  ])('%s', (_what, code) => {
    const r = check(code);
    expect(r.out).toContain('Not translated');
    expect(r.code).toBe(1);
  });

  it('an element looked up by its English words', () => {
    const r = check(`export const Page = () => { document.querySelector('button[aria-label="Close"]'); return null; };`);
    expect(r.out).toContain('Found by its English words');
    expect(r.code).toBe(1);
  });
  it('a fixed locale', () => {
    const r = check("export const Page = () => <p>{new Date().toLocaleDateString('en-US')}</p>;");
    expect(r.out).toContain('A fixed locale');
    expect(r.code).toBe(1);
  });
  it("a date in the device's language, whichever way it is asked for", () => {
    for (const arg of ['', 'undefined', '[]', "undefined, { month: 'short' }"]) {
      const r = check(`export const Page = () => <p>{new Date().toLocaleDateString(${arg})}</p>;`);
      expect(r.out, arg).toContain('no language given');
    }
  });

  it.each([
    ['between tags', "import { Trans } from '@lingui/react/macro';\nimport { useLanguage } from '@/i18n/use-language';\nexport const Page = ({ q }: { q: string }) => { useLanguage(); return <p><Trans>No match for &apos;{q}&apos;</Trans></p>; };"],
    ['in a text', "import { t } from '@lingui/core/macro';\nimport { useLanguage } from '@/i18n/use-language';\nexport const Page = ({ q }: { q: string }) => { useLanguage(); return <p title={t`No match for '${q}'`} />; };"],
  ])('a value right after a quote, which the reader would see as its name in braces: %s', (_what, code) => {
    const r = check(code);
    expect(r.out).toContain('the reader sees its name in braces');
    expect(r.code).toBe(1);
    expect(check(code.replace(/&apos;/g, '&apos;&apos;').replace(/'(?=\$\{)|(?<=\})'(?=`)/g, "''")).code, 'two quotes').toBe(0);
    expect(check(code.replace('&apos;{q}', '&#039;{q}')).code, 'written as a number').toBe(1);
    expect(check(code.replace("'${q}'", '&quot;&apos;${q}')).code, 'a template has no entities').toBe(code.includes('&apos;') ? 1 : 0);
    expect(check(code.replace(/&apos;\{q\}&apos;/, "{q}'s").replace("'${q}'", "${q}'s")).code, 'after the value').toBe(0);
  });

  it('words a list callback reads at import', () => {
    put('src/words.ts', "import { copyOf } from '@/i18n/copy';\nimport { t } from '@lingui/core/macro';\nexport const TAB = copyOf(() => ({ a: t`Letters`, b: t`Points` }));\n");
    const r = check("import { useLanguage } from '@/i18n/use-language';\nimport { TAB } from './words';\nconst PLACE = (['a', 'b'] as const).map((k) => TAB[k]);\nexport const Page = () => { useLanguage(); return <p>{PLACE}</p>; };");
    expect(r.out).toContain('Read once at import');
    expect(r.code).toBe(1);
  });

  describe('translated words used as a value', () => {
    const page = (use: string) => {
      put('src/values.ts', "import { copyOf, follow } from '@/i18n/copy';\nimport { t } from '@lingui/core/macro';\nexport const TAB = copyOf(() => ({ id: 'a', label: t`Letters` }));\nexport let LINE = follow(() => t`Offline`, (w) => { LINE = w; });\nexport const nameOf = (n?: string) => n ?? t`Someone`;\n");
      return check(`import { useLanguage } from '@/i18n/use-language';\nimport { t } from '@lingui/core/macro';\nimport { LINE, TAB, nameOf } from './values';\nvoid [LINE, TAB, nameOf];\nexport const Page = ({ s, m }: { s: string; m: Record<string, string> }) => { useLanguage(); void m; ${use} return null; };`);
    };
    it.each([
      ['compared', 'if (s === t`Close`) return null;'],
      ['compared with an entry of a table', 'if (TAB.label !== s) return null;'],
      ['compared with a line that follows the language', 'if (s === LINE) return null;'],
      ['compared through a variable', 'const line = `${t`Close`}!`; if (line === s) return null;'],
      ['compared with what a function makes', 'if (nameOf(s) === s) return null;'],
      ['a case', 'switch (s) { case LINE: return null; }'],
      ['a key', 'void m[LINE];'],
      ['searched for', 'if (s.includes(LINE.toLowerCase())) return null;'],
      ['a fixed word searched for in it', "if (LINE.startsWith('Saved')) return null;"],
    ])('%s', (_what, use) => {
      const r = page(use);
      expect(r.out).toContain('used as a value');
      expect(r.code).toBe(1);
    });
    it.each([
      ['a code beside the words', "if (TAB.id === s) return null;"],
      ['words that are there or not', "if (LINE === '' || nameOf(s) !== undefined) return null;"],
      ['a parameter of the same name', 'const same = (LINE: string) => LINE === s; void same;'],
      ['a line that says why', 'if (s === LINE) return null; // i18n-ignore: the same message on both sides'],
      ['words only shown', 'document.title = LINE;'],
      ['what a person typed, searched for in it', 'if (TAB.label.includes(s)) return null;'],
    ])('but not %s', (_what, use) => {
      const r = page(use);
      expect(r.out).toContain('0 findings');
      expect(r.code).toBe(0);
    });
  });

  it('words read once at import, which would stay in the first language', () => {
    const r = check("import { t } from '@lingui/core/macro';\nconst LABELS = { close: t`Close` };\nexport const Page = () => <p>{LABELS.close}</p>;");
    expect(r.out).toContain('Read once at import');
    expect(r.code).toBe(1);
  });

  it('a component that shows words and would not be drawn again on a change', () => {
    for (const inside of ['', '/* useLanguage() */ ', "const Row = () => { useLanguage(); return <b title={t`Row`} />; }; void Row; "]) {
      const r = check(`import { t } from '@lingui/core/macro';\nimport { useLanguage } from '@/i18n/use-language';\nvoid useLanguage;\nexport const Page = () => { ${inside}return <p title={t\`Close\`} />; };`);
      expect(r.out, inside).toContain('Page shows words');
      expect(r.code).toBe(1);
    }
  });
});

describe('P1945 the check allows', () => {
  it.each([
    ['translated text', "import { Trans } from '@lingui/react/macro';\nexport const Page = () => <p><Trans>Start call</Trans></p>;"],
    ['class names, ids, routes, selectors and log lines', "export const Page = () => { console.error('[call] could not join the room'); document.querySelector('[data-testid=\"a b\"] button'); return <a className=\"flex items-center gap-2\" href=\"/feed\" data-testid=\"start-call\" />; };"],
    ['the name of a read, for an error text', "const oneReadAtATime = (_s: () => void, _label: string) => {};\nexport const Page = () => { oneReadAtATime(() => {}, 'the first words read'); return null; };"],
    ['small words that are codes', "type S = 'idle' | 'busy';\nexport const Page = ({ s }: { s: S }) => { const next = s === 'idle' ? 'busy' : 'idle'; return <a data-state={next} className={`flex ${s === 'idle' ? 'hidden' : 'block'}`} id={`call-${next}`} />; };"],
    ['the codes inside a table of screen words', "import { copyOf } from '@/i18n/copy';\nimport { t } from '@lingui/core/macro';\nexport const OPTIONS = copyOf(() => ([{ value: 'daily', label: t`Every day` }]));\nexport const Page = () => null;"],
    ['a database column list', "declare const db: { select(q: string): void };\nexport const Page = () => { db.select('id, full_name, profiles!inner(slug, avatar_url)'); return null; };"],
    ['a line that says why it stays English', "export const Page = () => <p>{/* i18n-ignore: product name */}{'Clarity Partner Agreement'}</p>;"],
    ['an attribute that is a code', "export const Page = () => { document.body.setAttribute('data-kind', 'Meeting'); return <meta name=\"Robots\" content=\"Index\" />; };"],
    ['the parts of a date', "import { uiLocale } from '@/i18n/format';\nexport const Page = () => { new Intl.DateTimeFormat(uiLocale(), { hour: '2-digit', second: 'numeric' }); return null; };"],
    ['a long text over many lines that says so above it', "// i18n-ignore-statement: read by an AI\nconst PROMPT = [\n  'Write a list of points.',\n  'Never invent a source.',\n].join(' ');\nexport const Page = () => <pre>{PROMPT}</pre>;"],
  ])('%s', (_what, code) => {
    const r = check(code);
    expect(r.out).toContain('0 findings');
    expect(r.code).toBe(0);
  });

  it('files people do not read, and folders not moved yet', () => {
    expect(run('check.mjs', 'README.md').code).toBe(0);
    put('scripts/i18n/pending.txt', '# not yet\nsrc/*\n');
    expect(check('export const Page = () => <p>Start call</p>;').code).toBe(0);
    put('scripts/i18n/pending.txt', '');
    expect(check('export const Page = () => <p>Start call</p>;').code).toBe(1);
  });

  it('a page only a development build shows', () => {
    put('src/main.tsx', "import { Page } from './Page';\nexport const x = import.meta.env.DEV && Page;\n");
    expect(check('export const Page = () => <p>Start call</p>;').out).toContain('0 findings');
    put('src/main.tsx', "import { Page } from './Page';\nvoid Page;\n");
  });
});

describe('P1945 the check cannot pass by looking at nothing', () => {
  it('stops with its own exit code when it reaches almost no files', () => {
    const r = spawnSync('node', [path.join(app, 'scripts/i18n/check.mjs')], { cwd: app, encoding: 'utf8' });
    expect(r.status).toBe(2);
  });
});

describe('P1945 the wrapping tool', () => {
  const wrap = (code: string) => {
    put('src/Page.tsx', code);
    const r = run('wrap.mjs', 'src/Page.tsx');
    return { ...r, code: readFileSync(path.join(app, 'src/Page.tsx'), 'utf8') };
  };

  it('keeps a sentence whole, with its value and its bold part', () => {
    const r = wrap('export const Page = ({ name }: { name: string }) => (\n  <p>\n    <b>{name}</b> is listening. Say it back.\n  </p>\n);');
    expect(r.code).toContain('<Trans><b>{name}</b> is listening. Say it back.</Trans>');
    expect(run('check.mjs', 'src/Page.tsx').code).toBe(0);
  });

  it('makes module-level words follow the language, and draws the component again', () => {
    const r = wrap("const LABELS = { close: 'Close the call' };\nconst TITLE = 'Your calls';\nexport const Page = () => <p title={LABELS.close}>{TITLE}</p>;");
    expect(r.code).toContain('copyOf(() => ({ close: t`Close the call` }))');
    expect(r.code).toContain('let TITLE = follow(() => t`Your calls`');
    expect(r.code).toContain('useLanguage();');
    expect(run('check.mjs', 'src/Page.tsx').code).toBe(0);
  });

  it('leaves what it could get wrong, and says why', () => {
    const code = "export const Page = ({ n, s }: { n: number; s: string }) => <p title={s === 'Not now' ? 'Not now' : ''}>{n} item{n === 1 ? '' : 's'}</p>;";
    const r = wrap(code);
    expect(r.code).toBe(code);
    expect(r.out).toContain('also compared');
    expect(r.out).toMatch(/plural|ending/);
  });

  it('changes nothing the second time', () => {
    const once = wrap('export const Page = () => <p title="Your calls">Start call</p>;').code;
    expect(wrap(once).code).toBe(once);
  });
});
