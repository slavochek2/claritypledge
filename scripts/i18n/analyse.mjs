/**
 * P1945: finds the words people read in src/, and whether each follows the language.
 *
 * One analyser for the wrapping tool (wrap.mjs) and the commit check (check.mjs), so what one leaves the other reports.
 * Kinds of finding:
 *   text        words shown to people that are not translated
 *   locale      a literal 'en-US' / 'en-GB' given to a date or number formatter
 *   frozen      translated words read once, at import, so they stay in the first language (use copyOf)
 *   subscribe   a component that shows translated words made by `t` and does not call useLanguage()
 *   selector    an element looked up by its words, which are other words in another language
 *   memo        a useMemo that makes translated words without the language in its dependencies
 * A line can be excused with `i18n-ignore: <reason>` in a comment on it or on the line above.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { usedAsValue } from './compared.mjs'

const K = ts.SyntaxKind

// ---------------------------------------------------------------- which files

/** Left in English on purpose, or never shown to people. Prefixes end with '/'. */
export const EXCLUDED = [
  'src/tests/', 'src/dev/', 'src/locales/', 'src/i18n/', 'src/pwa/',
  'src/app/content/pledge-version.ts', // version metadata, not shown
  'src/app/types/', 'src/types/',
]
/** Stand-in data for development; production reads the real services. */
const MOCK = /(^|\/)(mock-[\w-]+|[\w-]+-mock)\.tsx?$|\/_archive\//
/** The one part of the prototype folder that is live in production. */
const TREE = 'src/app/tree/'
const TREE_LIVE = ['src/app/tree/meeting-types/']

export function isInScope(rel) {
  if (!/^src\/.*\.tsx?$/.test(rel) || /\.d\.ts$|\.(test|spec)\.tsx?$|-og\.ts$/.test(rel) || MOCK.test(rel)) return false
  if (EXCLUDED.some((e) => (e.endsWith('/') ? rel.startsWith(e) : rel === e))) return false
  return !rel.startsWith(TREE) || TREE_LIVE.some((d) => rel.startsWith(d))
}

export function listFiles(root) {
  const out = []
  const walk = (dir) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`
      if (e.isDirectory()) walk(rel)
      else if (isInScope(rel)) out.push(rel)
    }
  }
  walk('src')
  return out.sort()
}

export function parse(rel, code) {
  return ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}

// ---------------------------------------------------------------- is a string words?

const CLASS_WORDS = new Set(('flex grid block inline hidden relative absolute fixed sticky static truncate italic underline uppercase lowercase capitalize ' +
  'border rounded shadow ring outline transition group peer container prose isolate contents table grow shrink visible invisible antialiased ' +
  'resize blur filter transform ease-in ease-out sr-only not-sr-only inset contain cover').split(' '))

function isClassToken(tok) {
  if (CLASS_WORDS.has(tok)) return true
  if (tok.endsWith(':')) return false // 'declined:' is a word; in a class something follows the colon
  if (/^[!-]?[a-z0-9!@*&[\]().%/_:>~#=,'"+<-]+$/i.test(tok) && /[-:[\]]/.test(tok)) return !/^[a-z]+-[a-z]+$/.test(tok) || /^(items|justify|text|font|bg|border|flex|grid|gap|min|max|object|overflow|whitespace|break|cursor|pointer|select|align|self|place|content|snap|touch|scroll|animate|rounded|shadow|ring|leading|tracking|inline|table|list|space|divide|opacity|z|w|h|p|m|px|py|mx|my|mt|mb|ml|mr|pt|pb|pl|pr|top|left|right|bottom|inset|sr|size|col|row|order|origin|duration|delay|ease|will|fill|stroke|tabular|underline|decoration|outline|dark|hover|focus|group|peer|not|last|first|odd|even|disabled|data|aria|motion|print|sm|md|lg|xl)-/.test(tok)
  return false
}

const isClassList = (s) => {
  const toks = s.trim().split(/\s+/).filter((t) => t !== '0') // '0' stands for a placeholder
  const hits = toks.filter(isClassToken).length
  return hits > 0 && hits >= toks.length * 0.6 && !/[.!?…]$/.test(s.trim())
}

/** A database column list: `*, profiles:host_id (name, slug)`, `id, name`, `a!inner(b)`. Translating one breaks the read. */
export const isQuery = (s) => /^\*\s*(,|$)/.test(s) || /\b\w+(:\w+)?(!\w+)*\s*\(\s*(\*|[a-z_]+\s*(,|\)|:|!))/.test(s) || /(^|[\s,(])[a-z]+_[a-z_]+\s*(,|$|\))/.test(s) || /\w\.(eq|neq|is|in|gt|lt|gte|lte|ilike|cs)\./.test(s)

/** Words for people: a sentence, a capitalised label. Not a class list, a key, an address, a column list, a path. */
export function isWords(s) {
  const text = s.replace(/&[a-z]+;/g, ' ').trim()
  if (!/\p{L}{2}/u.test(text)) return false
  if (/^(https?:|mailto:|tel:|data:|blob:|wss?:|\/|\.{1,2}\/|@\/|#|\?|--)/.test(text) && !/\s/.test(text)) return false
  if (!/\s/.test(text)) {
    return /^[“"(]?[A-Z][a-z]+(['’-][a-z]+)*[.…!?:,)”"]{0,3}$/.test(text) || /[a-z]{2}(…|!|\?|\.{3})$/.test(text) || text === 'OK'
  }
  if (isClassList(text)) return false
  if (/^[Mm]\s?-?\d/.test(text) || /^[\d.\s,-]+[a-z]{0,3}$/.test(text)) return false // an svg path, numbers
  if (/^[a-z_][\w.]*(\([^)]*\))?(\s*,\s*[a-z_*!][\w.:!*]*(\([^)]*\))?)+$/.test(text) && /[_(]|, ?id\b|^id\b/.test(text)) return false // columns
  if (isQuery(text) && !/^\p{Lu}\p{Ll}+ \([\p{L} ]+\)$/u.test(text)) return false // 'Undo (reopen)' is a label
  if (/^<\/?[a-z][\w-]*[\s>]/.test(text) || /^(Bearer|Basic) /.test(text) || /^bytes 0-/.test(text)) return false // HTML, request headers
  if (/^(\[[\w-]+\]|WARN\b|\[?DEBUG\b)/.test(text) || /^(noopener|noreferrer|noindex|nofollow|index, follow)\b/.test(text) || /^\((pointer|hover|display-mode|orientation|prefers-[\w-]+)\s*:/.test(text)) return false // logs, link and crawler rules, media queries
  if (/\[(data-|role|rel|aria-|type|name|href)[\w-]*[~|^$*]?=/.test(text)) return false // a page selector
  if (text.split(/\s+/).every((t) => /^-?[\d.]*(px|rem|em|ms|s|vh|vw|fr|deg|%)?$/.test(t))) return false // sizes
  if (/\b(var|calc|rgba?|hsla?|url|cubic-bezier|translate[XYZ3d]*|scale|rotate|linear-gradient|radial-gradient|min-width|max-width|max-height|min-height|env)\s*[(:]/.test(text)) return false
  if (/^(\S+:\s*)?-?[\d.]+(px|rem|em|ms|s|%|vh|vw)\b/.test(text) && !/[A-Z]/.test(text)) return false
  if (/(sans-serif|monospace|system-ui|, serif)/.test(text)) return false
  return true
}

// ---------------------------------------------------------------- where a string stands

/** Attributes whose value is never read by a person. Any other attribute with words in it is reported. */
const SILENT_ATTRS = /^(className|class|style|id|key|ref|href|to|src|srcSet|sizes|type|name|role|rel|target|method|action|d|viewBox|fill|stroke|points|transform|as|variant|size|tone|side|align|htmlFor|autoComplete|inputMode|enterKeyHint|pattern|accept|value|defaultValue|testId|testid|property|content|charSet|media|allow|sandbox|xmlns|preserveAspectRatio|gradientUnits|dangerouslySetInnerHTML|.*(Class|ClassName|TestId|Id|Key|Href|Url|Src|Path|Style)|data-.*|aria-(live|current|haspopup|controls|labelledby|describedby|hidden|expanded|orientation|autocomplete|relevant|atomic|owns|activedescendant|sort|pressed|selected|checked|modal|busy|invalid|required))$/

/** On one of our own components `name` and `content` are words (a person, a tooltip); on an HTML element they are not. */
const attrIsSilent = (attr, sf) => {
  const name = nameOf(attr.name, sf)
  if (/^(name|content)$/.test(name) && /^[A-Z]/.test(nameOf(attr.parent.parent.tagName, sf))) return false
  return SILENT_ATTRS.test(name)
}

const SILENT_PROPS = /^(@type|query-input|className|class|style|id|key|kind|type|status|slug|href|to|path|url|src|icon|image|testId|table|column|schema|select|filter|channel|code|mode|variant|tone|size|locale|timeZone|hour12|method|Authorization|apikey|Accept|headers|cache|credentials|onConflict|font.*|color|background.*|border.*|transition|transform|animation|boxShadow|filter|width|height|margin.*|padding.*|display|position|cursor|overflow|willChange|gridTemplate.*|.*(Class|ClassName|Id|Key|Url|Href|Src|Path|Style|TestId))$/

/** What is written to the database, sent to a server, or logged stays English, however deep in the call it stands. */
const SAVED = /(\)|\bsupabase)\.(insert|upsert|update|rpc|invoke)$|(^|\.)log$/
/** Their text argument is the name of a step or a field, for a log line or an error report, or a stored word to compare with. */
const STEP_NAMES = /^(validateContentLength|isStandIn|withDeadline|raceWithTimeout|withTimeout|tagCounts|bounded|oneReadAtATime|act|getProfileSlug|(refs\.)?hardStop(Ref)?\.current)$/

const SILENT_CALLS = /^(console\.\w+|cn|clsx|cva|twMerge|classNames|require|import|Symbol|Symbol\.for|RegExp|URL|URLSearchParams|Date|Date\.parse|Set|Map|(\w+\.)*(from|select|rpc|eq|neq|or|in|is|not|order|filter|match|contains|channel|on|off|insert|upsert|storage|querySelector|querySelectorAll|closest|matches|getElementById|getElementsByTagName|createElement|setAttribute|getAttribute|removeAttribute|hasAttribute|addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|getPropertyValue|setProperty|getContext|matchMedia|postMessage|add|remove|toggle|has|get|set|delete|append|startsWith|endsWith|includes|indexOf|lastIndexOf|split|localeCompare|supports|isTypeSupported|test|exec|searchParams|track|identify|people|captureException|captureMessage|addBreadcrumb|setTag|setContext|withScope|setExtra|logDbError|register|animate|execCommand|digest|importKey|subscribe|unsubscribe|invoke|performance|mark|measure|debug|warn)|analytics\.\w+|Sentry\.\w+|mixpanel\.\w+|logDbError|throwDbError|logError|logWarning|window\.open|open|useSessionStorage|useLocalStorage|matchMedia|getComputedStyle|fetch|Event|CustomEvent|DOMException|lazy|track\w*|report\w*|assert\w*|invariant)$/

const TRANSLATED_TAGS = new Set(['t', 'msg', 'defineMessage'])
const TRANSLATED_CALLS = new Set(['t', 'msg', 'defineMessage', 'plural', 'select', 'selectOrdinal', 'ph'])
const TRANSLATED_JSX = new Set(['Trans', 'Plural', 'Select', 'SelectOrdinal'])
const nameOf = (node, sf) => node.getText(sf).replace(/\s+/g, '').replace(/\?\./g, '.').replace(/!/g, '')

/** A name (`second`, `event`, `X_PATH`) can excuse a key or a code, never a whole sentence. */
const isSentence = (node) => {
  const text = (ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((s) => `0${s.literal.text}`).join('') : node.text ?? '').trim()
  return isWords(text) && (/^[“"(]?\p{Lu}[\p{L}'’]*[,:]?(\s+\S+){2,}/u.test(text) || (/\s/.test(text) && /\p{L}{2}[.!?…]$/u.test(text)))
}

/** 'done' when already translated, 'silent' when no person reads it, else null. */
function standing(node, sf) {
  const sentence = isSentence(node)
  let named = sentence // the nearest name decides, so a property's own name comes before its parent's or the constant's
  for (let child = node, p = node.parent; p; child = p, p = p.parent) {
    if (ts.isTaggedTemplateExpression(p) && TRANSLATED_TAGS.has(nameOf(p.tag, sf))) return child === p.template && child === node ? 'done' : p.template === child ? nestedInMessage(node, p) : null
    if (ts.isTaggedTemplateExpression(p)) return 'silent' // css`...`, sql`...`
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      const isArg = p.arguments?.includes(child)
      if (isArg) {
        const callee = nameOf(p.expression, sf)
        if (/(^|\.)setAttribute$/.test(callee) && /^(aria-label|title|alt|placeholder|aria-description|aria-valuetext)$/.test(p.arguments[0]?.text ?? '')) return p.arguments[0] === child ? 'silent' : null
        if (TRANSLATED_CALLS.has(callee)) return 'done'
        if (callee === 'super' || /^(\w*Error)$/.test(callee)) return 'error' // an error's own text; the screen's words are chosen where it is shown
        if (SILENT_CALLS.test(callee) || SAVED.test(callee) || STEP_NAMES.test(callee) || /^import$/.test(callee)) return 'silent'
      }
    }
    if (ts.isJsxElement(p) && TRANSLATED_JSX.has(nameOf(p.openingElement.tagName, sf))) return 'done'
    if ((ts.isJsxSelfClosingElement(p) || ts.isJsxOpeningElement(p)) && TRANSLATED_JSX.has(nameOf(p.tagName, sf))) return 'done'
    if (ts.isJsxAttribute(p)) { if (!sentence && attrIsSilent(p, sf)) return 'silent'; return insideTrans(p, sf) ? 'done?' : null }
    if (ts.isJsxElement(p) || ts.isJsxFragment(p)) return insideTrans(p, sf) ? 'done' : null
    if (ts.isTypeNode(p) || ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isEnumMember(p) || ts.isExternalModuleReference(p)) return 'silent'
    if (ts.isElementAccessExpression(p) && p.argumentExpression === child) return 'silent'
    if (ts.isCaseClause(p) && p.expression === child) return 'silent'
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind
      if ([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken, K.InKeyword].includes(op)) return 'silent'
      if (op === K.EqualsToken && !sentence && p.right === child && /\.(className|cssText|id|type|src|href|innerHTML|name|displayName)$/.test(nameOf(p.left, sf))) return 'silent'
    }
    if (ts.isPropertyAssignment(p)) {
      if (p.name === child) return 'silent'
      if (!named && ts.isIdentifier(p.name) && SILENT_PROPS.test(p.name.text)) return 'silent'
      if (!named && ts.isStringLiteral(p.name) && SILENT_PROPS.test(p.name.text)) return 'silent'
      named = true
    }
    if (ts.isThrowStatement(p)) return 'error'
    if (!named && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /(CLASS|CLASSES|_KEY|KEY_|_URL|_PATH|_SQL|_SELECT|_COLUMNS|STYLE|_QUERY|_EVENT|_FONT|SHADOW|GRADIENT|className|Class|Classes|Style)$/.test(p.name.text)) return 'silent'
    if (ts.isExpressionStatement(p) && ts.isStringLiteral(child)) return 'silent' // 'use client'
  }
  return null
}

const SHOWN_ATTRS = /^(aria-(label|description|valuetext|roledescription)|title|alt|placeholder|label|.*(Label|Title|Text|Placeholder|Description))$/
const SMALL_WORD = /^[\s(]*(\p{Ll}[\p{L}’'-]+|\p{Lu}{2,})[.,:…)]?\s*$/u

/**
 * A lone small word ('story', 'someone') may be a word or a value ('idle'). It is a word where it is drawn as it stands: between
 * tags, in a label, or as a piece of a text with other words or a number beside it (`${n} ${n === 1 ? 'story' : 'stories'}`),
 * and where a choice is made between a word and its plural. It is followed through a variable, a small function and a table
 * of labels of the same file.
 */
function isDrawnWord(node, sf) {
  if (!ts.isStringLiteralLike(node) || !SMALL_WORD.test(node.text) || CSS_WORD.test(node.text)) return false
  if (isTableWord(node)) return true
  const p = node.parent
  if (ts.isConditionalExpression(p) && p.condition !== node) {
    const other = p.whenTrue === node ? p.whenFalse : p.whenTrue
    if (ts.isStringLiteralLike(other) && (other.text === `${node.text}s` || node.text === `${other.text}s`)) return true
  }
  return isDrawn(node, node.text.trim(), sf, 0)
}

/** `copyOf(() => ({ you: '(you)' }))`: a table of screen words holds nothing else at its top level. Deeper, `value: 'daily'` is a code. */
const isTableWord = (node) => {
  const table = ts.isPropertyAssignment(node.parent) && node.parent.initializer === node && ts.isObjectLiteralExpression(node.parent.parent) ? node.parent.parent.parent : null
  return !!table && isInCopyOf(node) && !/-/.test(node.text) && !/^(surface|timeLine|registration|\w+_PARAM)$/.test(node.parent.name.text ?? '') && (/^\p{Lu}+$/u.test(node.text) ? node.text !== 'UTC' : ts.isArrowFunction(table) || (ts.isParenthesizedExpression(table) && ts.isArrowFunction(table.parent)) || (ts.isAsExpression(table) && ts.isParenthesizedExpression(table.parent)))
}

const CSS_WORD = /^(sans-serif|serif|monospace|currentColor|inherit|none|auto)$/

/** True when the value of this expression ends up on the screen. `props`: the property path still to be read off it. */
function isDrawn(node, word, sf, hops, props = []) {
  for (let child = node, p = node.parent; p; child = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isTemplateSpan(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression?.(p) || ts.isNonNullExpression(p)) continue
    if (ts.isConditionalExpression(p)) { if (p.condition === child) return false; continue }
    if (ts.isBinaryExpression(p)) {
      if (![K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken].includes(p.operatorToken.kind)) return false
      if (p.operatorToken.kind === K.AmpersandAmpersandToken && p.left === child) return false
      continue
    }
    if (ts.isPropertyAssignment(p) && p.initializer === child) { props = [ts.isComputedPropertyName(p.name) ? null : p.name.text ?? null, ...props]; continue }
    if (ts.isObjectLiteralExpression(p)) continue
    if (ts.isVariableDeclaration(p) && p.initializer === child && ts.isIdentifier(p.name)) return hops < 3 && usedDrawn(p.name, props, word, sf, hops)
    if ((ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === child)) && !props.length) {
      let fn = p
      while (fn && !isFn(fn)) fn = fn.parent
      const name = fn && (ts.isFunctionDeclaration(fn) ? fn.name : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? fn.parent.name : null)
      return !!name && hops < 3 && usedDrawn(name, ['()'], word, sf, hops)
    }
    if (props.length) return false
    if (ts.isTemplateExpression(p)) {
      // Only a text: a value beside it with a space between. `call-${kind}` and class lists are not.
      const all = p.head.text + p.templateSpans.map((x) => `\u0001${x.literal.text}`).join('')
      if (ts.isTaggedTemplateExpression(p.parent)) return TRANSLATED_TAGS.has(nameOf(p.parent.tag, sf))
      if (!/(^|\s)\u0001(?=$|[\s.,:;!?…)])/.test(all) || !/\s/.test(all.trim()) || isClassList(all.replaceAll('\u0001', '0'))) return false
      return !isClassToken(word) && standing(p, sf) === null
    }
    if (ts.isJsxExpression(p)) {
      if (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent)) return true
      return ts.isJsxAttribute(p.parent) && SHOWN_ATTRS.test(nameOf(p.parent.name, sf))
    }
    return ts.isJsxAttribute(p) && SHOWN_ATTRS.test(nameOf(p.name, sf))
  }
  return false
}

/** Any use of a name, in the same file, that is drawn after `props` are read off it ('()' is a call, null any key). */
function usedDrawn(name, props, word, sf, hops) {
  let hit = false
  const visit = (n) => {
    if (hit || ts.isTypeNode(n)) return
    if (ts.isIdentifier(n) && n !== name && n.text === name.text && isRead(n)) {
      let at = n
      const rest = [...props]
      while (rest.length) {
        const q = at.parent
        const key = rest[0]
        if (key === '()' && ts.isCallExpression(q) && q.expression === at) at = q
        else if (key !== '()' && ts.isPropertyAccessExpression(q) && q.expression === at && (key === null || q.name.text === key)) at = q
        else if (key !== '()' && ts.isElementAccessExpression(q) && q.expression === at) at = q
        else break
        rest.shift()
      }
      if (!rest.length && isDrawn(at, word, sf, hops + 1)) hit = true
    }
    ts.forEachChild(n, visit)
  }
  // A local name means something only in its own function.
  let scope = name.parent
  while (scope !== sf && !isFn(scope)) scope = scope.parent
  visit(ts.isFunctionDeclaration(name.parent) ? sf : scope)
  return hit
}

/** Words inside a placeholder of a message (`t`You have ${n === 1 ? 'one' : 'many'}``): translated apart from their sentence. */
const nestedInMessage = (node, tagged) => (node === tagged.template ? 'done' : 'nested')

function insideTrans(node, sf) {
  for (let p = node; p; p = p.parent) if (ts.isJsxElement(p) && TRANSLATED_JSX.has(nameOf(p.openingElement.tagName, sf))) return true
  return false
}

// ---------------------------------------------------------------- functions and components

export const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isConstructorDeclaration(n)

/** The name a function is known by: `function X`, `const X = () =>`, `const X = memo(forwardRef(function ...))`. */
export function fnName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text
  let p = fn.parent
  while (p && (ts.isCallExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p))) p = p.parent
  return p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : null
}

/** True when a function made by a call is that call's product (memo, forwardRef), not a callback inside something. */
const isWrapped = (fn) => {
  let p = fn.parent
  while (p && (ts.isCallExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p))) {
    if (ts.isCallExpression(p) && !/(^|\.)(memo|forwardRef|observer|lazy)$/.test(p.expression.getText())) return false
    p = p.parent
  }
  return true
}

const returnsJsx = (fn) => {
  let found = false
  const visit = (n) => {
    if (found || (n !== fn && isFn(n))) return
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) { found = true; return }
    ts.forEachChild(n, visit)
  }
  if (fn.body) visit(fn.body)
  return found
}

/** A React component: a capitalised name, and it draws something or calls a hook. */
export function isComponent(fn) {
  const name = fnName(fn)
  return !!name && /^[A-Z]/.test(name) && !/^[A-Z0-9_]+$/.test(name) && isWrapped(fn) && !ts.isGetAccessor(fn) && !ts.isMethodDeclaration(fn) &&
    (returnsJsx(fn) || /\buse[A-Z]\w*\(/.test(fn.body?.getText() ?? ''))
}
export const isHook = (fn) => /^use[A-Z]/.test(fnName(fn) ?? '')

/** The component a node is drawn by (the nearest one around it), or null. */
export function componentAround(node) {
  for (let p = node.parent; p; p = p.parent) if (isFn(p) && isComponent(p)) return p
  return null
}

/** A function a list method calls at once: the callback of `.map(...)`, `.flatMap(...)`, `Array.from(...)`. */
const runsAtOnce = (fn) => ts.isCallExpression(fn.parent) && fn.parent.arguments.includes(fn) && /\.(map|flatMap|filter|forEach|reduce|some|every|find|from|sort)$/.test(fn.parent.expression.getText())

/** True when the node runs at import: no function between it and the module, other than one called on the spot. */
export function runsAtImport(node, sf) {
  for (let child = node, p = node.parent; p; child = p, p = p.parent) {
    if (isFn(p) && !runsAtOnce(p)) return false
    if (ts.isPropertyDeclaration(p) && !p.modifiers?.some((m) => m.kind === K.StaticKeyword)) return false
    if (p === sf) return true
    void child
  }
  return true
}

// ---------------------------------------------------------------- one file

const IGNORE = /i18n-ignore:\s*\S+/
/** For one long text written over many lines, such as a prompt for an AI: excuses the whole statement below it. */
const IGNORE_STATEMENT = /i18n-ignore-statement:\s*\S+/

/**
 * In a message "'{" means "print what follows as it is": the reader would see {name} and not the name. Two quotes are one.
 * Only a single quote right before a value does this; one after it ("{name}'s") is a plain sign.
 */
const endsInQuote = (text) => (/'*$/.exec(text)?.[0].length ?? 0) % 2 === 1
const decoded = (jsx) => jsx.replace(/&(apos|#0*39|#x0*27);/gi, "'")
function quotedValue(n, sf) {
  if (ts.isTemplateExpression(n)) return standing(n, sf) === 'done' && [n.head, ...n.templateSpans.slice(0, -1).map((s) => s.literal)].some((part) => endsInQuote(part.text))
  if (!ts.isJsxText(n) || !endsInQuote(decoded(n.text)) || !insideTrans(n, sf)) return false
  const beside = n.parent.children
  const next = beside[beside.indexOf(n) + 1]
  return !!next && ts.isJsxExpression(next) && !!next.expression && !ts.isStringLiteralLike(next.expression)
}

export function analyseFile(rel, code, sf = parse(rel, code)) {
  const lines = code.split('\n')
  const findings = []
  const at = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf))
  const excused = (node) => {
    const { line } = at(node)
    const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line
    let top = node
    while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent
    if (IGNORE_STATEMENT.test(lines[at(top).line - 1] ?? '')) return true
    return IGNORE.test(lines[line] ?? '') || IGNORE.test(lines[line - 1] ?? '') || IGNORE.test(lines[end] ?? '')
  }
  const add = (kind, node, text, extra = {}) => {
    if (excused(node)) return
    const { line, character } = at(node)
    findings.push({ kind, file: rel, line: line + 1, col: character + 1, text: text.replace(/\s+/g, ' ').trim().slice(0, 160), node, ...extra })
  }

  const visit = (n) => {
    // The device's own language (no locale, `undefined`, `[]`) would put another language's date in the interface.
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^toLocale(Date|Time)?String$/.test(n.expression.name.text)) {
      const a = n.arguments[0]
      if (!a || (ts.isIdentifier(a) && a.text === 'undefined') || (ts.isArrayLiteralExpression(a) && !a.elements.length)) add('locale', n, 'no language given')
    }
    if (quotedValue(n, sf)) add('quote', n, n.getText(sf))
    if (ts.isJsxText(n)) {
      // "I," before a field is half a sentence: the only one-letter word a person reads as one.
      if ((/\p{L}{2}/u.test(n.text.replace(/&[a-z]+;/g, '')) || /^\s*I,?\s*$/.test(n.text)) && !insideTrans(n, sf)) add('text', n, n.text, { where: 'jsx' })
      return
    }
    // `[aria-label="Close"]` finds nothing in another language.
    if (ts.isStringLiteralLike(n) && /\[(aria-label|title|alt|placeholder)[~|^$*]?=/.test(n.text)) add('selector', n, n.text)
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) {
      const text = ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => `\u0001${s.literal.text}`).join('') : n.text
      if (/^en-(US|GB)$/.test(text) && ts.isCallExpression(n.parent) && /(toLocale\w*|localeCompare)$/.test(nameOf(n.parent.expression, sf))) add('locale', n, text)
      else if (/^en-(US|GB)$/.test(text) && ts.isNewExpression(n.parent) && /^Intl\./.test(nameOf(n.parent.expression, sf))) add('locale', n, text)
      else {
        const words = text.replaceAll('\u0001', '0')
        const real = text.replaceAll('\u0001', ' ')
        if (/\p{L}{2}/u.test(real) && (isWords(ts.isTemplateExpression(n) ? words : text) || isDrawnWord(n, sf))) {
          const st = standing(n, sf)
          if (st === null || st === 'nested' || st === 'done?') add('text', n, text.replaceAll('\u0001', '${…}'), { where: st === 'nested' ? 'nested' : 'string' })
          else if (st === 'error') add('error', n, text.replaceAll('\u0001', '${…}'))
        }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return findings
}

// ---------------------------------------------------------------- across files: does it follow the language?

const EXT = ['.ts', '.tsx', '/index.ts', '/index.tsx']
function resolve(root, from, spec) {
  const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? path.posix.join(path.posix.dirname(from), spec) : null
  if (!base) return null
  for (const e of ['', ...EXT]) if (/\.tsx?$/.test(base + e) && existsSync(path.join(root, base + e))) return base + e
  return null
}

const SOURCES = { '@lingui/core/macro': new Set(['t', 'plural', 'select', 'selectOrdinal']), '@/i18n/format': new Set(['uiLocale']) }

/**
 * Which top-level names make translated words when read or called. `words` holds "file#name". A name is one when its own
 * body uses another, followed through imports and re-exports until nothing changes.
 */
export function followWords(root, files, sources) {
  const mods = new Map()
  for (const rel of files) {
    const sf = sources.get(rel)
    const imports = new Map() // local name -> { file, name } | { source }
    const decls = new Map() // top-level name -> node
    const reexports = []
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly) {
        const spec = st.moduleSpecifier.text
        const file = resolve(root, rel, spec)
        const b = st.importClause.namedBindings
        if (st.importClause.name && file) imports.set(st.importClause.name.text, { file, name: 'default' })
        if (b && ts.isNamedImports(b)) for (const e of b.elements) {
          const name = (e.propertyName ?? e.name).text
          if (SOURCES[spec]?.has(name)) imports.set(e.name.text, { source: true })
          else if (file && !e.isTypeOnly) imports.set(e.name.text, { file, name })
        }
        if (b && ts.isNamespaceImport(b) && file) imports.set(b.name.text, { file, name: '*' })
      } else if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
        const file = resolve(root, rel, st.moduleSpecifier.text)
        if (file) {
          if (!st.exportClause) reexports.push({ file, all: true })
          else if (ts.isNamedExports(st.exportClause)) for (const e of st.exportClause.elements) reexports.push({ file, name: (e.propertyName ?? e.name).text, as: e.name.text })
        }
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) decls.set(d.name.text, d.initializer)
      } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) {
        decls.set(st.name.text, st)
        if (st.modifiers?.some((m) => m.kind === K.DefaultKeyword)) decls.set('default', st)
      }
    }
    // Every identifier each top-level declaration reads (components apart: a component draws words, it does not hand them out).
    const reads = new Map()
    for (const [name, node] of decls) reads.set(name, namesRead(node))
    mods.set(rel, { sf, imports, decls, reads, reexports })
  }

  const words = new Set()
  const isDrawn = (rel, name) => {
    const node = mods.get(rel).decls.get(name)
    let comp = false
    const look = (n) => { if (!comp && isFn(n) && fnName(n) === name && isComponent(n)) comp = true; if (!comp) ts.forEachChild(n, look) }
    if (node) { if (isFn(node) && isComponent(node)) comp = true; else look(node) }
    return comp
  }
  const drawn = new Map()
  for (const [rel, m] of mods) for (const name of m.decls.keys()) drawn.set(`${rel}#${name}`, isDrawn(rel, name))

  const isWordsName = (rel, local) => {
    const m = mods.get(rel)
    const imp = m.imports.get(local)
    if (imp) return imp.source === true || (imp.name === '*' ? [...words].some((w) => w.startsWith(`${imp.file}#`)) : words.has(`${imp.file}#${imp.name}`))
    return words.has(`${rel}#${local}`)
  }
  for (let changed = true; changed;) {
    changed = false
    const put = (k) => { if (!words.has(k)) { words.add(k); changed = true } }
    for (const [rel, m] of mods) {
      for (const [name, used] of m.reads) {
        const key = `${rel}#${name}`
        if (words.has(key) || drawn.get(key)) continue
        for (const u of used) if (u !== name && isWordsName(rel, u)) { put(key); break }
      }
      for (const r of m.reexports) {
        if (r.all) { for (const w of [...words]) if (w.startsWith(`${r.file}#`)) put(`${rel}#${w.slice(r.file.length + 1)}`) }
        else if (words.has(`${r.file}#${r.name}`)) put(`${rel}#${r.as}`)
      }
    }
  }
  return { mods, words, isWordsName }
}

/** Identifiers read inside a node: not property names, not the names being declared, not types. */
function namesRead(root) {
  const out = new Set()
  const visit = (n) => {
    if (ts.isTypeNode(n)) return
    if (ts.isIdentifier(n) && isRead(n)) out.add(n.text)
    ts.forEachChild(n, visit)
  }
  visit(root)
  return out
}
function isRead(id) {
  const p = id.parent
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isGetAccessor(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p)) && p.name === id) return false
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p)) && p.name === id) return false
  if (ts.isBindingElement(p) && (p.name === id || p.propertyName === id)) return false
  if (ts.isJsxAttribute(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isLabeledStatement(p)) return false
  return true
}

/** True when a name inside `node` is the function's own (a parameter or a local), so it is not the module's. */
function isShadowed(id) {
  for (let p = id.parent; p; p = p.parent) {
    if (!isFn(p) && !ts.isBlock(p)) continue
    let hit = false
    const names = (n) => {
      if (ts.isIdentifier(n)) { if (n.text === id.text) hit = true }
      else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach((e) => { if (ts.isBindingElement(e)) names(e.name) })
    }
    if (isFn(p)) p.parameters.forEach((q) => names(q.name))
    else for (const st of p.statements) if (ts.isVariableStatement(st)) st.declarationList.declarations.forEach((d) => names(d.name))
    if (hit) return true
  }
  return false
}

const isInCopyOf = (node) => {
  for (let p = node.parent; p; p = p.parent) if (ts.isCallExpression(p) && /(^|\.)copyOf$/.test(p.expression.getText())) return true
  return false
}

export function analyseFollowing(root, files, sources, codes) {
  const graph = followWords(root, files, sources)
  const findings = []
  for (const [rel, m] of graph.mods) {
    const lines = codes.get(rel).split('\n')
    const { sf } = m
    const excused = (node) => { const l = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line; return IGNORE.test(lines[l] ?? '') || IGNORE.test(lines[l - 1] ?? '') }
    const add = (kind, node, text) => { if (!excused(node)) { const p = sf.getLineAndCharacterOfPosition(node.getStart(sf)); findings.push({ kind, file: rel, line: p.line + 1, col: p.character + 1, text, node }) } }
    const needs = new Map() // component -> first word it shows
    const visit = (n) => {
      if (ts.isTypeNode(n) || ts.isImportDeclaration(n)) return
      if (ts.isIdentifier(n) && isRead(n) && graph.isWordsName(rel, n.text) && !isShadowed(n)) {
        if (runsAtImport(n, sf)) {
          // Naming a function or a copyOf object at import is fine; running one, or reading a word off one, is not.
          const p = n.parent
          const read = (ts.isCallExpression(p) && p.expression === n) || (ts.isPropertyAccessExpression(p) && p.expression === n) || (ts.isTaggedTemplateExpression(p) && p.tag === n) || (ts.isElementAccessExpression(p) && p.expression === n) || ts.isSpreadAssignment(p) || ts.isSpreadElement(p)
          if (read && !isInCopyOf(n)) add('frozen', n, `${n.text} is read at import`)
        }
        const comp = componentAround(n)
        if (comp && !needs.has(comp)) needs.set(comp, n.text)
        for (let p = n.parent; p && p !== comp; p = p.parent) {
          if (ts.isCallExpression(p) && /(^|\.)useMemo$/.test(p.expression.getText(sf)) && p.arguments[0]?.pos <= n.pos && n.end <= p.arguments[0].end) {
            const deps = p.arguments[1]
            if (deps && !/\blanguage\b/.test(deps.getText(sf))) add('memo', p, `useMemo makes words (${n.text}) without \`language\` in its dependencies`)
            break
          }
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
    for (const [comp, word] of needs) {
      const calls = subscribes(comp)
      if (!calls) add('subscribe', comp, `${fnName(comp)} shows words (${word}) and does not call useLanguage()`)
    }
  }
  for (const { file, node, text } of usedAsValue(graph)) {
    const { sf } = graph.mods.get(file)
    const p = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    const lines = codes.get(file).split('\n')
    if (![p.line, p.line - 1].some((l) => IGNORE.test(lines[l] ?? ''))) findings.push({ kind: 'value', file, line: p.line + 1, col: p.character + 1, text, node })
  }
  const seen = new Set()
  return findings.filter((f) => { const k = `${f.kind}:${f.file}:${f.line}:${f.col}`; if (seen.has(k)) return false; seen.add(k); return true })
}

/** The component itself calls the hook: not a comment that names it, not a component written inside this one. */
function subscribes(comp) {
  let calls = false
  const look = (n) => {
    if (calls || (n !== comp && isFn(n) && (isComponent(n) || isHook(n)))) return
    if (ts.isCallExpression(n) && /^use(Language|OwnLanguage|Lingui)$/.test(n.expression.getText())) calls = true
    ts.forEachChild(n, look)
  }
  look(comp)
  return calls
}

// ---------------------------------------------------------------- everything

export function analyse(root, only) {
  const files = listFiles(root)
  const codes = new Map(files.map((f) => [f, readFileSync(path.join(root, f), 'utf8')]))
  const sources = new Map(files.map((f) => [f, parse(f, codes.get(f))]))
  const pick = only ? files.filter((f) => only.has(f)) : files
  const findings = pick.flatMap((f) => analyseFile(f, codes.get(f), sources.get(f)))
  findings.push(...analyseFollowing(root, files, sources, codes).filter((f) => !only || only.has(f.file)))
  return { files: pick, findings, codes, sources }
}
