/**
 * P1945 A5: finds translated words used as a value: compared, looked up, searched for or used as a key.
 *
 * Such code works in English and stops working in every other language, or right after a change of language, and no test
 * in English shows it. Nine of the first review's defects were of this kind.
 *
 * It follows a name to where it is declared (a local of the same function, a top-level one, an import) and there to the
 * words it is made of. It does not know types, so words handed on as a parameter or kept in state are not seen.
 */
import ts from 'typescript'
import { componentAround, isFn } from './analyse.mjs'

const MADE = new Set(['t', 'plural', 'select', 'selectOrdinal'])
/** Asks a list, a text or the page for exactly these words. */
const LOOKS_FOR = /^(includes|indexOf|lastIndexOf|startsWith|endsWith|has|get|querySelector|querySelectorAll|closest|matches|getItem|setItem|removeItem)$/
const KEEPS_WORDS = /^(trim|toLowerCase|toUpperCase|slice|replace|replaceAll)$/
const EMPTY = /^(''|""|``|null|undefined)$/

/** A word in the code, looked for in translated text. What a person typed may be: a search goes through what is on screen. */
const fixedWord = (a) => !!a && ts.isStringLiteralLike(a)

const bare = (e) => { while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression?.(e)) e = e.expression; return e }

export function usedAsValue(graph) {
  const findings = []

  /** Where a name comes from: its file and what it is set to. */
  function origin(rel, id) {
    for (let p = id.parent; p; p = p.parent) {
      if (isFn(p) && p.parameters.some((q) => q.name.getText().split(/\W+/).includes(id.text))) return null
      if (!ts.isBlock(p) || !p.parent || !isFn(p.parent) && !ts.isBlock(p.parent) && !ts.isIfStatement(p.parent)) continue
      for (const st of p.statements) {
        if (ts.isFunctionDeclaration(st) && st.name?.text === id.text) return { rel, node: st }
        if (!ts.isVariableStatement(st)) continue
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) { if (d.name.text === id.text) return d.initializer ? { rel, node: d.initializer } : null }
          else if (d.name.getText().split(/\W+/).includes(id.text)) return null
        }
      }
    }
    return top(rel, id.text)
  }
  function top(rel, name, hops = 0) {
    const m = graph.mods.get(rel)
    if (!m || hops > 6) return null
    if (m.decls.has(name)) return { rel, node: m.decls.get(name) }
    const from = m.imports.get(name)
    if (from) return from.file && from.name !== '*' ? top(from.file, from.name, hops + 1) : null
    for (const r of m.reexports) {
      const there = r.all ? top(r.file, name, hops + 1) : r.as === name ? top(r.file, r.name, hops + 1) : null
      if (there) return there
    }
    return null
  }

  const returned = (fn) => {
    if (!fn.body) return []
    if (!ts.isBlock(fn.body)) return [fn.body]
    const out = []
    const look = (n) => { if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); else if (!isFn(n)) ts.forEachChild(n, look) }
    ts.forEachChild(fn.body, look)
    return out
  }
  /** The entries called `name` of a table of words (`copyOf(() => ({ close: t`Close` }))`). */
  const entries = (node, name) => {
    const out = []
    const look = (n) => { if (ts.isPropertyAssignment(n) && n.name.getText().replace(/['"]/g, '') === name) out.push(n.initializer); ts.forEachChild(n, look) }
    look(node)
    return out
  }
  const callee = (e) => (ts.isCallExpression(e) ? e.expression.getText() : '')

  /** True when the expression gives words a reader sees. */
  function says(rel, raw, depth = 0) {
    if (!raw || depth > 8) return false
    const e = bare(raw)
    if (ts.isTaggedTemplateExpression(e)) return e.tag.getText() === 't'
    if (ts.isTemplateExpression(e)) return e.templateSpans.some((s) => says(rel, s.expression, depth + 1))
    if (ts.isConditionalExpression(e)) return says(rel, e.whenTrue, depth + 1) || says(rel, e.whenFalse, depth + 1)
    if (ts.isBinaryExpression(e)) return /^(\|\||\?\?|\+)$/.test(e.operatorToken.getText()) && (says(rel, e.left, depth + 1) || says(rel, e.right, depth + 1))
    if (ts.isIdentifier(e)) {
      const o = origin(rel, e)
      return !!o && !isFn(o.node) && says(o.rel, o.node, depth + 1)
    }
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const base = bare(e.expression)
      const o = ts.isIdentifier(base) ? origin(rel, base) : null
      if (!o || isFn(o.node)) return false
      const table = callee(o.node) === 'copyOf' ? o.node.arguments[0] : bare(o.node)
      if (ts.isPropertyAccessExpression(e)) return entries(table, e.name.text).some((x) => says(o.rel, x, depth + 1))
      const object = isFn(table) ? returned(table).map(bare)[0] : table
      return !!object && ts.isObjectLiteralExpression(object) && object.properties.some((q) => ts.isPropertyAssignment(q) && says(o.rel, q.initializer, depth + 1))
    }
    if (ts.isCallExpression(e)) {
      if (MADE.has(callee(e))) return true
      if (callee(e) === 'follow') return !!e.arguments[0] && isFn(e.arguments[0]) && returned(e.arguments[0]).some((x) => says(rel, x, depth + 1))
      const f = e.expression
      if (ts.isPropertyAccessExpression(f) && KEEPS_WORDS.test(f.name.text)) return says(rel, f.expression, depth + 1)
      const o = ts.isIdentifier(f) ? origin(rel, f) : null
      return !!o && isFn(o.node) && !componentAround(o.node.body ?? o.node) && returned(o.node).some((x) => says(o.rel, x, depth + 1))
    }
    return false
  }

  for (const [rel, { sf }] of graph.mods) {
    const add = (node, how) => findings.push({ file: rel, node, text: `${how}: ${node.getText(sf).replace(/\s+/g, ' ').slice(0, 120)}` })
    const visit = (n) => {
      if (ts.isBinaryExpression(n) && /^[!=]==?$/.test(n.operatorToken.getText(sf)) && ![n.left, n.right].some((x) => EMPTY.test(x.getText(sf))) && (says(rel, n.left) || says(rel, n.right))) add(n, 'compared')
      else if (ts.isCaseClause(n) && says(rel, n.expression)) add(n.expression, 'a case')
      else if (ts.isElementAccessExpression(n) && says(rel, n.argumentExpression)) add(n, 'a key')
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && LOOKS_FOR.test(n.expression.name.text) && (n.arguments.some((a) => says(rel, a)) || fixedWord(n.arguments[0]) && says(rel, n.expression.expression))) add(n, 'looked for')
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
  return findings
}
