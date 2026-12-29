/**
 * P1945: which files of src/ a production build can show. Follows imports from the entry, except names used only behind
 * `import.meta.env.DEV &&` (the prototype routes), so a page is in scope because production reaches it, not because of
 * its folder.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const EXT = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
const isDev = (e) => /import\.meta\.env\.DEV\b/.test(e.getText())

export function reachable(root, entries = ['src/main.tsx']) {
  const resolve = (from, spec) => {
    const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? path.posix.join(path.posix.dirname(from), spec) : null
    if (!base) return null
    for (const e of EXT) if (/\.tsx?$/.test(base + e) && existsSync(path.join(root, base + e))) return base + e
    return null
  }
  const seen = new Set()
  const queue = [...entries]
  while (queue.length) {
    const rel = queue.pop()
    if (seen.has(rel)) continue
    seen.add(rel)
    const code = readFileSync(path.join(root, rel), 'utf8')
    const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    // Names read outside DEV-only code, by the top-level declaration that reads them.
    const reads = new Map()
    const specs = new Map() // declaration -> import() targets inside it
    const isDevOnly = code.includes('import.meta.env.DEV')
    const scan = (owner, n) => {
      if (isDevOnly && ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && isDev(n.left)) return
      if (isDevOnly && ts.isIfStatement(n) && isDev(n.expression) && !/!import\.meta\.env\.DEV/.test(n.expression.getText())) { if (n.elseStatement) scan(owner, n.elseStatement); return }
      if (ts.isImportTypeNode(n)) return
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) specs.get(owner).add(n.arguments[0].text)
      if (ts.isIdentifier(n)) reads.get(owner).add(n.text)
      ts.forEachChild(n, (c) => scan(owner, c))
    }
    const own = (name, node) => { reads.set(name, reads.get(name) ?? new Set()); specs.set(name, specs.get(name) ?? new Set()); scan(name, node) }
    const imports = []
    const roots = new Set(['*'])
    reads.set('*', new Set()); specs.set('*', new Set())
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st)) {
        if (st.importClause?.isTypeOnly) continue
        const b = st.importClause?.namedBindings
        const names = [st.importClause?.name?.text, ...(b ? (ts.isNamedImports(b) ? b.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : [b.name.text]) : [])].filter(Boolean)
        if (!st.importClause || names.length) imports.push({ names, spec: st.moduleSpecifier.text })
      } else if (ts.isExportDeclaration(st)) {
        if (st.moduleSpecifier && !st.isTypeOnly) imports.push({ names: [], spec: st.moduleSpecifier.text })
      } else if (ts.isVariableStatement(st)) {
        const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        for (const d of st.declarationList.declarations) { const name = d.name.getText(); own(name, d); if (exported) roots.add(name) }
      } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) {
        own(st.name.text, st)
        if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) roots.add(st.name.text)
      } else if (!ts.isInterfaceDeclaration(st) && !ts.isTypeAliasDeclaration(st)) scan('*', st)
    }
    const live = new Set()
    const stack = [...roots]
    const used = new Set()
    while (stack.length) {
      const name = stack.pop()
      if (live.has(name)) continue
      live.add(name)
      for (const u of reads.get(name) ?? []) { used.add(u); if (reads.has(u)) stack.push(u) }
      for (const s of specs.get(name) ?? []) { const f = resolve(rel, s); if (f) queue.push(f) }
    }
    for (const { names, spec } of imports) if (!names.length || names.some((n) => used.has(n))) { const f = resolve(rel, spec); if (f) queue.push(f) }
  }
  return seen
}
