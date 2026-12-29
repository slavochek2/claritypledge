#!/usr/bin/env node
/**
 * P1945 A2: puts the plain cases into the translation system, without a model.
 *
 *   node scripts/i18n/wrap.mjs <file or folder>...            wraps, then lists what is left with the reason
 *   node scripts/i18n/wrap.mjs --dry <file or folder>...      lists only
 *   node scripts/i18n/wrap.mjs --follow <file or folder>...   only adds the missing useLanguage() calls
 *
 * Wrapped: text between tags (<Trans>), words in attributes, conditions, calls and returns (t`...`), and module-level
 * objects and lists of words (copyOf), and the language of dates and numbers (uiLocale). Left alone, with a reason: anything where wrapping could change what the program
 * does or cut a sentence in pieces. The English on screen is never changed.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { analyse, analyseFile, isFn, listFiles, parse, runsAtImport } from './analyse.mjs'
import { reachable } from './reach.mjs'

const root = process.cwd()
const K = ts.SyntaxKind
const letters = (s) => /\p{L}{2}/u.test(s.replace(/&[a-z]+;/g, ''))

const INLINE = new Set(['b', 'strong', 'em', 'i', 'u', 'span', 'a', 'code', 'br', 'mark', 'small', 'sup', 'sub', 'q', 'Link', 'NavLink'])
/** Their children must be a string, not an element. */
const STRING_ONLY = new Set(['option', 'title', 'textarea', 'Helmet'])
const tagOf = (n) => (ts.isJsxElement(n) ? n.openingElement.tagName : ts.isJsxSelfClosingElement(n) ? n.tagName : null)?.getText()

const holdsStrings = (n) => {
  let hit = false
  const look = (c) => { if ((ts.isStringLiteralLike(c) || ts.isTemplateExpression(c)) && /\p{L}/u.test(c.getText())) hit = true; if (!hit) ts.forEachChild(c, look) }
  look(n)
  return hit
}
const holdsJsx = (n) => { let hit = false; const look = (c) => { if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c) || ts.isJsxFragment(c)) hit = true; if (!hit) ts.forEachChild(c, look) }; look(n); return hit }

/** A value that can stand inside a sentence: a name, a field, a call without words of its own. */
function isValue(e) {
  if (ts.isIdentifier(e)) return !/^(children|icon|\w*(Icon|Node|Element|Slot))$/.test(e.text)
  if (ts.isPropertyAccessExpression(e) || ts.isNonNullExpression(e) || ts.isElementAccessExpression(e)) return !holdsJsx(e) && !/\.(children|icon|\w*Icon)$/.test(e.getText())
  if (ts.isCallExpression(e)) return !holdsJsx(e) && !holdsStrings(e) && !/(^|\.)(render\w*|map)$/.test(e.expression.getText())
  if (ts.isNumericLiteral(e)) return true
  if (ts.isBinaryExpression(e)) return [K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken].includes(e.operatorToken.kind) && !holdsStrings(e) && !holdsJsx(e)
  return false
}

/** 'text' has letters, 'space' is blank or punctuation, 'value', 'element', 'choice' is a condition with words, 'other'. */
function childKind(c) {
  if (ts.isJsxText(c)) return letters(c.text) ? 'text' : 'space'
  if (ts.isJsxExpression(c)) {
    if (!c.expression) return 'other' // a comment
    if (ts.isStringLiteralLike(c.expression)) return letters(c.expression.text) ? 'text' : 'space'
    if (isValue(c.expression)) return 'value'
    if (holdsJsx(c.expression)) return 'other'
    return holdsStrings(c.expression) ? 'choice' : 'other'
  }
  const tag = tagOf(c)
  if (tag && INLINE.has(tag)) {
    if (ts.isJsxSelfClosingElement(c)) return tag === 'br' ? 'element' : 'other'
    const kids = c.children.map(childKind)
    if (kids.includes('choice')) return 'choice'
    return kids.length && kids.every((k) => k !== 'other') && kids.some((k) => k === 'text' || k === 'value') ? 'element' : 'other'
  }
  return 'other'
}

const quote = (s) => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/\u00a0/g, '\\u00a0').replace(/\n/g, '\\n')
/** `{` starts a placeholder in a message, and a quote mark right before one switches it off. */
const breaksMessage = (s) => /[{}]/.test(s)

export function wrapFile(rel, code) {
  const sf = parse(rel, code)
  const all = analyseFile(rel, code, sf)
  const findings = all.filter((f) => f.kind === 'text')
  if (!all.some((f) => f.kind === 'text' || f.kind === 'locale')) return { code, left: [] }
  const left = []
  const edits = [] // { pos, end, text }
  const need = new Set()
  const leave = (f, why) => left.push({ file: rel, line: f.line, text: f.text, why })
  const handled = new Set()

  // Words this file also compares, or uses as a type or a key: the string is a value of the program.
  const compared = new Set()
  const collect = (n) => {
    if (ts.isStringLiteralLike(n)) {
      const p = n.parent
      if ((ts.isBinaryExpression(p) && [K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) || ts.isCaseClause(p) || ts.isLiteralTypeNode(p) ||
        (ts.isPropertyAssignment(p) && p.name === n) || (ts.isCallExpression(p) && /\.(includes|has|indexOf|startsWith|endsWith)$/.test(p.expression.getText()) && p.arguments[0] === n)) compared.add(n.text)
    }
    ts.forEachChild(n, collect)
  }
  collect(sf)

  // A `t` of the file's own around the place would be called instead of the translating one.
  const hasOwnT = (node) => {
    let hit = false
    const names = (n) => { if (ts.isIdentifier(n)) { if (n.text === 't') hit = true } else if (n.elements) n.elements.forEach((e) => e.name && names(e.name)) }
    for (let p = node.parent; p && !hit; p = p.parent) {
      if (isFn(p)) p.parameters.forEach((q) => names(q.name))
      else if (ts.isBlock(p) || ts.isSourceFile(p)) p.statements.forEach((s) => { if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach((d) => names(d.name)); if (ts.isFunctionDeclaration(s) && s.name) names(s.name) })
      else if (ts.isForOfStatement(p) && ts.isVariableDeclarationList(p.initializer)) p.initializer.declarations.forEach((d) => names(d.name))
    }
    return hit
  }

  // ---- text between tags: whole sentences, with the values and the inline tags inside them
  const parents = new Set(findings.filter((f) => f.where === 'jsx').map((f) => f.node.parent))
  for (const p of parents) {
    const mine = findings.filter((f) => f.where === 'jsx' && f.node.parent === p)
    if (mine.some((f) => handled.has(f))) continue
    // Inside an inline tag of a sentence that is wrapped from above: that parent takes it.
    if (ts.isJsxElement(p) && INLINE.has(tagOf(p)) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent)) && childKind(p) === 'element' && p.parent.children.some((c) => c !== p && childKind(c) === 'text')) continue
    const kinds = p.children.map(childKind)
    // `item{s}`: a word completed by a value.
    if (p.children.some((c, i) => kinds[i] === 'text' && ts.isJsxText(c) && ((kinds[i + 1] === 'value' && /\p{L}$/u.test(c.text)) || (kinds[i - 1] === 'value' && /^s\b/.test(c.text))))) { mine.forEach((f) => { handled.add(f); leave(f, 'a word is completed by a value (an ending chosen in code): write it as one message, with <Plural> where it counts') }); continue }
    if (kinds.includes('choice')) { mine.forEach((f) => { handled.add(f); leave(f, 'the sentence has a condition with words in it (a plural, or two wordings): write it as one message') }); continue }
    const tag = ts.isJsxElement(p) ? tagOf(p) : null
    let run = []
    // A bracket, a quote mark, a full stop or a one-letter word (`I, {name}`) at the edge is part of the sentence; a
    // separator between two texts (·, •, →, +) is not.
    const belongs = (i, edge) => ts.isJsxText(p.children[i]) && edge.test(p.children[i].text.replace(/&(apos|rsquo|rdquo|quot);/g, '”').replace(/&(lsquo|ldquo);/g, '“').trim())
    const flush = () => {
      while (run.length && kinds[run[0]] === 'space' && !belongs(run[0], /[([“‘"]$|(^|\s)\p{L}[,\s]*$/u)) run.shift()
      while (run.length && kinds[run[run.length - 1]] === 'space' && !belongs(run[run.length - 1], /^([.,;:!?…)\]”’"']|\/\d)/)) run.pop()
      if (run.some((i) => kinds[i] === 'text')) wrapRun(p, run.map((i) => p.children[i]), tag, mine)
      run = []
    }
    p.children.forEach((_c, i) => { if (kinds[i] === 'other') flush(); else run.push(i) })
    flush()
  }

  function wrapRun(parent, nodes, tag, mine) {
    const first = nodes[0]; const last = nodes[nodes.length - 1]
    // JSX drops the blank edges of a text that touch a line break and keeps the others: leave both outside the message.
    const start = ts.isJsxText(first) ? first.pos + (/^\s*/.exec(first.text)[0].length) : first.pos
    const end = ts.isJsxText(last) ? last.end - (/\s*$/.exec(last.text)[0].length) : last.end
    const inside = findings.filter((f) => f.where === 'jsx' && f.node.pos >= first.pos && f.node.end <= last.end)
    inside.forEach((f) => handled.add(f))
    const body = code.slice(start, end)
    if (nodes.some((n) => ts.isJsxText(n) && breaksMessage(n.text))) return mine.forEach((f) => leave(f, 'has a curly bracket'))
    if (tag && STRING_ONLY.has(tag)) {
      if (nodes.length === 1 && ts.isJsxText(first) && !/&[a-z]+;/.test(body) && !hasOwnT(first)) {
        edits.push({ pos: start, end, text: `{t\`${quote(body.replace(/\s*\n\s*/g, ' '))}\`}` }); need.add('t')
      } else mine.forEach((f) => leave(f, `<${tag}> takes only a string: use t`))
      return
    }
    edits.push({ pos: start, end: start, text: '<Trans>', open: true }, { pos: end, end, text: '</Trans>', close: true })
    need.add('Trans')
    // Words in braces inside the run ({'...'}) become part of the message by themselves.
    findings.filter((f) => f.where === 'string' && nodes.some((n) => ts.isJsxExpression(n) && n.expression === f.node)).forEach((f) => handled.add(f))
  }

  // ---- words in strings
  const moduleInits = new Map() // initializer -> findings in it
  const initOf = (node) => {
    for (let p = node; p; p = p.parent) if (ts.isVariableDeclaration(p.parent ?? p) && p.parent.initializer === p && ts.isSourceFile(p.parent.parent.parent.parent)) return p
    return null
  }
  const literalRoot = (e) => { while (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression; return e }

  for (const f of findings) {
    if (handled.has(f) || f.where === 'jsx') continue
    handled.add(f)
    const n = f.node
    if (f.where === 'nested') { leave(f, 'words inside a placeholder of another message: write the whole sentence as one message'); continue }
    const isTpl = ts.isTemplateExpression(n)
    if (!isTpl && compared.has(n.text)) { leave(f, 'the same string is also compared, or is a key or a type here: keep the value, translate a separate label'); continue }
    if (hasOwnT(n)) { leave(f, 'another `t` is in scope here: rename that one'); continue }
    if (ts.isPropertyAssignment(n.parent) && n.parent.name === n) { leave(f, 'is a key'); continue }
    if (isTpl) {
      if (n.templateSpans.some((s) => holdsStrings(s.expression) || holdsJsx(s.expression) || ts.isConditionalExpression(s.expression))) { leave(f, 'a placeholder chooses between words (a plural, or two wordings): write the whole sentence as one message'); continue }
      const parts = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)]
      if (parts.some((x, i) => (i < parts.length - 1 && /\p{L}$/u.test(x)) || (i > 0 && /^\p{Ll}{1,2}\b/u.test(x) && !/^(m|h|d|w|mo|s|x|px|y)\b/.test(x)))) { leave(f, 'a word is completed by a placeholder (an ending chosen in code): write the whole sentence as one message, with plural() where it counts'); continue }
      if (parts.some(breaksMessage)) { leave(f, 'has a curly bracket'); continue }
      if (parts.some((x, i) => i < parts.length - 1 && x.endsWith("'"))) { leave(f, "an apostrophe right before a placeholder switches the placeholder off: use ’ or ‘ only if the founder agrees, else put the value and its quote marks in one placeholder"); continue }
    } else if (breaksMessage(n.text)) { leave(f, 'has a curly bracket'); continue }
    if (ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === K.PlusToken) { leave(f, 'a sentence put together with +: write it as one message'); continue }
    if (ts.isArrayLiteralExpression(n.parent) && ts.isPropertyAccessExpression(n.parent.parent) && n.parent.parent.name.text === 'join') { leave(f, 'a list joined into a sentence: write it as one message'); continue }

    if (runsAtImport(n, sf)) {
      const init = initOf(n)
      const lit = init && literalRoot(init)
      // `const X = 'words'` on its own: a `let` that is set again on a change, so every use of X stays as it is.
      const decl = init?.parent
      const exported = decl?.parent.parent.modifiers?.some((m) => m.kind === K.ExportKeyword)
      if (lit === n && ts.isIdentifier(decl.name) && !decl.type && decl.parent.declarations.length === 1 && !(exported && rel.endsWith('.tsx'))) {
        const name = decl.name.text
        const kw = decl.parent.getStart(sf)
        edits.push({ pos: kw, end: kw + 'const'.length, text: 'let' })
        edits.push({ pos: init.getStart(sf), end: init.getEnd(), text: `follow(() => ${isTpl ? `t${n.getText(sf)}` : `t\`${quote(n.text)}\``}, (words) => { ${name} = words; })` })
        need.add('t'); need.add('follow')
        continue
      }
      if (!lit || !(ts.isObjectLiteralExpression(lit) || ts.isArrayLiteralExpression(lit))) { leave(f, 'read once at import: make it a function, or part of a copyOf object'); continue }
      moduleInits.set(init, true)
    }
    const text = isTpl ? `t${n.getText(sf)}` : `t\`${quote(n.text)}\``
    const inAttr = ts.isJsxAttribute(n.parent)
    edits.push({ pos: n.getStart(sf), end: n.getEnd(), text: inAttr ? `{${text}}` : text })
    need.add('t')
  }
  // ---- dates, times and numbers
  for (const f of all.filter((x) => x.kind === 'locale')) {
    const n = f.node
    if (ts.isCallExpression(n)) { // no language given: the device's
      const a = n.arguments[0]
      if (a) edits.push({ pos: a.getStart(sf), end: a.getEnd(), text: "uiLocale('device')" })
      else edits.push({ pos: n.getEnd() - 1, end: n.getEnd() - 1, text: "uiLocale('device')" })
      need.add('uiLocale')
      continue
    }
    // An offset, or a time zone only being tried out: a program reads it.
    const machine = ts.isNewExpression(n.parent) && (/timeZoneName: 'shortOffset'/.test(n.parent.getText(sf)) || ts.isExpressionStatement(n.parent.parent))
    if (!machine && runsAtImport(n, sf)) { leave(f, 'a date format made once at import: make it where it is used'); continue }
    edits.push({ pos: n.getStart(sf), end: n.getEnd(), text: machine ? 'MACHINE_LOCALE' : n.text === 'en-GB' ? "uiLocale('en-GB')" : 'uiLocale()' })
    need.add(machine ? 'MACHINE_LOCALE' : 'uiLocale')
  }

  for (const init of moduleInits.keys()) {
    const s = init.getStart(sf)
    edits.push({ pos: s, end: s, text: 'copyOf(() => (', open: true }, { pos: init.getEnd(), end: init.getEnd(), text: '))', close: true })
    need.add('copyOf')
  }

  if (!edits.length) return { code, left }
  let out = apply(code, edits)
  if (need.has('t')) out = addImport(rel, out, 't', '@lingui/core/macro')
  if (need.has('Trans')) out = addImport(rel, out, 'Trans', '@lingui/react/macro')
  for (const helper of ['copyOf', 'follow']) if (need.has(helper)) out = addImport(rel, out, helper, '@/i18n/copy')
  for (const helper of ['uiLocale', 'MACHINE_LOCALE']) if (need.has(helper)) out = addImport(rel, out, helper, '@/i18n/format')
  return { code: out, left }
}

function apply(code, edits) {
  const order = (e) => (e.close ? 0 : e.open ? 1 : 2) // at one place: close what ends, open what starts, then replace
  const sorted = [...edits].sort((a, b) => a.pos - b.pos || order(a) - order(b))
  let out = ''; let at = 0
  for (const e of sorted) {
    if (e.pos < at) throw new Error(`overlapping edits at ${e.pos}: ${e.text}`)
    out += code.slice(at, e.pos) + e.text
    at = e.end
  }
  return out + code.slice(at)
}

export function addImport(rel, code, name, from) {
  const sf = parse(rel, code)
  const imports = sf.statements.filter(ts.isImportDeclaration)
  const same = imports.find((i) => i.moduleSpecifier.text === from && i.importClause?.namedBindings && ts.isNamedImports(i.importClause.namedBindings) && !i.importClause.isTypeOnly)
  if (same) {
    const els = same.importClause.namedBindings.elements
    if (els.some((e) => e.name.text === name)) return code
    const end = els[els.length - 1].getEnd()
    return `${code.slice(0, end)}, ${name}${code.slice(end)}`
  }
  const q = imports[0]?.moduleSpecifier.getText(sf)[0] ?? "'"
  const line = `import { ${name} } from ${q}${from}${q};\n`
  // After the file's own header comment: before the first import, or before the first statement.
  const first = imports[0] ?? sf.statements[0]
  const pos = first.getStart(sf)
  return code.slice(0, pos) + line + code.slice(pos)
}

/** Adds useLanguage() at the top of each component that shows words and does not follow the language yet. */
export function followFiles(rels) {
  const { findings, codes } = analyse(root, new Set(rels))
  const byFile = Map.groupBy(findings.filter((f) => f.kind === 'subscribe'), (f) => f.file)
  for (const [rel, list] of byFile) {
    const code = codes.get(rel)
    const edits = []
    for (const f of list) {
      const body = f.node.body
      if (!ts.isBlock(body)) {
        // `const X = () => <div/>` gets a body.
        const e = body
        edits.push({ pos: e.getStart(), end: e.getStart(), text: '{\n  useLanguage();\n  return ', open: true }, { pos: e.getEnd(), end: e.getEnd(), text: ';\n}', close: true })
        continue
      }
      const firstStatement = body.statements[0]
      const pos = body.getStart() + 1
      const indent = firstStatement ? (/(^|\n)([ \t]*)$/.exec(code.slice(0, firstStatement.getStart()))?.[2] ?? '  ') : '  '
      edits.push({ pos, end: pos, text: `\n${indent}useLanguage();` })
    }
    writeFileSync(path.join(root, rel), addImport(rel, apply(code, edits), 'useLanguage', '@/i18n/use-language'))
  }
  return byFile.size
}

function targets(args) {
  return listAll().filter((f) => args.some((a) => { const r = path.relative(root, path.resolve(a)); return f === r || f.startsWith(`${r}/`) }))
}
const listAll = () => { const live = reachable(root); return listFiles(root).filter((f) => live.has(f)) }

// Real paths: through a symlink the two differ, and the command would do nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2)
  const flag = (n) => args.includes(n)
  const rels = targets(args.filter((a) => !a.startsWith('--')))
  if (!rels.length) { console.error('no files that production reaches under: ' + args.join(' ')); process.exit(1) }
  const left = []
  let wrapped = 0
  if (!flag('--follow')) {
    for (const rel of rels) {
      const code = readFileSync(path.join(root, rel), 'utf8')
      const before = analyseFile(rel, code).filter((f) => f.kind === 'text').length
      const r = wrapFile(rel, code)
      wrapped += before - r.left.length
      left.push(...r.left)
      if (!flag('--dry') && r.code !== code) writeFileSync(path.join(root, rel), r.code)
    }
  }
  if (!flag('--dry')) followFiles(rels)
  for (const l of left) console.log(`${l.file}:${l.line}  ${l.why}\n    ${l.text}`)
  console.log(`\n${rels.length} files: ${wrapped} texts ${flag('--dry') ? 'can be ' : ''}wrapped, ${left.length} left to write by hand`)
}
