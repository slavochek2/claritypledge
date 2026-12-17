import express from 'express'
import cors from 'cors'
import { readdir, rename, mkdir } from 'fs/promises'
import { writeFileSync, readFileSync, realpathSync, lstatSync, openSync, closeSync, fstatSync, ftruncateSync, constants as fsConstants } from 'fs'
import { join, basename, extname, sep, resolve, dirname } from 'path'
import { parseFrontmatter, stringifyFrontmatter } from '../lib/frontmatter'
import { execFile, execSync, spawnSync } from 'child_process'
import type { Feature, Status, FeatureType, Size, Article, ArticleStatus, Opportunity, OpportunityStage, OpportunityType } from '../src/lib/types'
import { shouldSkipFolder, isFeatureFile, VALID_STATUS, VALID_TYPE, VALID_SIZE, VALID_DELIVERY_STAGE } from '../lib/scanner-rules'
import { KANBAN_CONFIG } from '../config'
import { inboxEnabled, registerInboxRoutes } from './inbox'
import { dayEnabled, registerDayRoutes } from './day'
import { registerRepliesRoutes, repliesEnabled } from './replies'
import { registerMixpanelBoardRoutes } from './mixpanelBoards'
import { isRemoteWorktreeId, registerRemoteWorktreeRoutes } from './remoteWorktrees'

const app = express()
// CORS is an ORIGIN ALLOWLIST, not a wildcard. Restored here after being lost:
// 963da65f8 shipped `origin: http://localhost:<frontend port>` deliberately
// ("Restrict CORS from wildcard to http://localhost:9050 only"), and e0a0d6eaf
// (the p449 content-kanban branch, cut from a base that predated the hardening)
// overwrote this file with its older copy. That commit's diff shows no cors line
// at all, which is why the revert was invisible. Bound to KANBAN_CONFIG so the
// port is never re-hardcoded — security.test.ts asserts all three arms.
app.use(cors({ origin: `http://localhost:${KANBAN_CONFIG.ports.frontend}` }))
// P1317: refuse any request whose Host is not loopback. CORS does not stop DNS rebinding:
// a page on attacker.example re-resolved to 127.0.0.1 is same-origin to itself, so without
// this a browser could read the API — and the private inbox titles it now serves (Opus
// review of P1317, W5). The vite proxy forwards Host `localhost:<port>`, which passes.
app.use((req, res, next) => {
  const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '')
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return next()
  res.status(403).json({ error: 'Host not allowed' })
})
app.use(express.json())

// Project root + features dir — overrideable via env for embedding in other
// projects (e.g., pp). Defaults preserve cp behavior. Every git op in this
// file resolves through DEFAULT_PROJECT_ROOT.
const DEFAULT_PROJECT_ROOT = process.env.KANBAN_PROJECT_ROOT ?? join(process.cwd(), '..', '..')
const FEATURES_DIR_NAME = process.env.KANBAN_FEATURES_DIR ?? 'features'
const DEFAULT_FEATURES_DIR = join(DEFAULT_PROJECT_ROOT, FEATURES_DIR_NAME)

// Page/column hide lists (CSV in env). Used by /api/config and to gate hidden
// pages' write endpoints (prevents stale-client PATCHes when a page is hidden).
const HIDDEN_PAGES = new Set(
  (process.env.KANBAN_HIDE_PAGES ?? '').split(',').map((s) => s.trim()).filter(Boolean)
)
const HIDDEN_COLUMNS = new Set(
  (process.env.KANBAN_HIDE_COLUMNS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
)
const WORKTREES_DISABLED = process.env.KANBAN_DISABLE_WORKTREES === 'true'

// Extra sidebar links to other local tools (CSV of "icon|label|url" in env). The URL lives in the
// embedder's own launch script, never in this public repo. Only http(s) URLs are passed through.
const EXTRA_LINKS = (process.env.KANBAN_EXTRA_LINKS ?? '')
  .split(',')
  .map((s) => s.trim().split('|'))
  .filter((p) => p.length === 3 && /^https?:\/\//.test(p[2]))
  .map(([icon, label, url]) => ({ icon, label, url }))

// Per-column WIP limits (CSV in env: "today=5,week=10,in-progress=3"). Purely
// advisory — the board renders "N / limit" and tints the count when a column is
// at or over its limit; nothing blocks a drag. The point is that the limit is
// visible where the decision is made. Absent or unparseable entries are skipped,
// so a malformed value degrades to today's plain-count behaviour.
const WIP_LIMITS: Record<string, number> = Object.fromEntries(
  (process.env.KANBAN_WIP_LIMITS ?? '')
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [col, raw] = pair.split('=').map((s) => s.trim())
      return [col, Number(raw)] as const
    })
    .filter(([col, n]) => Boolean(col) && Number.isFinite(n) && n > 0)
)

// Branding — overrideable so embedding projects (pp, sd, etc.) can distinguish
// their tab/favicon at a glance. Defaults preserve cp's identity.
const KANBAN_TITLE = process.env.KANBAN_TITLE ?? 'Clarity Kanban'
const KANBAN_FAVICON_EMOJI = process.env.KANBAN_FAVICON_EMOJI ?? '🛹'

// Get features directory for a given worktree path
function getFeaturesDir(worktreePath?: string): string {
  if (worktreePath) {
    return join(worktreePath, FEATURES_DIR_NAME)
  }
  return DEFAULT_FEATURES_DIR
}

// P1756: Validate ?worktree= against allowlisted local checkouts from getWorktrees()
// and enforce realpath containment of roots and regular files (with or without ?worktree=).
// Test seam only (never reachable from env or HTTP): fixture directories that are not real git
// worktrees but must be accepted by ?worktree=. Matched by realpath prefix.
let testWorktreeBases: string[] = []
export function allowWorktreeBasesForTests(bases: string[]): void {
  testWorktreeBases = bases
}

function resolveAllowedLocalWorktree(
  worktreeParam?: string
): { ok: true; root: string; worktreePath?: string } | { ok: false; status: number; error: string } {
  if (!worktreeParam) {
    try {
      return { ok: true, root: realpathSync(DEFAULT_PROJECT_ROOT), worktreePath: undefined }
    } catch {
      return { ok: true, root: resolve(DEFAULT_PROJECT_ROOT), worktreePath: undefined }
    }
  }
  if (isRemoteWorktreeId(worktreeParam)) {
    return { ok: false, status: 403, error: 'Remote worktrees are read-only; use /api/remote-features' }
  }
  const resolvedParam = resolve(worktreeParam)
  let realParam: string | null = null
  try {
    realParam = realpathSync(worktreeParam)
  } catch {
    realParam = null
  }
  for (const base of testWorktreeBases) {
    // Existing fixture dirs match by realpath; a deliberately nonexistent one matches lexically.
    const candidate = realParam ?? resolvedParam
    let realBase: string
    try {
      realBase = realpathSync(base)
    } catch {
      realBase = resolve(base)
    }
    if (candidate.startsWith(realBase + sep) || (!realParam && candidate.startsWith(resolve(base) + sep))) {
      return { ok: true, root: candidate, worktreePath: worktreeParam }
    }
  }
  const worktrees = getWorktrees()
  for (const wt of worktrees) {
    const rawMatch = resolve(wt.path) === resolvedParam
    let realWt: string | null = null
    try {
      realWt = realpathSync(wt.path)
    } catch {
      realWt = null
    }
    if (rawMatch || (realParam && realWt && realParam === realWt)) {
      return { ok: true, root: realWt ?? resolve(wt.path), worktreePath: wt.path }
    }
  }
  return { ok: false, status: 403, error: 'Worktree not allowed' }
}

function isContainedRegularFile(rootDir: string, subDir: string, candidateFile: string): boolean {
  try {
    const realRoot = realpathSync(rootDir)
    const realSub = realpathSync(subDir)
    if (realSub !== realRoot && !realSub.startsWith(realRoot + sep)) return false
    const st = lstatSync(candidateFile)
    if (st.isSymbolicLink() || !st.isFile()) return false
    const realFile = realpathSync(candidateFile)
    return realFile.startsWith(realSub + sep)
  } catch {
    return false
  }
}

// A scan root (features/, .private/features/, ...) must itself resolve inside its checkout. A scan
// root that is a symlink pointing out would otherwise make every file under it look "contained".
function scanRootContained(scanRoot: string, checkoutRoot: string): boolean {
  try {
    const r = realpathSync(scanRoot)
    const c = realpathSync(checkoutRoot)
    return r === c || r.startsWith(c + sep)
  } catch {
    return false
  }
}

// A private spec comes from the private archive (<main>/.private/features) or from the features/ dir of a live
// worktree. Serving one requires a regular, non-symlink file whose real path is inside one of exactly those
// subtrees, not merely somewhere inside a checkout.
function privateFeatureRoots(): string[] {
  const roots = [join(DEFAULT_PROJECT_ROOT, '.private', 'features')]
  for (const w of getWorktrees()) roots.push(join(w.path, FEATURES_DIR_NAME))
  const out: string[] = []
  for (const r of roots) {
    try {
      out.push(realpathSync(r))
    } catch {
      /* absent */
    }
  }
  return out
}

function isContainedPrivateFile(file: string): boolean {
  try {
    const st = lstatSync(file)
    if (st.isSymbolicLink() || !st.isFile()) return false
    const real = realpathSync(file)
    return privateFeatureRoots().some((r) => real.startsWith(r + sep))
  } catch {
    return false
  }
}

function readPrivateFile(file: string): string {
  if (!isContainedPrivateFile(file)) throw new Error('path not allowed')
  const real = realpathSync(file)
  const fd = openSync(real, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)
  try {
    const st = fstatSync(fd)
    const again = lstatSync(real)
    if (!st.isFile() || again.isSymbolicLink() || again.ino !== st.ino || again.dev !== st.dev) {
      throw new Error('path changed during access')
    }
    return readFileSync(fd, 'utf-8')
  } finally {
    closeSync(fd)
  }
}

// A move target dir (features/done, features/archive, or features/ itself) must not be a symlink and
// must resolve inside the checkout. A target that does not exist yet is fine (it is created inside).
function isContainedMoveDir(checkoutRoot: string, dir: string): boolean {
  try {
    let st
    try {
      st = lstatSync(dir)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true
      return false
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return false
    const rr = realpathSync(checkoutRoot)
    const rd = realpathSync(dir)
    return rd === rr || rd.startsWith(rr + sep)
  } catch {
    return false
  }
}

// Final fs operations go through the validated REAL path, opened O_NOFOLLOW, with the opened fd's identity
// compared to an lstat of that path, so a file swapped for a symlink (or another file) between the
// validation and the use is refused. Node has no openat: a swapped ANCESTOR directory is narrowed by the
// realpath step but not eliminated.
export const containedIo = {
  // test seam: runs between validation and open
  afterValidate: null as (() => void) | null,
  isPrivateFile: (file: string): boolean => isContainedPrivateFile(file),

  _open(rootDir: string, subDir: string, file: string, flags: number): { fd: number; real: string } {
    if (!isContainedRegularFile(rootDir, subDir, file)) throw new Error('path not allowed')
    const real = realpathSync(file)
    containedIo.afterValidate?.()
    const fd = openSync(real, flags | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)
    try {
      const st = fstatSync(fd)
      const again = lstatSync(real)
      if (!st.isFile() || again.isSymbolicLink() || again.ino !== st.ino || again.dev !== st.dev) {
        throw new Error('path changed during access')
      }
      // The real path must still be inside the validated sub directory.
      const realSub = realpathSync(subDir)
      if (!realpathSync(real).startsWith(realSub + sep)) throw new Error('path not allowed')
    } catch (e) {
      closeSync(fd)
      throw e
    }
    return { fd, real }
  },

  read(rootDir: string, subDir: string, file: string): string {
    const { fd } = containedIo._open(rootDir, subDir, file, fsConstants.O_RDONLY)
    try {
      return readFileSync(fd, 'utf-8')
    } finally {
      closeSync(fd)
    }
  },

  write(rootDir: string, subDir: string, file: string, data: string): void {
    // No O_CREAT: only an existing, validated file can be written. Truncate only after the checks passed.
    const { fd } = containedIo._open(rootDir, subDir, file, fsConstants.O_WRONLY)
    try {
      ftruncateSync(fd, 0)
      writeFileSync(fd, data)
    } finally {
      closeSync(fd)
    }
  },

  // Rename the resolved real source to a destination inside the resolved real destination directory.
  async move(rootDir: string, subDir: string, oldPath: string, newPath: string): Promise<string> {
    if (!isContainedRegularFile(rootDir, subDir, oldPath)) throw new Error('path not allowed')
    const realOld = realpathSync(oldPath)
    const destDir = dirname(newPath)
    const lst = lstatSync(destDir)
    if (lst.isSymbolicLink() || !lst.isDirectory()) throw new Error('destination not allowed')
    const realDest = realpathSync(destDir)
    const rr = realpathSync(rootDir)
    if (!(realDest === rr || realDest.startsWith(rr + sep))) throw new Error('destination not allowed')
    containedIo.afterValidate?.()
    const realNew = join(realDest, basename(newPath))
    await rename(realOld, realNew)
    return realNew
  },
}

// Get list of git worktrees
function getWorktrees(): { path: string; branch: string; name: string; isCurrent: boolean }[] {
  // When disabled, return a single stub for the project root so /api/open's
  // allowlist still matches (empty array would 403 every card-open click).
  if (WORKTREES_DISABLED) {
    return [{ path: DEFAULT_PROJECT_ROOT, branch: 'main', name: 'main', isCurrent: true }]
  }
  try {
    const output = execSync('git worktree list --porcelain', {
      cwd: DEFAULT_PROJECT_ROOT,
      encoding: 'utf-8',
    })

    const worktrees: { path: string; branch: string; name: string; isCurrent: boolean }[] = []
    const blocks = output.trim().split('\n\n')

    // `git worktree list` always emits the repository's MAIN working tree first,
    // whatever cwd it runs from. That, not DEFAULT_PROJECT_ROOT, is what "main"
    // names here: the server itself is often served FROM a worktree, so keying on
    // the project root would leave the list with no entry named main at all.
    const mainWorktreePath = blocks[0]
      ?.split('\n')
      .find((l) => l.startsWith('worktree '))
      ?.replace('worktree ', '') ?? ''

    for (const block of blocks) {
      const lines = block.split('\n')
      // Skip prunable worktrees — stale agent worktrees whose .git dir no longer exists
      if (lines.some((l) => l.startsWith('prunable'))) continue
      let path = ''
      let branch = ''

      for (const line of lines) {
        if (line.startsWith('worktree ')) {
          path = line.replace('worktree ', '')
        } else if (line.startsWith('branch ')) {
          branch = line.replace('branch refs/heads/', '')
        }
      }

      if (path) {
        // Extract slot name: .claude/worktrees/w1 → "w1", main repo → "main".
        // "main" is the PROJECT ROOT specifically, never "anything outside the wN
        // slot layout" — that older rule labelled every ad-hoc checkout (a detached
        // baseline clone under /private/tmp, say) "main" too, so /api/worktrees
        // returned two entries named main and the UI could not tell them apart.
        const slotMatch = path.match(/\/worktrees\/(w\d+)$/)
        const name = slotMatch
          ? slotMatch[1]
          : path === mainWorktreePath
            ? 'main'
            : basename(path)
        worktrees.push({
          path,
          branch: branch || 'detached',
          name,
          isCurrent: path === DEFAULT_PROJECT_ROOT,
        })
      }
    }

    return worktrees
  } catch {
    // If git command fails, return just the current directory
    return [{ path: DEFAULT_PROJECT_ROOT, branch: 'main', name: 'main', isCurrent: true }]
  }
}

// Valid article status values (content pipeline — separate from feature board)
const VALID_ARTICLE_STATUS: ArticleStatus[] = ['idea', 'draft', 'editing', 'ready', 'published', 'promoted', 'rejected']

// Articles directory (relative to project root)
const DEFAULT_ARTICLES_DIR = join(DEFAULT_PROJECT_ROOT, 'content', 'articles')

function getArticlesDir(worktreePath?: string): string {
  if (worktreePath) return join(worktreePath, 'content', 'articles')
  return DEFAULT_ARTICLES_DIR
}

// In-memory cache per worktree - invalidated on PATCH
const featuresCacheByWorktree: Map<string, Feature[]> = new Map()

// Articles cache per worktree
const articlesCacheByWorktree: Map<string, Article[]> = new Map()

// Content cache - keyed by file path, invalidated on PATCH
const contentCache: Map<string, { frontmatter: unknown; content: string }> = new Map()

async function getCachedFeatures(worktreePath?: string): Promise<Feature[]> {
  const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
  const cached = featuresCacheByWorktree.get(cacheKey)
  if (cached) {
    return cached
  }
  const features = await getFeatures(worktreePath)
  featuresCacheByWorktree.set(cacheKey, features)
  return features
}

async function parseFeatureFile(filePath: string, isPrivate = false): Promise<Feature | null> {
  try {
    const content = readFileSync(filePath, 'utf-8')
    const { data, content: body } = parseFrontmatter(content)

    // Extract title from first heading or filename
    const titleMatch = body.match(/^#\s+(.+)$/m)
    const filename = basename(filePath, extname(filePath))
    const title = titleMatch?.[1] || filename

    // Determine status from frontmatter (default: 'backlog' for new items without status)
    // Frontmatter is source of truth; ignore folder location
    let status: Status = 'backlog'
    if (data.status && VALID_STATUS.includes(data.status)) {
      status = data.status
    } else if (filePath.includes('/done/')) {
      // Backward compat: files in done/ folder without status frontmatter
      status = 'done'
    } else if (filePath.includes('/archive/')) {
      status = 'rejected'
    }

    // Parse optional type (first-class badge)
    const type: FeatureType | undefined =
      data.type && VALID_TYPE.includes(data.type) ? data.type : undefined

    // Parse optional size (display-if-present, AI-managed)
    const size: Size | undefined =
      data.size && VALID_SIZE.includes(data.size) ? data.size : undefined

    // Parse optional blocked_by (AI-managed, display only)
    const blocked_by: string[] | undefined = Array.isArray(data.blocked_by)
      ? data.blocked_by.filter((id: unknown) => typeof id === 'string')
      : undefined

    // Parse optional workstream (AI-managed)
    const workstream: string | undefined =
      typeof data.workstream === 'string' ? data.workstream : undefined

    // Parse optional delivery_stage (AI-managed, software delivery process tracking)
    const delivery_stage = data.delivery_stage && VALID_DELIVERY_STAGE.includes(data.delivery_stage)
      ? data.delivery_stage
      : undefined

    // Parse optional flow (implementation flow chosen by /pick-flow or agent)
    const VALID_FLOW = ['fix', 'dev', 'inline', 'quick-feature'] as const
    const flow: Feature['flow'] = data.flow && VALID_FLOW.includes(data.flow) ? data.flow : undefined

    // Parse required rank (P141: Unified Rank System)
    // Validate: positive finite number, truncate to 3 decimals
    let rank: number = 1000000 // Default for files without rank
    if (typeof data.rank === 'number' && Number.isFinite(data.rank)) {
      if (data.rank >= 0) {
        rank = Math.round(data.rank * 1000) / 1000 // Truncate to 3 decimals
      } else {
        console.warn(`Feature ${filename}: negative rank (${data.rank}), using default`)
      }
    } else if (data.rank !== undefined) {
      console.warn(`Feature ${filename}: invalid rank type (${data.rank}), using default`)
    }

    // Legacy field — kept in frontmatter but unused by UI
    const milestone: string | undefined =
      typeof data.milestone === 'string' && data.milestone ? data.milestone : undefined

    return {
      id: filename,
      path: filePath,
      title,
      status,
      type,
      blocked_by,
      size,
      workstream,
      milestone,
      hypothesis: data.hypothesis,
      delivery_stage,
      tags: Array.isArray(data.tags) ? data.tags : [],
      created: data.created,
      completed_at: data.completed_at instanceof Date
        ? data.completed_at.toISOString().split('T')[0]
        : data.completed_at,
      rank,
      prepped: !!data.prepped_date,
      locked_at: typeof data.locked_at === 'string' ? data.locked_at : undefined,
      flow,
      ...(isPrivate ? { private: true as const } : {}),
    }
  } catch (err) {
    console.error(`[kanban] parseFeatureFile failed for ${filePath}:`, err)
    return null
  }
}

// Recursively collect feature spec files under a directory (shared scanner rules).
async function collectFeatureFiles(rootDir: string, checkoutRoot: string): Promise<string[]> {
  const files: string[] = []
  if (!scanRootContained(rootDir, checkoutRoot)) return files
  async function scanDir(dir: string) {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
          // Skip folders using shared scanner-rules logic (P147: prevents drift like P137)
          if (!shouldSkipFolder(entry.name)) await scanDir(fullPath)
        } else if (entry.isFile() && !entry.isSymbolicLink() && isFeatureFile(entry.name)) {
          // Dirent reports a symlink as neither file nor directory, so a symlinked spec or a
          // symlinked subdirectory never reaches here: every file pushed is a real file under rootDir.
          files.push(fullPath)
        }
      }
    } catch (err) {
      const e = err as NodeJS.ErrnoException
      if (e?.code !== 'ENOENT') {
        console.error(`[kanban] scanDir failed for ${dir}:`, err)
      }
    }
  }
  await scanDir(rootDir)
  return files
}

function pNumberOf(id: string): string | null {
  const m = id.match(/^(p\d+)/i)
  return m ? m[1].toLowerCase() : null
}

// P1507: sensitive specs (frontmatter `disclosure: embargo`) never live on main.
// The main board also shows them, tagged private: (a) archived copies under
// <root>/.private/features/, (b) in-flight copies in live worktrees. Read-only here.
async function getPrivateFeatures(publicFeatures: Feature[]): Promise<Feature[]> {
  // Legacy public stubs (pN_security-review-pending.md) stand in for a spec that is
  // really private; the real private card replaces them. Ordinary public cards win.
  const isStub = (id: string) => /^p\d+_security-review-pending$/i.test(id)
  const stubs = new Set<string>()
  const seen = new Set<string>()
  for (const f of publicFeatures) {
    const n = pNumberOf(f.id)
    if (isStub(f.id) && n) {
      stubs.add(f.id)
      continue
    }
    seen.add(f.id)
    if (n) seen.add(n)
  }
  const out: Feature[] = []
  const accept = (f: Feature) => {
    const n = pNumberOf(f.id)
    if (seen.has(f.id) || (n && seen.has(n))) return
    seen.add(f.id)
    if (n) seen.add(n)
    out.push(f)
  }

  // (a) .private archive wins over a worktree copy of the same pN. The archive keeps
  // the branch blob byte for byte, so its frontmatter status is stale: anything under
  // done/ is finished by definition. The file itself is left untouched.
  const archiveRoot = join(DEFAULT_PROJECT_ROOT, '.private', 'features')
  const doneRoot = join(archiveRoot, 'done') + sep
  for (const file of await collectFeatureFiles(archiveRoot, DEFAULT_PROJECT_ROOT)) {
    const f = await parseFeatureFile(file, true)
    if (!f) continue
    if (file.startsWith(doneRoot)) f.status = 'all-done'
    accept(f)
  }

  // (b) embargoed specs in live worktrees keep their frontmatter status
  if (!WORKTREES_DISABLED) {
    for (const wt of getWorktrees()) {
      if (wt.path === DEFAULT_PROJECT_ROOT) continue
      for (const file of await collectFeatureFiles(getFeaturesDir(wt.path), wt.path)) {
        try {
          const { data } = parseFrontmatter(readFileSync(file, 'utf-8'))
          if (String(data.disclosure ?? '').trim().toLowerCase() !== 'embargo') continue
        } catch {
          continue
        }
        const f = await parseFeatureFile(file, true)
        if (f) accept(f)
      }
    }
  }

  // A stub is dropped from the board only when its real private spec is present.
  const replaced = new Set<string>()
  for (const f of out) {
    const n = pNumberOf(f.id)
    for (const stubId of stubs) if (pNumberOf(stubId) === n) replaced.add(stubId)
  }
  if (replaced.size) {
    for (let i = publicFeatures.length - 1; i >= 0; i--) {
      if (replaced.has(publicFeatures[i].id)) publicFeatures.splice(i, 1)
    }
  }
  return out
}

async function getFeatures(worktreePath?: string): Promise<Feature[]> {
  const features: Feature[] = []
  for (const file of await collectFeatureFiles(getFeaturesDir(worktreePath), worktreePath || DEFAULT_PROJECT_ROOT)) {
    const feature = await parseFeatureFile(file)
    if (feature) features.push(feature)
  }
  // Worktree boards are unchanged; only the main board mixes in private specs.
  if (!worktreePath) features.push(...(await getPrivateFeatures(features)))
  return features.sort((a, b) => a.id.localeCompare(b.id))
}

// Parse a single article file into an Article object
async function parseArticleFile(filePath: string): Promise<Article | null> {
  try {
    const content = readFileSync(filePath, 'utf-8')
    const { data, content: body } = parseFrontmatter(content)

    const titleMatch = body.match(/^#\s+(.+)$/m)
    const filename = basename(filePath, extname(filePath))
    const title = titleMatch?.[1] || filename

    const status: ArticleStatus = VALID_ARTICLE_STATUS.includes(data.status) ? data.status : 'idea'

    let rank: number = 1000000
    if (typeof data.rank === 'number' && Number.isFinite(data.rank) && data.rank >= 0) {
      rank = Math.round(data.rank * 1000) / 1000
    }

    return {
      id: filename,
      path: filePath,
      title,
      status,
      rank,
      tags: Array.isArray(data.tags) ? data.tags : [],
      published_at: typeof data.published_at === 'string' ? data.published_at : undefined,
    }
  } catch (error) {
    console.warn(`Failed to parse article ${filePath}:`, error)
    return null
  }
}

async function getArticles(worktreePath?: string): Promise<Article[]> {
  const articlesDir = getArticlesDir(worktreePath)
  const articles: Article[] = []

  try {
    const entries = await readdir(articlesDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.md') && /\ba\d+/.test(entry.name)) {
        const fullPath = join(articlesDir, entry.name)
        const rootDir = worktreePath || DEFAULT_PROJECT_ROOT
        if (isContainedRegularFile(rootDir, articlesDir, fullPath)) {
          const article = await parseArticleFile(fullPath)
          if (article) articles.push(article)
        }
      }
    }
  } catch {
    // Directory doesn't exist yet — return empty
  }

  return articles.sort((a, b) => a.id.localeCompare(b.id))
}

async function getCachedArticles(worktreePath?: string): Promise<Article[]> {
  const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
  const cached = articlesCacheByWorktree.get(cacheKey)
  if (cached) return cached
  const articles = await getArticles(worktreePath)
  articlesCacheByWorktree.set(cacheKey, articles)
  return articles
}

// GET /api/articles - list all articles from content/articles/
app.get('/api/articles', async (req, res) => {
  if (HIDDEN_PAGES.has('content')) return res.status(404).json({ error: 'Content page is hidden' })
  try {
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    if (req.query.refresh === 'true') {
      articlesCacheByWorktree.delete(worktreePath || DEFAULT_PROJECT_ROOT)
    }
    const articles = await getCachedArticles(worktreePath)
    res.json(articles)
  } catch (error) {
    console.error('GET /api/articles error:', error)
    res.status(500).json({ error: 'Failed to read articles' })
  }
})

// PATCH /api/articles/:id - update article status and/or rank
app.patch('/api/articles/:id', async (req, res) => {
  if (HIDDEN_PAGES.has('content')) return res.status(404).json({ error: 'Content page is hidden' })
  try {
    const { id } = req.params
    const { status, rank } = req.body
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath

    if (status !== undefined && !VALID_ARTICLE_STATUS.includes(status)) {
      return res.status(400).json({ error: 'Invalid article status value' })
    }
    if (rank !== undefined && (typeof rank !== 'number' || !Number.isFinite(rank) || rank < 0)) {
      return res.status(400).json({ error: 'Invalid rank value: must be a positive number' })
    }

    const articles = await getArticles(worktreePath)
    const article = articles.find((a) => a.id === id)
    if (!article) return res.status(404).json({ error: 'Article not found' })
    if (!isContainedRegularFile(wtCheck.root, getArticlesDir(worktreePath), article.path)) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    const content = containedIo.read(wtCheck.root, getArticlesDir(worktreePath), article.path)
    const { data, content: body } = parseFrontmatter(content)

    if (status !== undefined) data.status = status
    if (rank !== undefined) data.rank = Math.round(rank * 1000) / 1000
    if (status === 'published' && !data.published_at) {
      data.published_at = new Date().toISOString().split('T')[0]
    }

    containedIo.write(wtCheck.root, getArticlesDir(worktreePath), article.path, stringifyFrontmatter(body, data))

    // Invalidate cache
    articlesCacheByWorktree.delete(worktreePath || DEFAULT_PROJECT_ROOT)

    res.json({ success: true })
  } catch (error) {
    console.error('PATCH /api/articles/:id error:', error)
    res.status(500).json({ error: 'Failed to update article' })
  }
})

// ─── Opportunities (P962: CRM Pipeline) ──────────────────────────────────────

const VALID_OPPORTUNITY_STAGE: OpportunityStage[] = ['contacted', 'in-conversation', 'qualified', 'committed', 'active', 'closed']
const VALID_OPPORTUNITY_TYPE: OpportunityType[] = ['founder', 'coach', 'distribution-partner', 'investor']

const DEFAULT_OPPORTUNITIES_DIR = join(DEFAULT_PROJECT_ROOT, '.private', 'crm', 'opportunities')

function getOpportunitiesDir(worktreePath?: string): string {
  if (worktreePath) return join(worktreePath, '.private', 'crm', 'opportunities')
  return DEFAULT_OPPORTUNITIES_DIR
}

// Opportunities cache per worktree
const opportunitiesCacheByWorktree: Map<string, Opportunity[]> = new Map()

async function parseOpportunityFile(filePath: string): Promise<Opportunity | null> {
  try {
    const content = readFileSync(filePath, 'utf-8')
    const { data, content: body } = parseFrontmatter(content)

    const filename = basename(filePath, extname(filePath))

    // name: frontmatter name → first # heading → filename
    let name: string
    if (typeof data.name === 'string' && data.name) {
      name = data.name
    } else {
      const headingMatch = body.match(/^#\s+(.+)$/m)
      name = headingMatch?.[1] ?? filename
    }

    // type: valid OpportunityType or undefined
    const type: OpportunityType | undefined =
      data.type && VALID_OPPORTUNITY_TYPE.includes(data.type) ? data.type : undefined

    // stage: valid OpportunityStage, else default 'contacted'
    const stage: OpportunityStage =
      data.stage && VALID_OPPORTUNITY_STAGE.includes(data.stage) ? data.stage : 'contacted'

    // next_step, contact_ref: string or undefined
    const next_step: string | undefined = typeof data.next_step === 'string' ? data.next_step : undefined
    const contact_ref: string | undefined = typeof data.contact_ref === 'string' ? data.contact_ref : undefined

    // next_date: handle YAML date (Date object) AND quoted string → normalize to YYYY-MM-DD
    let next_date: string | undefined
    if (data.next_date instanceof Date) {
      next_date = data.next_date.toISOString().split('T')[0]
    } else if (typeof data.next_date === 'string' && data.next_date) {
      next_date = data.next_date
    }

    return { id: filename, path: filePath, name, type, stage, next_step, next_date, contact_ref }
  } catch (err) {
    console.error(`[kanban] parseOpportunityFile failed for ${filePath}:`, err)
    return null
  }
}

async function getOpportunities(worktreePath?: string): Promise<Opportunity[]> {
  const opportunitiesDir = getOpportunitiesDir(worktreePath)
  const opportunities: Opportunity[] = []

  try {
    const entries = await readdir(opportunitiesDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.md')) {
        const fullPath = join(opportunitiesDir, entry.name)
        const rootDir = worktreePath || DEFAULT_PROJECT_ROOT
        if (isContainedRegularFile(rootDir, opportunitiesDir, fullPath)) {
          const opp = await parseOpportunityFile(fullPath)
          if (opp) opportunities.push(opp)
        }
      }
    }
  } catch {
    // Directory doesn't exist yet — return empty
  }

  return opportunities.sort((a, b) => a.id.localeCompare(b.id))
}

async function getCachedOpportunities(worktreePath?: string): Promise<Opportunity[]> {
  const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
  const cached = opportunitiesCacheByWorktree.get(cacheKey)
  if (cached) return cached
  const opportunities = await getOpportunities(worktreePath)
  opportunitiesCacheByWorktree.set(cacheKey, opportunities)
  return opportunities
}

// GET /api/opportunities — list all CRM opportunities
app.get('/api/opportunities', async (req, res) => {
  try {
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    if (req.query.refresh === 'true') {
      opportunitiesCacheByWorktree.delete(worktreePath || DEFAULT_PROJECT_ROOT)
    }
    const opportunities = await getCachedOpportunities(worktreePath)
    res.json(opportunities)
  } catch (error) {
    console.error('GET /api/opportunities error:', error)
    res.status(500).json({ error: 'Failed to read opportunities' })
  }
})

// PATCH /api/opportunities/:id — update stage
app.patch('/api/opportunities/:id', async (req, res) => {
  try {
    const { id } = req.params
    const { stage } = req.body
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath

    if (stage !== undefined && !VALID_OPPORTUNITY_STAGE.includes(stage)) {
      return res.status(400).json({ error: 'Invalid stage value' })
    }

    // Fresh disk scan (not cache) so a file created since the last GET is found
    // — mirrors the article PATCH endpoint.
    const opportunities = await getOpportunities(worktreePath)
    const opp = opportunities.find((o) => o.id === id)
    if (!opp) return res.status(404).json({ error: 'Opportunity not found' })

    if (!isContainedRegularFile(wtCheck.root, getOpportunitiesDir(worktreePath), opp.path)) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    const content = containedIo.read(wtCheck.root, getOpportunitiesDir(worktreePath), opp.path)
    const { data, content: body } = parseFrontmatter(content)

    if (stage !== undefined) data.stage = stage

    containedIo.write(wtCheck.root, getOpportunitiesDir(worktreePath), opp.path, stringifyFrontmatter(body, data))

    // Invalidate cache so the next GET rescans disk and reflects all field
    // changes (not just stage) — mirrors the article PATCH endpoint.
    const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
    opportunitiesCacheByWorktree.delete(cacheKey)

    res.json({ success: true })
  } catch (error) {
    console.error('PATCH /api/opportunities/:id error:', error)
    res.status(500).json({ error: 'Failed to update opportunity' })
  }
})

// GET /api/opportunities/:id/content - get opportunity body (notes) + frontmatter
app.get('/api/opportunities/:id/content', async (req, res) => {
  try {
    const { id } = req.params
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    const opportunities = await getOpportunities(worktreePath)
    const opp = opportunities.find((o) => o.id === id)

    if (!opp) {
      return res.status(404).json({ error: 'Opportunity not found' })
    }

    if (!isContainedRegularFile(wtCheck.root, getOpportunitiesDir(worktreePath), opp.path)) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    const rawContent = containedIo.read(wtCheck.root, getOpportunitiesDir(worktreePath), opp.path)
    const { data: frontmatter, content } = parseFrontmatter(rawContent)
    res.json({ frontmatter, content })
  } catch (error) {
    console.error('GET /api/opportunities/:id/content error:', error)
    res.status(500).json({ error: 'Failed to read file' })
  }
})

// GET /api/worktrees - list all git worktrees
app.get('/api/worktrees', (_req, res) => {
  try {
    const worktrees = getWorktrees()
    res.json(worktrees)
  } catch {
    res.status(500).json({ error: 'Failed to list worktrees' })
  }
})

// GET /api/config - runtime config for the client (ports, hidden pages/columns,
// features dir, worktree-disabled flag). Read once on app mount.
app.get('/api/config', (_req, res) => {
  res.json({
    apiPort: KANBAN_CONFIG.ports.api,
    frontendPort: KANBAN_CONFIG.ports.frontend,
    featuresDir: FEATURES_DIR_NAME,
    hidePages: Array.from(HIDDEN_PAGES),
    hideColumns: Array.from(HIDDEN_COLUMNS),
    disableWorktrees: WORKTREES_DISABLED,
    title: KANBAN_TITLE,
    faviconEmoji: KANBAN_FAVICON_EMOJI,
    wipLimits: WIP_LIMITS,
    inboxEnabled: inboxEnabled(),
    dayEnabled: dayEnabled(),
    repliesEnabled: repliesEnabled(),
    extraLinks: EXTRA_LINKS,
  })
})

// GET /api/features - list all features
// Query param: ?worktree=/path/to/worktree
// Query param: ?refresh=true - clear cache before fetching
app.get('/api/features', async (req, res) => {
  try {
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    const refresh = req.query.refresh === 'true'

    // Clear cache if refresh requested
    if (refresh) {
      const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
      featuresCacheByWorktree.delete(cacheKey)
      contentCache.clear()
    }

    const features = await getCachedFeatures(worktreePath)
    res.json(features)
  } catch (err) {
    console.error('[kanban] GET /api/features failed:', err)
    res.status(500).json({ error: 'Failed to read features' })
  }
})

// PATCH /api/features/:id - update feature fields
// Supports: status, rank, type, size, tags, blocked_by, workstream, hypothesis, delivery_stage
// Query param: ?worktree=/path/to/worktree
app.patch('/api/features/:id', async (req, res) => {
  try {
    const { id } = req.params
    const {
      status,
      rank,
      type,
      size,
      tags,
      blocked_by,
      workstream,
      hypothesis,
      delivery_stage,
      lock,
    } = req.body
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath

    // Validate enum fields
    if (status && !VALID_STATUS.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' })
    }
    if (type !== undefined && type !== null && !VALID_TYPE.includes(type)) {
      return res.status(400).json({ error: 'Invalid type value' })
    }
    if (size !== undefined && size !== null && !VALID_SIZE.includes(size)) {
      return res.status(400).json({ error: 'Invalid size value' })
    }
    if (delivery_stage !== undefined && delivery_stage !== null && !VALID_DELIVERY_STAGE.includes(delivery_stage)) {
      return res.status(400).json({ error: 'Invalid delivery_stage value' })
    }

    // Validate rank (P141: must be positive finite number if provided)
    if (rank !== undefined && rank !== null) {
      if (typeof rank !== 'number' || !Number.isFinite(rank) || rank < 0) {
        return res.status(400).json({ error: 'Invalid rank value: must be a positive number' })
      }
    }

    // Find the feature file
    const features = await getFeatures(worktreePath)
    const feature = features.find((f) => f.id === id)

    if (!feature) {
      return res.status(404).json({ error: 'Feature not found' })
    }

    // P1507: private cards are read-only on the main board. Their files sit outside
    // the board's write paths (a worktree's own board, or the private archive).
    if (feature.private) {
      return res.status(403).json({
        error: 'private spec: change it on its worktree board, or it is archived',
      })
    }

    if (!isContainedRegularFile(wtCheck.root, getFeaturesDir(worktreePath), feature.path)) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    // Destination containment, before anything is written (frontmatter or move).
    {
      const fDir = getFeaturesDir(worktreePath)
      const inDone = feature.path.includes('/done/')
      const inArchive = feature.path.includes('/archive/')
      let destDir: string | null = null
      if (status === 'done' && !inDone) destDir = join(fDir, 'done')
      else if (status === 'rejected' && !inArchive) destDir = join(fDir, 'archive')
      else if (status && status !== 'done' && status !== 'rejected' && (inDone || inArchive)) destDir = fDir
      if (destDir && !isContainedMoveDir(wtCheck.root, destDir)) {
        return res.status(403).json({ error: 'Move destination not allowed' })
      }
    }
    // Read current file
    const content = containedIo.read(wtCheck.root, getFeaturesDir(worktreePath), feature.path)
    const { data, content: body } = parseFrontmatter(content)

    const oldStatus = data.status

    // Update frontmatter - only update fields that are explicitly provided
    if (status !== undefined) data.status = status
    if (rank !== undefined) {
      // Truncate to 3 decimals
      data.rank = Math.round(rank * 1000) / 1000
    }

    // Handle nullable enum fields (null = remove from frontmatter)
    if (type !== undefined) {
      if (type === null) delete data.type
      else data.type = type
    }
    if (size !== undefined) {
      if (size === null) delete data.size
      else data.size = size
    }

    // Handle array fields
    if (tags !== undefined) {
      if (Array.isArray(tags) && tags.length === 0) delete data.tags
      else data.tags = tags
    }
    if (blocked_by !== undefined) {
      if (Array.isArray(blocked_by) && blocked_by.length === 0) delete data.blocked_by
      else data.blocked_by = blocked_by
    }

    // Handle text fields (empty string = remove)
    if (workstream !== undefined) {
      if (workstream === '' || workstream === null) delete data.workstream
      else data.workstream = workstream
    }
    if (hypothesis !== undefined) {
      if (hypothesis === '' || hypothesis === null) delete data.hypothesis
      else data.hypothesis = hypothesis
    }
    if (delivery_stage !== undefined) {
      if (delivery_stage === '' || delivery_stage === null) delete data.delivery_stage
      else data.delivery_stage = delivery_stage
    }

    // Handle completed_at based on status transition
    if (status === 'done' && oldStatus !== 'done') {
      // Moving TO done: set completed_at to today
      data.completed_at = new Date().toISOString().split('T')[0] // YYYY-MM-DD
    } else if (status && status !== 'done' && oldStatus === 'done') {
      // Moving OUT of done: clear completed_at
      delete data.completed_at
    }

    // Lock status against automated overrides: record that a human set this manually.
    // Scripted callers (e.g. /prioritize) pass `lock: false` so a batch reprioritization
    // does not masquerade as a founder's manual lock (P1341). Absent = lock, as the UI expects.
    const shouldLock = status !== undefined && lock !== false
    if (shouldLock) {
      data.locked_at = new Date().toISOString()
    }

    // Write to file
    const newContent = stringifyFrontmatter(body, data)
    containedIo.write(wtCheck.root, getFeaturesDir(worktreePath), feature.path, newContent)

    // Invalidate content cache for this file
    contentCache.delete(feature.path)

    // Update cache directly (faster than invalidating)
    const cacheKey = worktreePath || DEFAULT_PROJECT_ROOT
    const cachedFeatures = featuresCacheByWorktree.get(cacheKey)
    if (cachedFeatures) {
      const cachedFeature = cachedFeatures.find((f) => f.id === id)
      if (cachedFeature) {
        if (status !== undefined) cachedFeature.status = status
        if (rank !== undefined) cachedFeature.rank = data.rank
        if (type !== undefined) cachedFeature.type = type === null ? undefined : type
        if (size !== undefined) cachedFeature.size = size === null ? undefined : size
        if (tags !== undefined) cachedFeature.tags = tags || []
        if (blocked_by !== undefined) cachedFeature.blocked_by = blocked_by || undefined
        if (workstream !== undefined)
          cachedFeature.workstream = workstream === '' || workstream === null ? undefined : workstream
        if (hypothesis !== undefined)
          cachedFeature.hypothesis =
            hypothesis === '' || hypothesis === null ? undefined : hypothesis
        if (delivery_stage !== undefined)
          cachedFeature.delivery_stage =
            delivery_stage === '' || delivery_stage === null ? undefined : delivery_stage
        if (status === 'done' && oldStatus !== 'done') {
          cachedFeature.completed_at = data.completed_at
        } else if (status && status !== 'done' && oldStatus === 'done') {
          cachedFeature.completed_at = undefined
        }
        if (shouldLock) {
          cachedFeature.locked_at = data.locked_at
        }
        // Keep prepped in sync with frontmatter
        cachedFeature.prepped = !!data.prepped_date
      }
    }

    // Move files to correct folder based on status.
    // Also stage the move in git (spawnSync, no shell) so HEAD stays in sync.
    // Without git staging, HEAD retains both old and new paths; any git
    // checkout/pull restores the old copy, making the card appear to revert.
    const moveAndStage = async (oldPath: string, newPath: string) => {
      // Rename the resolved real paths (validated source, validated destination dir), then stage that.
      const movedTo = await containedIo.move(wtCheck.root, getFeaturesDir(worktreePath), oldPath, newPath)
      // Best-effort: if git staging fails the file move still succeeded
      spawnSync('git', ['add', '--', movedTo], { cwd: DEFAULT_PROJECT_ROOT, stdio: 'ignore' })
      spawnSync('git', ['rm', '--cached', '--', oldPath], { cwd: DEFAULT_PROJECT_ROOT, stdio: 'ignore' })
    }

    const featuresDir = getFeaturesDir(worktreePath)
    const isInDone = feature.path.includes('/done/')
    const isInArchive = feature.path.includes('/archive/')
    const isInSubfolder = isInDone || isInArchive

    if (status === 'done' && !isInDone) {
      await mkdir(join(featuresDir, 'done'), { recursive: true })
      const newPath = join(featuresDir, 'done', basename(feature.path))
      await moveAndStage(feature.path, newPath)
      if (cachedFeatures) {
        const cachedFeature = cachedFeatures.find((f) => f.id === id)
        if (cachedFeature) cachedFeature.path = newPath
      }
    } else if (status === 'rejected' && !isInArchive) {
      await mkdir(join(featuresDir, 'archive'), { recursive: true })
      const newPath = join(featuresDir, 'archive', basename(feature.path))
      await moveAndStage(feature.path, newPath)
      if (cachedFeatures) {
        const cachedFeature = cachedFeatures.find((f) => f.id === id)
        if (cachedFeature) cachedFeature.path = newPath
      }
    } else if (status && status !== 'done' && status !== 'rejected' && isInSubfolder) {
      // Moving out of done/ or archive/ back to active
      const newPath = join(featuresDir, basename(feature.path))
      await moveAndStage(feature.path, newPath)
      if (cachedFeatures) {
        const cachedFeature = cachedFeatures.find((f) => f.id === id)
        if (cachedFeature) cachedFeature.path = newPath
      }
    }

    // Return updated feature data
    res.json({
      success: true,
      feature: cachedFeatures?.find((f) => f.id === id) || feature,
    })
  } catch (error) {
    console.error('Update error:', error)
    res.status(500).json({ error: 'Failed to update feature' })
  }
})

// GET /api/features/:id/content - get file content for preview
// Query param: ?worktree=/path/to/worktree
// Returns: { frontmatter: {...}, content: "..." } - content is markdown body without frontmatter
app.get('/api/features/:id/content', async (req, res) => {
  try {
    const { id } = req.params
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    const features = await getCachedFeatures(worktreePath)
    const feature = features.find((f) => f.id === id)

    if (!feature) {
      return res.status(404).json({ error: 'Feature not found' })
    }

    // Containment first, on every request: the file may have been swapped for a symlink since it
    // was cached, and a cache hit must not skip the check.
    const contained = feature.private
      ? isContainedPrivateFile(feature.path)
      : isContainedRegularFile(wtCheck.root, getFeaturesDir(worktreePath), feature.path)
    if (!contained) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    const cached = contentCache.get(feature.path)
    if (cached) {
      return res.json(cached)
    }

    // Parse and cache
    const rawContent = feature.private
      ? readPrivateFile(feature.path)
      : containedIo.read(wtCheck.root, getFeaturesDir(worktreePath), feature.path)
    const { data: frontmatter, content } = parseFrontmatter(rawContent)
    const result = { frontmatter, content }
    contentCache.set(feature.path, result)
    res.json(result)
  } catch {
    res.status(500).json({ error: 'Failed to read file' })
  }
})

// GET /api/articles/:id/content - get article body for preview
app.get('/api/articles/:id/content', async (req, res) => {
  if (HIDDEN_PAGES.has('content')) return res.status(404).json({ error: 'Content page is hidden' })
  try {
    const { id } = req.params
    const wtCheck = resolveAllowedLocalWorktree(req.query.worktree as string | undefined)
    if (!wtCheck.ok) return res.status(wtCheck.status).json({ error: wtCheck.error })
    const worktreePath = wtCheck.worktreePath
    const articles = await getArticles(worktreePath)
    const article = articles.find((a) => a.id === id)

    if (!article) {
      return res.status(404).json({ error: 'Article not found' })
    }

    if (!isContainedRegularFile(wtCheck.root, getArticlesDir(worktreePath), article.path)) {
      return res.status(403).json({ error: 'Path not allowed' })
    }
    const cached = contentCache.get(article.path)
    if (cached) return res.json(cached)

    const rawContent = containedIo.read(wtCheck.root, getArticlesDir(worktreePath), article.path)
    const { data: frontmatter, content } = parseFrontmatter(rawContent)
    const result = { frontmatter, content }
    contentCache.set(article.path, result)
    res.json(result)
  } catch (error) {
    console.error('GET /api/articles/:id/content error:', error)
    res.status(500).json({ error: 'Failed to read file' })
  }
})

// POST /api/open - open file in VS Code
app.post('/api/open', (req, res) => {
  const { path: filePath } = req.body
  if (!filePath) {
    return res.status(400).json({ error: 'Path required' })
  }

  // Security: only allow opening files in known worktree features directories.
  // realpathSync follows symlinks (resolve() only normalizes the string), so a
  // symlink planted inside an allowed dir can't smuggle the open to its target.
  // Open the resolved path, not the raw input, so the check and the action agree.
  const worktrees = getWorktrees()

  // Every worktree contributes both its raw path and its realpath as allowlist
  // bases. The realpath arm is what lets a legitimate file through when the
  // worktree dir is itself a symlink (on macOS /var vs /private/var); the raw
  // arm is what lets the pre-realpath check below run without false 403s.
  const allowedBases: string[] = []
  for (const wt of worktrees) {
    allowedBases.push(wt.path)
    try {
      const real = realpathSync(wt.path)
      if (real !== wt.path) allowedBases.push(real)
    } catch { /* worktree gone; its raw path arm still applies */ }
  }

  const isAllowedPath = (candidate: string) =>
    allowedBases.some((base) => {
      const allowedFeatures = join(base, FEATURES_DIR_NAME) + sep
      const allowedArticles = join(base, 'content', 'articles') + sep
      const allowedOpps = join(base, '.private', 'crm', 'opportunities') + sep
      return candidate.startsWith(allowedFeatures) ||
             candidate.startsWith(allowedArticles) ||
             candidate.startsWith(allowedOpps) ||
             candidate === join(base, FEATURES_DIR_NAME)
    })

  // Stage 1 — AUTHORISE BEFORE TOUCHING THE FILESYSTEM. resolve() normalises the
  // string (killing ../ segments) without asking whether the file exists.
  //
  // The order matters for more than the test that caught it. realpathSync used to
  // run first and answer 404 for anything absent, which made /api/open an
  // existence oracle for the whole filesystem: 404 meant "absent", 403 meant
  // "present but not allowed", for any absolute path a caller cared to send.
  // Answering 403 uniformly for everything outside the allowlist closes that, and
  // it is also what makes the `+ sep` boundary observable — a request for
  // <worktree>/features-evil/bad.sh is now refused as unauthorised rather than
  // accidentally refused as missing.
  if (!isAllowedPath(resolve(filePath))) {
    return res.status(403).json({ error: 'Path not allowed' })
  }

  // Stage 2 — resolve symlinks, then re-check. resolve() only normalises the
  // string, so without this a symlink planted inside an allowed dir could still
  // smuggle the open to a target outside it. Open the resolved path, not the raw
  // input, so the check and the action agree.
  let resolvedPath: string
  try {
    resolvedPath = realpathSync(filePath)
  } catch {
    return res.status(404).json({ error: 'File not found' })
  }

  if (!isAllowedPath(resolvedPath)) {
    return res.status(403).json({ error: 'Path not allowed' })
  }

  // Dry run: report the allowlist verdict without spawning an editor. Tests
  // exercise this endpoint against a live server, and `code -r` reuses the
  // user's real VS Code window AND raises it — so without this the suite
  // hijacks the screen of whoever runs it. Read at request time, not
  // module-load, so a statically-imported app can opt in from beforeAll.
  if (process.env.KANBAN_OPEN_DRY_RUN === 'true') {
    return res.json({ success: true, dryRun: true })
  }

  openInVSCode(['-r', resolvedPath], res)
})

// VS Code only. The `code` CLI may not be symlinked onto PATH, so fall back
// to the binary bundled inside the VS Code app. Both invoke VS Code — never
// another editor. Report what was tried on failure so it's diagnosable.
function openInVSCode(args: string[], res: express.Response) {
  const VSCODE_BUNDLED = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
  const candidates = ['code', VSCODE_BUNDLED]
  const tryEditor = (i: number) => {
    if (i >= candidates.length) {
      console.error(`Failed to open file — VS Code CLI not found (tried: ${candidates.join(', ')})`)
      return res.status(500).json({ error: 'VS Code CLI not found. Install it via VS Code: Cmd+Shift+P → "Shell Command: Install \'code\' command in PATH".' })
    }
    execFile(candidates[i], args, (error) => {
      if (error) return tryEditor(i + 1)
      res.json({ success: true })
    })
  }
  tryEditor(0)
}

// P1317: inbox cards. `-g path:line` is what lets the editor land on the entry's
// heading — the generic /api/open above has no way to target a line.
registerInboxRoutes(app, DEFAULT_PROJECT_ROOT, (target, res) => openInVSCode(['-r', '-g', target], res))

// P1399: the Day page — /day runs and the founder's decisions. Off unless KANBAN_DAY_DIR is set.
registerDayRoutes(app)
// P1873: the Inbox and Campaigns pages, enabled only by KANBAN_CAMPAIGNS_CMD (.private/kanban.env)
registerRepliesRoutes(app)
// P1669: the Analytics tab's public Mixpanel boards, links read from .env.local per request.
registerMixpanelBoardRoutes(app)
// P1756: opt-in read-only remote worktrees (e.g. cp-devbox) via forced-command SSH.
registerRemoteWorktreeRoutes(app)

// GET /api/weekly - read weekly commitment from ~/.claude_weekly_last_run
app.get('/api/weekly', (_req, res) => {
  try {
    const homedir = process.env.HOME || ''
    const raw = readFileSync(join(homedir, '.claude_weekly_last_run'), 'utf-8')
    const result: Record<string, string> = {}
    for (const line of raw.split('\n')) {
      const m = line.match(/^(\w+):\s*(.+)/)
      if (m) result[m[1]] = m[2].trim()
    }
    if (!result.date) return res.json(null)
    res.json(result)
  } catch {
    res.json(null)
  }
})

export { app }

if (process.env.NODE_ENV !== 'test') {
  const PORT = KANBAN_CONFIG.ports.api
  // Loopback only (P1317). With no host, Node listens on every interface, which put
  // this API — the opportunities board and now private inbox titles — on the LAN.
  // The vite proxy targets 127.0.0.1 to match.
  const HOST = '127.0.0.1'
  app.listen(PORT, HOST, () => {
    console.log(`Kanban API running on http://${HOST}:${PORT}`)
    const worktrees = getWorktrees()
    console.log(`Available worktrees:`)
    worktrees.forEach((wt) => {
      console.log(`  ${wt.isCurrent ? '* ' : '  '}${wt.branch} → ${wt.path}`)
    })
  })
}
