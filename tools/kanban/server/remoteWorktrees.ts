import type { Express } from 'express'
import { execFile } from 'child_process'
import { homedir } from 'os'
import { join } from 'path'
import type { Feature, Status, FeatureType, DeliveryStage } from '../src/lib/types'
import { VALID_STATUS, VALID_TYPE, VALID_DELIVERY_STAGE } from '../lib/scanner-rules'

export interface RemoteHostConfig {
  host: string
  sshTarget: string
  sshKeyPath: string
}

export interface RemoteWorktree {
  id: string // opaque host-qualified ID, e.g. "devbox:w1"
  host: string
  slot: string
  branch: string
  label: string
  readOnly: true
  truncated?: boolean // the collector dropped features to fit its size cap
}

export interface RemoteHostStatus {
  host: string
  status: 'online' | 'offline' | 'busy'
  error?: string
  checkedAt: string
  worktrees: RemoteWorktree[]
}

interface CachedEntry<T> {
  value: T
  expiresAt: number
}

const HOST_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
const SLOT_RE = /^(main|w[0-9]+)$/
const SPEC_ID_RE = /^p[0-9]{1,6}(_[A-Za-z0-9._-]{1,120})?$/
const REMOTE_WT_ID_RE = /^([a-z0-9][a-z0-9_-]{0,31}):(main|w[0-9]+)$/
const BRANCH_RE = /^[A-Za-z0-9._/-]+$/
// First char must not be '-': an ssh target starting with '-' is parsed as an option (ProxyCommand etc.).
const SSH_TARGET_RE = /^[A-Za-z0-9_][A-Za-z0-9._@:-]*$/

const REMOTE_CACHE_TTL_MS = 30_000
const REMOTE_SSH_TIMEOUT_MS = 10_000
const MAX_LIST_BUFFER = 1024 * 1024 // 1 MiB
const MAX_SPEC_BUFFER = 512 * 1024 // 512 KiB

type RemoteExecFn = (
  cfg: RemoteHostConfig,
  command: string,
  opts: { timeoutMs: number; maxBuffer: number }
) => Promise<string>

function expandHome(p: string): string {
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return p
}

const defaultRemoteExec: RemoteExecFn = (cfg, command, opts) =>
  new Promise<string>((resolve, reject) => {
    const args = [
      '-i',
      expandHome(cfg.sshKeyPath),
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'BatchMode=yes',
      '-o',
      'StrictHostKeyChecking=accept-new',
      '-o',
      'ConnectTimeout=5',
      '--', // end of options: the target can never be read as an option
      cfg.sshTarget,
      command,
    ]
    execFile(
      'ssh',
      args,
      { timeout: opts.timeoutMs, maxBuffer: opts.maxBuffer, encoding: 'utf-8' },
      (err, stdout) => {
        if (err) return reject(err)
        resolve(stdout)
      }
    )
  })

let remoteExecImpl: RemoteExecFn = defaultRemoteExec

// Test seams (hermetic tests only)
export function setRemoteExecForTests(fn: RemoteExecFn | null): void {
  remoteExecImpl = fn ?? defaultRemoteExec
}

const listCache = new Map<string, CachedEntry<{ status: RemoteHostStatus; featuresBySlot: Map<string, Feature[]> }>>()
type ListValue = { status: RemoteHostStatus; featuresBySlot: Map<string, Feature[]> }
const lastGoodList = new Map<string, ListValue>()
const listInFlight = new Map<string, Promise<{ status: RemoteHostStatus; featuresBySlot: Map<string, Feature[]> }>>()
type SpecValue = { frontmatter: Record<string, unknown>; content: string }
type SpecCacheEntry = CachedEntry<SpecValue> & { error?: string; errorKind?: SpecErrorKind }
const specCache = new Map<string, SpecCacheEntry>()
const specInFlight = new Map<string, Promise<{ frontmatter: Record<string, unknown>; content: string }>>()

const hostActive = new Map<string, number>()
const lastListAttempt = new Map<string, number>()

export function clearRemoteCachesForTests(): void {
  listCache.clear()
  lastGoodList.clear()
  listInFlight.clear()
  specCache.clear()
  specInFlight.clear()
  hostActive.clear()
  lastListAttempt.clear()
}

export function remoteCacheSizesForTests(): { list: number; spec: number } {
  return { list: listCache.size, spec: specCache.size }
}

// Host-wide bound on SSH: at most HOST_MAX_CONCURRENT calls in flight per host, whatever the route or
// spec id. Over the cap the call fails fast with RemoteBusyError (503, never cached).
const HOST_MAX_CONCURRENT = 2
const MIN_REFRESH_INTERVAL_MS = 5_000 // refresh=true cannot reach ssh more often than this per host
const MAX_SPEC_CACHE_ENTRIES = 100

type SpecErrorKind = 'missing' | 'offline'
class RemoteSpecError extends Error {
  constructor(public kind: SpecErrorKind, message: string) {
    super(message)
  }
}

class RemoteBusyError extends Error {
  constructor() {
    super('remote host busy')
  }
}

async function runSsh(cfg: RemoteHostConfig, command: string, opts: { timeoutMs: number; maxBuffer: number }): Promise<string> {
  const active = hostActive.get(cfg.host) ?? 0
  if (active >= HOST_MAX_CONCURRENT) throw new RemoteBusyError()
  hostActive.set(cfg.host, active + 1)
  try {
    return await remoteExecImpl(cfg, command, opts)
  } finally {
    hostActive.set(cfg.host, (hostActive.get(cfg.host) ?? 1) - 1)
  }
}

function setSpecCache(key: string, entry: SpecCacheEntry): void {
  const now = Date.now()
  for (const [k, v] of specCache) if (v.expiresAt <= now) specCache.delete(k)
  specCache.delete(key)
  specCache.set(key, entry)
  while (specCache.size > MAX_SPEC_CACHE_ENTRIES) {
    const oldest = specCache.keys().next().value
    if (oldest === undefined) break
    specCache.delete(oldest)
  }
}

export function parseRemoteHostsConfig(raw = process.env.KANBAN_REMOTE_HOSTS ?? ''): RemoteHostConfig[] {
  const out: RemoteHostConfig[] = []
  const seen = new Set<string>()
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) continue
    const host = trimmed.slice(0, eqIdx).trim()
    const rhs = trimmed.slice(eqIdx + 1).trim()
    if (!HOST_ID_RE.test(host) || seen.has(host)) continue
    const [targetRaw, keyRaw] = rhs.split('|')
    const sshTarget = (targetRaw ?? '').trim()
    if (!sshTarget || !SSH_TARGET_RE.test(sshTarget)) continue
    const sshKeyPath = (keyRaw ?? '').trim() || '~/.ssh/id_ed25519_devbox_kanban_ro'
    // A key path starting with '-' would be parsed as an ssh option.
    if (sshKeyPath.startsWith('-') || /[\s\0]/.test(sshKeyPath)) continue
    seen.add(host)
    out.push({ host, sshTarget, sshKeyPath })
  }
  return out
}

export function isRemoteWorktreeId(value: string | undefined): boolean {
  if (!value) return false
  return REMOTE_WT_ID_RE.test(value)
}

function sanitizeText(raw: unknown, maxLen = 200): string {
  if (typeof raw !== 'string') return ''
  // Plain-text only. Remote text is untrusted and is never interpreted as HTML or shell, so rather than
  // trying to parse tags (bypassable with unclosed or nested ones) drop every angle bracket, control
  // character, backtick and `$(` outright.
  const noCtrl = Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : ch
  }).join('')
  return noCtrl
    .replace(/[<>`]/g, '')
    .replace(/\$\(/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

// Multi-line body: same character removal as sanitizeText but newlines and tabs survive.
function sanitizeBody(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return ''
  const kept = Array.from(raw.slice(0, maxLen), (ch) => {
    const code = ch.charCodeAt(0)
    if (ch === '\n' || ch === '\t') return ch
    return code < 32 || code === 127 ? ' ' : ch
  }).join('')
  return kept.replace(/\r/g, '').replace(/[<>`]/g, '').replace(/\$\(/g, '')
}

// Frontmatter values may be nested: sanitize every string, keep finite numbers and booleans, drop the rest.
function sanitizeValue(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return sanitizeText(v, 240)
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean' || v === null) return v
  if (depth >= 3) return null
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => sanitizeValue(x, depth + 1))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 50)) {
      if (/^[A-Za-z0-9_]+$/.test(k)) out[k] = sanitizeValue(x, depth + 1)
    }
    return out
  }
  return null
}

// Python's json emits bare NaN/Infinity for non-finite floats, which is not valid JSON. One such rank must not
// take the whole host offline, so turn those bare tokens into null (the feature falls back to rank 999).
function parseRemoteJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch (err) {
    const fixed = stdout.replace(/([:[,]\s*)(?:-?Infinity|NaN)(?=\s*[,}\]])/g, '$1null')
    if (fixed === stdout) throw err
    return JSON.parse(fixed)
  }
}

function sanitizeBranch(raw: unknown): string {
  if (typeof raw !== 'string') return 'invalid-branch'
  const s = raw.trim()
  if (!s || !BRANCH_RE.test(s) || s.includes('..')) return 'invalid-branch'
  return s.slice(0, 120)
}

function sanitizeRemoteFeature(host: string, slot: string, item: Record<string, unknown>): Feature | null {
  const idRaw = typeof item.id === 'string' ? item.id.trim() : ''
  if (!SPEC_ID_RE.test(idRaw)) return null

  const title = sanitizeText(item.title, 200) || idRaw
  const statusRaw = typeof item.status === 'string' ? item.status.trim() : 'backlog'
  const status: Status = VALID_STATUS.includes(statusRaw as Status) ? (statusRaw as Status) : 'backlog'
  const typeRaw = typeof item.type === 'string' ? item.type.trim() : ''
  const type: FeatureType | undefined = VALID_TYPE.includes(typeRaw as FeatureType)
    ? (typeRaw as FeatureType)
    : undefined
  const dsRaw = typeof item.delivery_stage === 'string' ? item.delivery_stage.trim() : ''
  const delivery_stage: DeliveryStage | undefined = VALID_DELIVERY_STAGE.includes(dsRaw as DeliveryStage)
    ? (dsRaw as DeliveryStage)
    : undefined
  const rankRaw = typeof item.rank === 'number' && Number.isFinite(item.rank) && item.rank >= 0 ? item.rank : 999
  const tags = Array.isArray(item.tags)
    ? item.tags.map((t) => sanitizeText(t, 48)).filter(Boolean).slice(0, 20)
    : []
  const workstream = sanitizeText(item.workstream, 64) || undefined
  const completedRaw = typeof item.completed_at === 'string' ? item.completed_at.trim() : ''
  const completed_at = /^\d{4}-\d{2}-\d{2}$/.test(completedRaw) ? completedRaw : undefined

  return {
    id: idRaw,
    path: `remote://${host}/${slot}/${idRaw}`,
    title,
    status,
    type,
    workstream,
    delivery_stage,
    tags,
    rank: Math.round(rankRaw * 1000) / 1000,
    ...(completed_at ? { completed_at } : {}),
    remoteReadOnly: true,
    remoteHost: host,
    remoteSlot: slot,
  }
}

async function fetchHostList(
  cfg: RemoteHostConfig,
  forceRefresh = false
): Promise<{ status: RemoteHostStatus; featuresBySlot: Map<string, Feature[]> }> {
  const now = Date.now()
  const cached = listCache.get(cfg.host)
  const recentlyTried = now - (lastListAttempt.get(cfg.host) ?? 0) < MIN_REFRESH_INTERVAL_MS
  if (cached && cached.expiresAt > now && (!forceRefresh || recentlyTried)) return cached.value
  const prevAttempt = lastListAttempt.get(cfg.host)
  lastListAttempt.set(cfg.host, now)

  const pending = listInFlight.get(cfg.host)
  if (pending) return pending

  const promise = (async () => {
    const checkedAt = new Date().toISOString()
    try {
      const stdout = await runSsh(cfg, 'list', {
        timeoutMs: REMOTE_SSH_TIMEOUT_MS,
        maxBuffer: MAX_LIST_BUFFER,
      })
      const parsed = parseRemoteJson(stdout) as { worktrees?: unknown[] }
      const worktrees: RemoteWorktree[] = []
      const featuresBySlot = new Map<string, Feature[]>()

      for (const rawWt of Array.isArray(parsed.worktrees) ? parsed.worktrees : []) {
        if (!rawWt || typeof rawWt !== 'object') continue
        const wtObj = rawWt as Record<string, unknown>
        const slot = typeof wtObj.slot === 'string' ? wtObj.slot.trim() : ''
        if (!SLOT_RE.test(slot)) continue
        const branch = sanitizeBranch(wtObj.branch)
        const id = `${cfg.host}:${slot}`
        worktrees.push({
          id,
          host: cfg.host,
          slot,
          branch,
          label: `[${cfg.host}] ${slot} · ${branch}`,
          readOnly: true,
          ...(wtObj.truncated === true ? { truncated: true } : {}),
        })
        const features: Feature[] = []
        if (Array.isArray(wtObj.features)) {
          for (const rawFeat of wtObj.features) {
            if (!rawFeat || typeof rawFeat !== 'object') continue
            const sanitized = sanitizeRemoteFeature(cfg.host, slot, rawFeat as Record<string, unknown>)
            if (sanitized) features.push(sanitized)
          }
        }
        featuresBySlot.set(slot, features.sort((a, b) => a.id.localeCompare(b.id)))
      }

      const result = {
        status: {
          host: cfg.host,
          status: 'online' as const,
          checkedAt,
          worktrees,
        },
        featuresBySlot,
      }
      listCache.set(cfg.host, { value: result, expiresAt: Date.now() + REMOTE_CACHE_TTL_MS })
      lastGoodList.set(cfg.host, result)
      return result
    } catch (err) {
      if (err instanceof RemoteBusyError) {
        // A refresh refused by the concurrency gate never started: do not throttle the next one.
        if (prevAttempt === undefined) lastListAttempt.delete(cfg.host)
        else lastListAttempt.set(cfg.host, prevAttempt)
        // Busy is not offline: serve the last good list (uncached), or report busy with no slots.
        const good = lastGoodList.get(cfg.host)
        if (good) return good
        return {
          status: { host: cfg.host, status: 'busy' as const, error: 'busy', checkedAt, worktrees: [] },
          featuresBySlot: new Map<string, Feature[]>(),
        }
      }
      const msg = err instanceof Error ? sanitizeText(err.message, 160) : 'unreachable'
      const result = {
        status: {
          host: cfg.host,
          status: 'offline' as const,
          error: msg || 'unreachable',
          checkedAt,
          worktrees: [],
        },
        featuresBySlot: new Map<string, Feature[]>(),
      }
      // Cache failure for 30s too (metered-services / spec: 30s success+failure cache TTL)
      if (!(err instanceof RemoteBusyError)) {
        listCache.set(cfg.host, { value: result, expiresAt: Date.now() + REMOTE_CACHE_TTL_MS })
      }
      return result
    } finally {
      listInFlight.delete(cfg.host)
    }
  })()

  listInFlight.set(cfg.host, promise)
  return promise
}

async function fetchRemoteSpecContent(cfg: RemoteHostConfig, slot: string, specId: string): Promise<SpecValue> {
  const key = `${cfg.host}:${slot}:${specId}`
  const now = Date.now()
  const cached = specCache.get(key)
  if (cached && cached.expiresAt > now) {
    if (cached.error) throw new RemoteSpecError(cached.errorKind ?? 'offline', cached.error) // failures are cached for the TTL too
    return cached.value
  }

  const pending = specInFlight.get(key)
  if (pending) return pending

  const promise = (async () => {
    try {
      const stdout = await runSsh(cfg, `spec ${slot} ${specId}`, {
        timeoutMs: REMOTE_SSH_TIMEOUT_MS,
        maxBuffer: MAX_SPEC_BUFFER,
      })
      const parsed = parseRemoteJson(stdout) as { frontmatter?: Record<string, unknown>; content?: unknown }
      const safeFm =
        parsed.frontmatter && typeof parsed.frontmatter === 'object'
          ? (sanitizeValue(parsed.frontmatter) as Record<string, unknown>)
          : {}
      const content = sanitizeBody(parsed.content, MAX_SPEC_BUFFER)
      const value = { frontmatter: safeFm, content }
      setSpecCache(key, { value, expiresAt: Date.now() + REMOTE_CACHE_TTL_MS })
      return value
    } catch (err) {
      if (err instanceof RemoteBusyError) throw err
      // The collector exits 4 for "not found"; anything else (timeout, refused, ssh 255) means unreachable.
      const kind: SpecErrorKind = (err as { code?: unknown }).code === 4 ? 'missing' : 'offline'
      const msg = err instanceof Error ? sanitizeText(err.message, 160) : 'Failed to fetch remote spec'
      const error = msg || 'Failed to fetch remote spec'
      setSpecCache(key, {
        value: { frontmatter: {}, content: '' },
        expiresAt: Date.now() + REMOTE_CACHE_TTL_MS,
        error,
        errorKind: kind,
      })
      throw new RemoteSpecError(kind, error)
    } finally {
      specInFlight.delete(key)
    }
  })()

  specInFlight.set(key, promise)
  return promise
}

export function registerRemoteWorktreeRoutes(app: Express): void {
  // GET /api/remote-worktrees - opt-in remote read-only worktrees (never slows /api/worktrees)
  app.get('/api/remote-worktrees', async (req, res) => {
    const hostsCfg = parseRemoteHostsConfig()
    if (hostsCfg.length === 0) {
      return res.json({ hosts: [] })
    }
    const forceRefresh = req.query.refresh === 'true'
    const results = await Promise.all(hostsCfg.map((cfg) => fetchHostList(cfg, forceRefresh)))
    res.json({ hosts: results.map((r) => r.status) })
  })

  // GET /api/remote-features?worktree=devbox:w1 - read-only features from one remote slot
  app.get('/api/remote-features', async (req, res) => {
    const wtParam = typeof req.query.worktree === 'string' ? req.query.worktree.trim() : ''
    const match = wtParam.match(REMOTE_WT_ID_RE)
    if (!match) {
      return res.status(400).json({ error: 'Invalid remote worktree id (expected host:slot)' })
    }
    const [, hostId, slot] = match
    const cfg = parseRemoteHostsConfig().find((h) => h.host === hostId)
    if (!cfg) {
      return res.status(404).json({ error: 'Unknown remote host' })
    }
    const forceRefresh = req.query.refresh === 'true'
    const { status, featuresBySlot } = await fetchHostList(cfg, forceRefresh)
    if (status.status === 'offline') {
      return res.status(503).json({ error: status.error || 'Remote host offline', offline: true })
    }
    if (status.status === 'busy') {
      return res.status(503).json({ error: 'Remote host busy, try again shortly', busy: true })
    }
    const slotFeatures = featuresBySlot.get(slot)
    if (!slotFeatures) {
      // The slot was removed on an online host: a distinct answer, not an empty board.
      return res.status(404).json({ error: 'Remote worktree no longer exists on this host', missing: true })
    }
    res.json(slotFeatures)
  })

  // GET /api/remote-features/:id/content?worktree=devbox:w1 - read-only spec content
  app.get('/api/remote-features/:id/content', async (req, res) => {
    const specId = (req.params.id ?? '').trim()
    if (!SPEC_ID_RE.test(specId)) {
      return res.status(400).json({ error: 'Invalid spec id' })
    }
    const wtParam = typeof req.query.worktree === 'string' ? req.query.worktree.trim() : ''
    const match = wtParam.match(REMOTE_WT_ID_RE)
    if (!match) {
      return res.status(400).json({ error: 'Invalid remote worktree id (expected host:slot)' })
    }
    const [, hostId, slot] = match
    const cfg = parseRemoteHostsConfig().find((h) => h.host === hostId)
    if (!cfg) {
      return res.status(404).json({ error: 'Unknown remote host' })
    }
    try {
      const content = await fetchRemoteSpecContent(cfg, slot, specId)
      res.json(content)
    } catch (err) {
      if (err instanceof RemoteBusyError) {
        return res.status(503).json({ error: 'Remote host busy, try again shortly', busy: true })
      }
      if (err instanceof RemoteSpecError && err.kind === 'missing') {
        return res.status(404).json({ error: 'Spec not found on the remote', missing: true })
      }
      const msg = err instanceof Error ? sanitizeText(err.message, 160) : 'Failed to fetch remote spec'
      res.status(503).json({ error: msg, offline: true })
    }
  })
}
