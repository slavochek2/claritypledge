#!/usr/bin/env node
/**
 * P1945: finds code words that end up on the screen, in every language, as English: `<Trans>Loading {kind}</Trans>` where
 * `kind` is 'point' | 'story'. check.mjs reads one file at a time and cannot see these; this asks the TypeScript checker, which
 * takes about 20 seconds, so it is run before a translation round and not at each commit.
 *
 *   node scripts/i18n/code-words.mjs
 *
 * Exit 0: nothing found. Exit 1: findings. A line with `i18n-ignore: <reason>` on it or above it is excused.
 */
import path from 'node:path'
import ts from 'typescript'
import { listFiles } from './analyse.mjs'
import { reachable } from './reach.mjs'

const root = process.cwd()
const live = reachable(root)
const config = ts.parseJsonConfigFileContent(ts.readConfigFile('tsconfig.app.json', ts.sys.readFile).config, ts.sys, root)
const program = ts.createProgram(config.fileNames, config.options)
const checker = program.getTypeChecker()
const files = listFiles(root).filter((f) => live.has(f)).map((f) => program.getSourceFile(path.join(root, f))).filter(Boolean)
if (files.length < 200) throw new Error(`only ${files.length} files read`)

const SHOWN_ATTRS = /^(aria-label|title|alt|placeholder|label)$/
const isWord = (s) => /\p{L}{2}/u.test(s) && !/^[#/]|[{}]/.test(s) && !/^\S+[.@]\S+$/.test(s) // not a class, a path, a style sheet, an address
const findings = new Set()

function add(sf, node, words, how) {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
  const lines = sf.text.split('\n')
  if ([lines[line], lines[line - 1]].some((l) => /i18n-ignore:\s*\S+/.test(l ?? ''))) return
  findings.add(`  ${path.relative(root, sf.fileName)}:${line + 1}  ${how}: ${words.slice(0, 6).join(' | ').slice(0, 100)}`)
}
const each = (visit) => { for (const sf of files) { const go = (n) => { visit(n, sf); ts.forEachChild(n, go) }; go(sf) } }

/** The fixed strings a value can be, by its type. */
function fixedWords(expr) {
  const type = checker.getTypeAtLocation(expr)
  return (type.isUnion() ? type.types : [type]).filter((t) => t.isStringLiteral()).map((t) => t.value).filter(isWord)
}
/** The strings written at this place: 'a', or both sides of a choice. */
const written = (e) => (ts.isStringLiteralLike(e) ? [e.text] : ts.isConditionalExpression(e) ? [...written(e.whenTrue), ...written(e.whenFalse)]
  : ts.isParenthesizedExpression(e) || (ts.isJsxExpression(e) && e.expression) ? written(e.expression) : []).filter(isWord)

// 1. A value drawn as it stands whose type is a set of fixed strings, and the props and parameters that are drawn as they stand.
const drawn = new Set()
function shown(expr, sf) {
  if (ts.isStringLiteralLike(expr) || ts.isConditionalExpression(expr) || ts.isBinaryExpression(expr)) return // check.mjs reads these
  const words = fixedWords(expr)
  if (words.length) add(sf, expr, words, `{${expr.getText(sf)}} is a code word`)
  if (!ts.isIdentifier(expr) && !ts.isPropertyAccessExpression(expr)) return
  const decl = checker.getSymbolAtLocation(expr)?.declarations?.[0]
  if (!decl) return
  if (ts.isParameter(decl) || ts.isPropertySignature(decl)) drawn.add(decl)
  else if (ts.isBindingElement(decl)) for (const d of checker.getTypeAtLocation(decl.parent).getProperty((decl.propertyName ?? decl.name).getText())?.declarations ?? []) drawn.add(d)
}
each((n, sf) => {
  if (ts.isTaggedTemplateExpression(n) && /^(t|msg)$/.test(n.tag.getText(sf)) && ts.isTemplateExpression(n.template)) for (const s of n.template.templateSpans) shown(s.expression, sf)
  if (ts.isJsxExpression(n) && n.expression) {
    if (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent)) shown(n.expression, sf)
    else if (ts.isJsxAttribute(n.parent) && SHOWN_ATTRS.test(n.parent.name.getText(sf))) shown(n.expression, sf)
  }
})

// 2. An English string handed to one of those props, parameters or fields. (A set of fixed strings is already reported in 1.)
const isDrawn = (symbol) => !!symbol?.declarations?.some((d) => drawn.has(d) && !checker.getTypeAtLocation(d).isUnion())
each((n, sf) => {
  if (ts.isJsxAttribute(n) && n.initializer && written(n.initializer).length) {
    const element = n.parent.parent
    const props = checker.getResolvedSignature(element)?.parameters[0]
    if (props && isDrawn(checker.getTypeOfSymbolAtLocation(props, element).getProperty(n.name.getText(sf)))) add(sf, n, written(n.initializer), `${n.name.getText(sf)} is shown`)
  }
  if (ts.isCallExpression(n) && n.arguments.some((a) => written(a).length)) {
    const params = checker.getResolvedSignature(n)?.parameters ?? []
    n.arguments.forEach((a, i) => { if (written(a).length && isDrawn(params[i])) add(sf, a, written(a), `${n.expression.getText(sf)}() shows it`) })
  }
  if (ts.isPropertyAssignment(n) && written(n.initializer).length) {
    const field = checker.getContextualType(n.parent)?.getProperty(n.name.getText(sf))
    if (isDrawn(field)) add(sf, n, written(n.initializer), `${n.name.getText(sf)} is shown`)
  }
})

if (findings.size) console.log([...findings].sort().join('\n'))
console.log(`\ncode words: ${files.length} files, ${findings.size} finding${findings.size === 1 ? '' : 's'}`)
process.exit(findings.size ? 1 : 0)
