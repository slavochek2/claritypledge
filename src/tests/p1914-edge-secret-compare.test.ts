// P1914: an edge function compares a request value with a configured secret only through the shared
// equal-time helper (supabase/functions/_shared/secret-matches.ts), never with ===, !==, == or !=.
//
// The files are DERIVED from supabase/functions at run time (every non-test .ts file, shared folder
// included); nothing here lists the files to scan.
//
// How it reads a file: the source is split into tokens first, so a comment is dropped and a string
// or template is one token. Text inside a message can therefore never be read as a comparison. For
// every comparison operator it then takes the whole operand on each side: a name or property path,
// with any chained calls and index reads (`x.get('h')?.trim()`), or a parenthesised group
// (`(x ?? '')`). The operands may sit on different lines.
//
// Bound on this check, stated so it is not over-read: it is a source check. An operand counts as a
// secret only by NAME: an identifier containing "secret", a string naming one inside the operand
// (a header name such as 'x-cron-secret'), or a template that interpolates one. A secret held under
// a name without that word is outside it, and so is a comparison done by another function
// (`includes`, `startsWith`, a Set lookup). Comparing a secret with a literal or an *_OFF sentinel is
// a configuration check ("is it set"), not a comparison with a request value, and is allowed.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const FUNCTIONS_DIR = path.resolve(__dirname, '../../supabase/functions')

/** Every non-test .ts file under supabase/functions, as paths relative to it. */
function sourceFiles(dir = FUNCTIONS_DIR): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : sourceFiles(full)
    if (!e.name.endsWith('.ts') || e.name.endsWith('.test.ts') || e.name.endsWith('.test-util.ts')) return []
    return [path.relative(FUNCTIONS_DIR, full)]
  })
}

type Kind = 'word' | 'string' | 'template' | 'number' | 'regex' | 'punct'
interface Token { kind: Kind; text: string; line: number }

const COMPARE = new Set(['===', '!==', '==', '!='])
const PUNCT = ['===', '!==', '...', '==', '!=', '=>', '?.', '??', '&&', '||', '<=', '>=']
// A word that is an operator or statement keyword: what follows it starts a new value.
const KEYWORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await'])
// After one of these a `/` divides; anywhere else it opens a regular expression.
const endsValue = (t: Token | undefined) =>
  !!t && ((t.kind === 'word' && !KEYWORDS.has(t.text)) || t.kind === 'number' || t.kind === 'string' || t.kind === 'template' || t.text === ')' || t.text === ']')

/** The source as tokens. Comments are dropped; a string, a template (interpolations included) or a regex is one token. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let line = 1
  const push = (kind: Kind, from: number, startLine: number) => tokens.push({ kind, text: source.slice(from, i), line: startLine })
  /** Moves `i` past a quoted string that opens at `i`. */
  const skipQuoted = (quote: string) => {
    i++
    while (i < source.length && source[i] !== quote) {
      if (source[i] === '\\') i++
      if (source[i] === '\n') line++
      i++
    }
    i++
  }
  /** Moves `i` past a template that opens at `i`, through any `${ }` it holds (and templates nested in those). */
  const skipTemplate = () => {
    i++
    while (i < source.length && source[i] !== '`') {
      if (source[i] === '\\') { i += 2; continue }
      if (source[i] === '\n') line++
      if (source[i] === '$' && source[i + 1] === '{') {
        i += 2
        let depth = 1
        while (i < source.length && depth > 0) {
          const c = source[i]
          if (c === '`') { skipTemplate(); continue }
          if (c === "'" || c === '"') { skipQuoted(c); continue }
          if (c === '\n') line++
          if (c === '{') depth++
          if (c === '}') depth--
          i++
        }
        continue
      }
      i++
    }
    i++
  }
  while (i < source.length) {
    const c = source[i]
    const from = i
    const startLine = line
    if (c === '\n') { line++; i++; continue }
    if (/\s/.test(c)) { i++; continue }
    if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i++; continue }
    if (c === '/' && source[i + 1] === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) { if (source[i] === '\n') line++; i++ }
      i += 2
      continue
    }
    if (c === "'" || c === '"') { skipQuoted(c); push('string', from, startLine); continue }
    if (c === '`') { skipTemplate(); push('template', from, startLine); continue }
    if (c === '/' && !endsValue(tokens[tokens.length - 1])) {
      i++
      let inClass = false
      while (i < source.length && source[i] !== '\n' && (inClass || source[i] !== '/')) {
        if (source[i] === '\\') i++
        else if (source[i] === '[') inClass = true
        else if (source[i] === ']') inClass = false
        i++
      }
      i++
      while (/[a-z]/.test(source[i] ?? '')) i++
      push('regex', from, startLine)
      continue
    }
    if (/[A-Za-z_$]/.test(c)) { while (/[\w$]/.test(source[i] ?? '')) i++; push('word', from, startLine); continue }
    if (/\d/.test(c)) { while (/[\w.]/.test(source[i] ?? '')) i++; push('number', from, startLine); continue }
    const op = PUNCT.find((p) => source.startsWith(p, i))
    i += op ? op.length : 1
    push('punct', from, startLine)
  }
  return tokens
}

const OPEN: Record<string, string> = { ')': '(', ']': '[' }
const CLOSE: Record<string, string> = { '(': ')', '[': ']' }
const isValue = (t: Token | undefined) => !!t && t.kind !== 'punct'
const isAccess = (t: Token | undefined) => !!t && (t.text === '.' || t.text === '?.')

/** Index of the bracket that pairs with the one at `at`, walking in `step` direction; the nearest end if unpaired. */
function pairOf(tokens: Token[], at: number, step: 1 | -1): number {
  const open = tokens[at].text
  const close = step === 1 ? CLOSE[open] : OPEN[open]
  let depth = 0
  for (let k = at; k >= 0 && k < tokens.length; k += step) {
    if (tokens[k].text === open) depth++
    else if (tokens[k].text === close && --depth === 0) return k
  }
  return step === 1 ? tokens.length - 1 : 0
}

/** The operand that ends just before the operator at `op`: a value with its property, call and index chain, or a group. */
function operandBefore(tokens: Token[], op: number): Token[] {
  let j = op - 1
  for (;;) {
    const t = tokens[j]
    if (!t) break
    if (t.text === '!' && j < op - 1) { j--; continue } // a non-null mark inside the chain: x!.y
    if (t.text === ')' || t.text === ']') {
      j = pairOf(tokens, j, -1) - 1
      const before = tokens[j]
      if (before && ((before.kind === 'word' && !KEYWORDS.has(before.text)) || before.text === ')' || before.text === ']' || before.text === '!')) continue // a call or index on what precedes
      if (isAccess(before)) { j--; continue } // x?.[k], x?.(y)
      break // a parenthesised group standing on its own
    }
    if (isValue(t)) {
      j--
      if (isAccess(tokens[j])) { j--; continue }
      break
    }
    break
  }
  return tokens.slice(j + 1, op)
}

/** The operand that starts just after the operator at `op`. */
function operandAfter(tokens: Token[], op: number): Token[] {
  let j = op + 1
  while (tokens[j] && (['!', '-', '+'].includes(tokens[j].text) || ['typeof', 'await', 'void'].includes(tokens[j].text))) j++
  const first = tokens[j]
  if (!first) return []
  if (first.text === '(' || first.text === '[') j = pairOf(tokens, j, 1) + 1
  else if (isValue(first)) j++
  else return tokens.slice(op + 1, j)
  for (;;) {
    const t = tokens[j]
    if (!t) break
    if (isAccess(t)) { j += tokens[j + 1] && (tokens[j + 1].text === '(' || tokens[j + 1].text === '[') ? 1 : 2; continue }
    if (t.text === '(' || t.text === '[') { j = pairOf(tokens, j, 1) + 1; continue }
    if (t.text === '!' && (isAccess(tokens[j + 1]) || tokens[j + 1]?.text === '[')) { j++; continue }
    break
  }
  return tokens.slice(op + 1, j)
}

/** The operand without the parentheses that wrap the whole of it. */
function unwrapped(operand: Token[]): Token[] {
  let o = operand
  while (o.length > 2 && o[0].text === '(' && pairOf(o, 0, 1) === o.length - 1) o = o.slice(1, -1)
  return o
}

/** A literal, or a sentinel that stands for "not configured": comparing against it reveals nothing about a secret's value. */
function isFixedValue(operand: Token[]): boolean {
  const o = unwrapped(operand)
  if (o.length !== 1) return false
  const [t] = o
  if (t.kind === 'string' || t.kind === 'number' || t.kind === 'regex') return true
  if (t.kind === 'template') return !t.text.includes('${')
  return t.kind === 'word' && (/^(?:null|undefined|true|false)$/.test(t.text) || /_OFF$/.test(t.text))
}

/** The parts of a template that are code: what sits inside its `${ }`. */
const interpolated = (template: string) => (template.match(/\$\{[^}]*\}/g) ?? []).join(' ')

function namesSecret(operand: Token[]): boolean {
  if (isFixedValue(operand)) return false
  return operand.some((t) =>
    (t.kind === 'word' && /secret/i.test(t.text)) ||
    (t.kind === 'string' && /secret/i.test(t.text)) || // a header or setting named inside the operand
    (t.kind === 'template' && /secret/i.test(interpolated(t.text))))
}

/** The source lines whose comparison has a secret-named operand on one side and something that is not a fixed value on the other. */
function plainSecretComparisons(source: string): string[] {
  const tokens = tokenize(source)
  const lines = source.split('\n')
  const found = new Set<number>()
  tokens.forEach((t, at) => {
    if (t.kind !== 'punct' || !COMPARE.has(t.text)) return
    const left = operandBefore(tokens, at)
    const right = operandAfter(tokens, at)
    if ((namesSecret(left) && !isFixedValue(right)) || (namesSecret(right) && !isFixedValue(left))) found.add(t.line)
  })
  return [...found].sort((a, b) => a - b).map((n) => lines[n - 1].trim())
}

describe('P1914 edge functions compare secrets through the shared helper', () => {
  const files = sourceFiles()

  it('finds the sources (a scan that finds nothing cannot pass)', () => {
    expect(files.length).toBeGreaterThan(100)
    for (const known of [
      '_shared/secret-matches.ts',
      'dispatch-event-emails/index.ts',
      'send-message-alerts/cron-auth.ts',
      'enqueue-transcription/index.ts',
      'send-agreement-emails/index.ts',
    ]) expect(files).toContain(known)
  })

  it('the matcher flags each plain comparison shape', () => {
    const flagged = [
      'const ok = authHeader === `Bearer ${CRON_SECRET}` || cronHeader === CRON_SECRET;',
      "if (!secret || req.headers.get('x-webhook-secret') !== secret) {",
      "const isInternal = INTERNAL_FN_SECRET !== '' && internalSecretHeader === INTERNAL_FN_SECRET;",
      "(req.headers.get('Authorization') === `Bearer ${cronSecret}` || req.headers.get('x-cron-secret') === cronSecret);",
      'if (given == d.secret) return true;',
      'return deps.cronSecret != header;',
      // a chained call on the header read; only the header's name says what it is
      "if (req.headers.get('x-hook-secret')?.trim() === expected) {",
      "if (req.headers.get('x-hook-secret')!.trim().toLowerCase() !== expected) {",
      // a parenthesised, defaulted operand
      "if ((req.headers.get('x-webhook-secret') ?? '') !== expected) return deny();",
      "if (((req.headers.get('x-webhook-secret') ?? '')).trim() !== expected) return deny();",
      'const ok = (given ?? fallback) === (WEBHOOK_SECRET ?? other);',
      // either operand order
      'return CRON_SECRET === header;',
      "if (expected === (req.headers.get('x-webhook-secret') ?? '').trim()) {",
      "if (expected !== req.headers.get('x-cron-secret')?.trim()) {",
      'if (`Bearer ${cronSecret}` === authHeader) {',
      // an index read, and operands on separate lines
      "if (headers['x-cron-secret'] === expected) {",
      "const ok =\n  req.headers.get('x-cron-secret')\n    === expected;",
      "if (\n  given ===\n  env.CRON_SECRET\n) {",
      // code after message text and comments is still read
      "log('header === secret'); if (given === CRON_SECRET) ok();",
      '/* was: a === b */ if (given === CRON_SECRET) ok();',
      'const re = /[\'"`]/; if (given === CRON_SECRET) ok();',
      'function f(v) { return /^[^\\s\'"]+$/.test(v); }\nconst ok = given === CRON_SECRET;',
      'const half = total / 2; const rate = half / n; if (given === CRON_SECRET) ok();',
    ]
    for (const src of flagged) expect(plainSecretComparisons(src), src).toHaveLength(1)
    // two comparisons on two lines are two findings
    expect(plainSecretComparisons('const a = x === CRON_SECRET;\nconst b = y !== CRON_SECRET;')).toHaveLength(2)
  })

  it('the matcher passes the allowed shapes, and never reads message text or a comment as code', () => {
    const allowed = [
      "if (d.internalSecret === INTERNAL_SECRET_OFF || d.internalSecret === '' || !safeEqual(header, d.internalSecret)) {",
      'stripe: STRIPE_SECRET_KEY === SECRET_OFF ? null : stripeApi(STRIPE_SECRET_KEY),',
      "if (!secretMatches(req.headers.get('x-cron-secret'), CRON_SECRET)) return json(401, { error: 'Unauthorized' });",
      "if (!secretMatches((req.headers.get('x-cron-secret') ?? '').trim(), CRON_SECRET)) return deny();",
      "if (typeof secret === 'string' && secret.length !== 0) return secret;",
      "if (mode === 'sweep') return await runSweepMode(req, json, 'chat-media', deps.cronSecret, ERR, () => sweep(deps));",
      // a configuration check against a literal, in either order and through a group
      "if ((Deno.env.get('CRON_SECRET') ?? '') === '') throw new Error('not configured');",
      "if ('' === (CRON_SECRET)) return unconfigured();",
      'if (CRON_SECRET === undefined || null === WEBHOOK_SECRET) return unconfigured();',
      'if (cronSecret !== ``) start();',
      // message text
      "console.error('refused: header === secret did not hold');",
      'throw new Error("CRON_SECRET !== header");',
      'console.log(`the secret check: given === CRON_SECRET is ${ok}`);',
      "const hint = { message: 'x-cron-secret !== expected', code: status === 401 ? 'denied' : 'other' };",
      // comments
      '// authHeader === `Bearer ${CRON_SECRET}` was the old form',
      'const n = 1; // header === CRON_SECRET was the old form',
      '/* given === CRON_SECRET */ const x = a === b;',
      '/**\n * if (given === CRON_SECRET) was the old check\n */\nconst y = a !== b;',
      // a regular expression that holds quote marks does not derail the reader
      'const re = /[\'"`]/g; const same = a === b; // given === CRON_SECRET',
      // a secret only passed along, next to an unrelated comparison
      "const r = kind === 'cron' ? run(deps.cronSecret) : other(mode === wanted);",
    ]
    for (const src of allowed) expect(plainSecretComparisons(src), src).toEqual([])
  })

  it('no source compares a secret-named value with a plain comparison', () => {
    const offenders = files.flatMap((file) =>
      plainSecretComparisons(fs.readFileSync(path.join(FUNCTIONS_DIR, file), 'utf8')).map((line) => `${file}: ${line}`),
    )
    expect(offenders).toEqual([])
  })

  it('a plain comparison added to the end of any real source is found (the reader has not lost its place in that file)', () => {
    // The control is built from each real file, not from a made-up one: a string, template or regular
    // expression the reader misjudged anywhere above would leave it reading code as text by the last line.
    const probe = '\nif (probeGiven === PROBE_SECRET) { /* never in a real file */ }\n'
    const blind = files.filter((file) => {
      const src = fs.readFileSync(path.join(FUNCTIONS_DIR, file), 'utf8')
      return plainSecretComparisons(src + probe).length !== plainSecretComparisons(src).length + 1
    })
    expect(blind).toEqual([])
  })

  it('the header gates that used a plain comparison now call the shared helper', () => {
    for (const file of [
      'dispatch-event-emails/index.ts',
      'send-message-alerts/cron-auth.ts',
      'enqueue-transcription/index.ts',
      'send-agreement-emails/index.ts',
    ]) {
      const src = fs.readFileSync(path.join(FUNCTIONS_DIR, file), 'utf8')
      expect(src, file).toMatch(/import \{ secretMatches \} from '\.\.\/_shared\/secret-matches\.ts'/)
      expect(src, file).toMatch(/\bsecretMatches\(/)
    }
  })
})
