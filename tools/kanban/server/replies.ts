// P1873: routes for the Inbox (outreach campaign replies) and Campaigns pages.
//
// Enabled only when KANBAN_CAMPAIGNS_CMD names an executable file. scripts/kanban.sh reads it from
// the gitignored .private/kanban.env, so a public clone has no such pages and every route is 404.
//
// The server never reads a reply store and never calls a model: it runs the private command with a
// fixed verb and checked arguments, and reads JSON from its stdout. Everything people wrote stays
// on the private side until the page asks for it.
//
// PRIVACY (P1317 precedent, server/inbox.ts): nothing derived from the command's output is logged
// or returned in an error. Logs carry the verb, the exit code and the time taken. The command's
// stderr is read and dropped.
//
// SECURITY: every POST passes, in this order, 404 (disabled) → 403 (not the board's own page) →
// 415 (not JSON) → 400 (bad argument) → 413 (text too long). A refused request never starts the
// command. The child runs in its own process group and a timeout kills the whole group.

import type { Express, Request, Response } from 'express'
import { spawn } from 'child_process'
import { accessSync, constants, statSync } from 'fs'
import { isAbsolute } from 'path'
import { KANBAN_CONFIG } from '../config'
import { CAMPAIGN_ID, LEAD_ID, MAX_TEXT, OUTCOMES, REPLY_VERSION, STAGES, STATUSES, TYPES, beeperState, parseEntries, parseView } from '../src/lib/replies'

const MAX_OUTPUT = 16 * 1024 * 1024
const TIMEOUT_MS: Record<string, number> = { fetch: 240_000, send: 120_000, 'beeper-check': 30_000 }
const DEFAULT_TIMEOUT_MS = 60_000

/** Read at request time, so tests can flip it. */
export function campaignsCmd(): string | null {
  const c = process.env.KANBAN_CAMPAIGNS_CMD?.trim()
  if (!c || !isAbsolute(c)) return null
  try {
    if (!statSync(c).isFile()) return null
    accessSync(c, constants.X_OK)
    return c
  } catch {
    return null
  }
}

export const repliesEnabled = (): boolean => campaignsCmd() !== null

/** Overridable in tests; the real values come from TIMEOUT_MS. */
export const repliesTiming = { timeoutMs: (verb: string) => TIMEOUT_MS[verb] ?? DEFAULT_TIMEOUT_MS }

type RunResult =
  | { kind: 'ok'; json: unknown }
  | { kind: 'failed'; code: number | null }
  | { kind: 'timeout' }
  | { kind: 'bad-output' }

/** Run the command once. Never throws; never returns its stderr. */
function run(cmd: string, verb: string, args: string[], stdin: string | null): Promise<RunResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooBig = false
    let timedOut = false
    let done = false
    // spawn, not exec: no shell, an argument list. detached puts the child in its own process
    // group, so a timeout can kill whatever it started as well.
    const child = spawn(cmd, [verb, ...args], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* already gone */
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      killGroup()
    }, repliesTiming.timeoutMs(verb))
    const finish = (r: RunResult, code: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      console.log(`[kanban] replies ${verb} exit=${code ?? 'none'} ${Date.now() - started}ms`)
      resolve(r)
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (tooBig) return
      if (size + chunk.length > MAX_OUTPUT) {
        tooBig = true
        killGroup()
        return
      }
      chunks.push(chunk)
      size += chunk.length
    })
    child.stderr.on('data', () => {}) // drained and dropped: it may carry content
    child.on('error', () => finish({ kind: 'failed', code: null }, null))
    child.on('close', (code) => {
      if (timedOut) return finish({ kind: 'timeout' }, code)
      if (tooBig) return finish({ kind: 'bad-output' }, code)
      if (code !== 0) return finish({ kind: 'failed', code }, code)
      try {
        finish({ kind: 'ok', json: JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }, code)
      } catch {
        finish({ kind: 'bad-output' }, code)
      }
    })
    child.stdin.on('error', () => {}) // a child that exits without reading stdin
    child.stdin.end(stdin ?? '')
  })
}

const isJson = (req: Request) => !!req.is('application/json')

/** The board's own page, and nothing else (the Day page's guard, server/day.ts). */
function fromBoard(req: Request): boolean {
  const origin = req.get('origin')
  const port = KANBAN_CONFIG.ports.frontend
  return origin === `http://localhost:${port}` || origin === `http://127.0.0.1:${port}`
}

const FAILED = { error: 'The replies command failed', code: 'failed' }
const TIMED_OUT = { error: 'The replies command took too long', code: 'timeout' }
const SHAPE = { error: 'Could not read replies', code: 'shape' }

function sendFailure(res: Response, r: RunResult) {
  if (r.kind === 'timeout') return res.status(504).json(TIMED_OUT)
  if (r.kind === 'bad-output') return res.status(502).json(SHAPE)
  return res.status(502).json(FAILED)
}

/** The guards every POST passes before anything runs. Returns the command, or null once it answered. */
function guard(req: Request, res: Response): string | null {
  const cmd = campaignsCmd()
  if (!cmd) {
    res.status(404).json({ error: 'Not enabled' })
    return null
  }
  if (!fromBoard(req)) {
    res.status(403).json({ error: 'Only the board can do this' })
    return null
  }
  if (!isJson(req)) {
    res.status(415).json({ error: 'JSON only' })
    return null
  }
  return cmd
}

function leadArgs(req: Request, res: Response): [string, string] | null {
  const { campaign, lead } = req.params
  if (!CAMPAIGN_ID.test(campaign ?? '') || !LEAD_ID.test(lead ?? '')) {
    res.status(400).json({ error: 'Invalid campaign or lead' })
    return null
  }
  return [campaign, lead]
}

/** Free text from the body, or null once it answered. Over MAX_TEXT is refused, never cut. */
function bodyText(req: Request, res: Response, allowEmpty: boolean): string | null {
  const t = (req.body as { text?: unknown } | undefined)?.text
  if (typeof t !== 'string' || (!allowEmpty && !t.trim())) {
    res.status(400).json({ error: 'Invalid text' })
    return null
  }
  if (t.length > MAX_TEXT) {
    res.status(413).json({ error: `Text is over ${MAX_TEXT} characters` })
    return null
  }
  return t
}

let fetchRunning = false
let beeperRunning: Promise<unknown> | null = null
const sending = new Set<string>()

export function registerRepliesRoutes(app: Express) {
  app.get('/api/replies', async (_req, res) => {
    const cmd = campaignsCmd()
    if (!cmd) return res.status(404).json({ error: 'Not enabled' })
    const r = await run(cmd, 'view', [], null)
    if (r.kind !== 'ok') return sendFailure(res, r)
    const view = parseView(r.json)
    if (!view) return res.status(502).json(SHAPE)
    // ok:true because the page checks the response with the same parseView
    res.json({ ok: true, ...view })
  })

  app.post('/api/replies/check', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    if (fetchRunning) return res.status(409).json({ error: 'Already checking', code: 'busy' })
    fetchRunning = true
    try {
      // P1992: both write what Beeper said. The founder pressed this one, so it waits instead of being refused
      await beeperRunning
      const r = await run(cmd, 'fetch', [], null)
      if (r.kind !== 'ok') return sendFailure(res, r)
      const view = parseView(r.json)
      if (!view) return res.status(502).json(SHAPE)
      res.json({ ok: true, ...view })
    } finally {
      fetchRunning = false
    }
  })

  // P1992: is Beeper ready again? The page asks this by itself while it is not. It reads and never sends.
  app.post('/api/replies/beeper-check', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    if (fetchRunning || beeperRunning || sending.size > 0) return res.status(409).json({ error: 'Already checking', code: 'busy' })
    try {
      const running = run(cmd, 'beeper-check', [], null)
      beeperRunning = running
      const r = await running
      if (r.kind !== 'ok') return sendFailure(res, r)
      const state = beeperState((r.json as { state?: unknown } | null)?.state)
      if (!state) return res.status(502).json(SHAPE)
      res.json({ state })
    } finally {
      beeperRunning = null
    }
  })

  const setter = (route: string, verb: string, allowed: readonly string[]) =>
    app.post(`/api/replies/:campaign/:lead/${route}`, async (req, res) => {
      const cmd = guard(req, res)
      if (!cmd) return
      const ids = leadArgs(req, res)
      if (!ids) return
      const value = (req.body as Record<string, unknown> | undefined)?.[route]
      if (typeof value !== 'string' || !allowed.includes(value)) return res.status(400).json({ error: `Invalid ${route}` })
      const r = await run(cmd, verb, [...ids, value], null)
      if (r.kind !== 'ok') return sendFailure(res, r)
      res.json({ ok: true })
    })
  setter('status', 'set-status', STATUSES)
  setter('type', 'set-type', TYPES)

  // P1911: a campaign's column on the Campaigns page. The command keeps it in the campaign's own file; no sending starts or stops.
  app.post('/api/replies/:campaign/stage', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const { campaign } = req.params
    if (!CAMPAIGN_ID.test(campaign)) return res.status(400).json({ error: 'Invalid campaign' })
    const stage = (req.body as { stage?: unknown } | undefined)?.stage
    if (typeof stage !== 'string' || !(STAGES as readonly string[]).includes(stage)) return res.status(400).json({ error: 'Invalid stage' })
    const r = await run(cmd, 'set-stage', [campaign, stage], null)
    if (r.kind !== 'ok') return sendFailure(res, r)
    res.json({ ok: true })
  })

  // P1883: a dropped card — status and place in one write
  app.post('/api/replies/:campaign/:lead/move', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const ids = leadArgs(req, res)
    if (!ids) return
    const { status, order, from } = (req.body ?? {}) as { status?: unknown; order?: unknown; from?: unknown }
    if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) return res.status(400).json({ error: 'Invalid status' })
    // the column the page showed the card in: the page can be older than the store, and a drop inside a column is
    // no decision about the status
    if (typeof from !== 'string' || !(STATUSES as readonly string[]).includes(from)) return res.status(400).json({ error: 'Invalid status' })
    if (typeof order !== 'number' || !Number.isFinite(order)) return res.status(400).json({ error: 'Invalid order' })
    const r = await run(cmd, 'move', [...ids, status, String(order), '--from', from], null)
    if (r.kind !== 'ok') return sendFailure(res, r)
    res.json({ ok: true })
  })

  // P1883: the two things only the founder can say after looking in LinkedIn. `changed` is how many answers
  // the command settled; 0 means there was nothing to settle, and the page then keeps its hold.
  app.post('/api/replies/:campaign/:lead/resolve-send', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const ids = leadArgs(req, res)
    if (!ids) return
    const outcome = (req.body as { outcome?: unknown } | undefined)?.outcome
    if (typeof outcome !== 'string' || !(OUTCOMES as readonly string[]).includes(outcome)) return res.status(400).json({ error: 'Invalid outcome' })
    const r = await run(cmd, 'resolve-send', [...ids, outcome], null)
    if (r.kind !== 'ok') return sendFailure(res, r)
    const changed = (r.json as { changed?: unknown } | null)?.changed
    res.json({ ok: true, changed: typeof changed === 'number' && changed > 0 ? changed : 0 })
  })

  app.post('/api/replies/first-send-checked', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const r = await run(cmd, 'first-send-checked', [], null)
    if (r.kind !== 'ok') return sendFailure(res, r)
    res.json({ ok: true })
  })

  app.post('/api/replies/:campaign/:lead/draft', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const ids = leadArgs(req, res)
    if (!ids) return
    const text = bodyText(req, res, true)
    if (text === null) return
    const r = await run(cmd, 'draft', ids, text)
    if (r.kind !== 'ok') return sendFailure(res, r)
    res.json({ ok: true })
  })

  app.post('/api/replies/:campaign/:lead/ask', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const ids = leadArgs(req, res)
    if (!ids) return
    const text = bodyText(req, res, false)
    if (text === null) return
    const r = await run(cmd, 'ask', ids, text)
    if (r.kind !== 'ok') return sendFailure(res, r)
    const entries = parseEntries(r.json)
    if (!entries) return res.status(502).json({ error: 'The assistant did not answer. Your draft is unchanged.', code: 'no-answer' })
    res.json({ entries })
  })

  // A send is never retried by the board. Anything short of the command's own "sent" or "refused"
  // is "not-confirmed": the page keeps Send off for that lead until a later view says otherwise.
  app.post('/api/replies/:campaign/:lead/send', async (req, res) => {
    const cmd = guard(req, res)
    if (!cmd) return
    const ids = leadArgs(req, res)
    if (!ids) return
    const text = bodyText(req, res, false)
    if (text === null) return
    // P1883: which of their messages was on screen; the command refuses when they have written again
    const version = (req.body as { version?: unknown }).version ?? null
    if (version !== null && (typeof version !== 'string' || !REPLY_VERSION.test(version))) return res.status(400).json({ error: 'Invalid version' })
    const key = ids.join('/')
    if (sending.has(key)) return res.status(409).json({ state: 'not-confirmed', error: 'A send for this person is still running' })
    sending.add(key)
    try {
      await beeperRunning // P1992: no new look starts now; one that runs ends first
      const r = await run(cmd, 'send', version === null ? ids : [...ids, '--version', version], text)
      const out = r.kind === 'ok' ? (r.json as { state?: unknown; reason?: unknown } | null) : null
      const state = out?.state
      // a refusal reason is a fixed-vocabulary code from the command, never its free text
      const reason = typeof out?.reason === 'string' && /^[a-z-]{1,40}$/.test(out.reason) ? out.reason : undefined
      if (state === 'sent') return res.json({ state })
      if (state === 'refused') return res.json({ state, reason })
      res.json({ state: 'not-confirmed' })
    } finally {
      sending.delete(key)
    }
  })
}
