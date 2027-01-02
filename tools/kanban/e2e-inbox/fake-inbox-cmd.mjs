#!/usr/bin/env node
// P1880 test double for KANBAN_CAMPAIGNS_CMD with a memory: the test writes the view it wants to
// $FAKE_INBOX_DIR/view.json, and this prints it. Invented people only.
// Every run is appended to $FAKE_INBOX_DIR/runs.jsonl as {verb, args, stdin}.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const dir = process.env.FAKE_INBOX_DIR
const VIEW = join(dir, 'view.json')
const [verb, ...args] = process.argv.slice(2)
let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (c) => (stdin += c))
process.stdin.on('end', () => {
  appendFileSync(join(dir, 'runs.jsonl'), JSON.stringify({ verb, args, stdin }) + '\n')
  const view = JSON.parse(readFileSync(VIEW, 'utf8'))
  const lead = view.campaigns.flatMap((c) => c.leads).find((l) => l.id === args[1])
  const save = () => writeFileSync(VIEW, JSON.stringify(view))
  const print = (v) => process.stdout.write(JSON.stringify(v))
  if (verb === 'view' || verb === 'fetch') return print(view)
  if (verb === 'beeper-check') {
    // P1992: a test writes what Beeper is doing into the file "beeper"; without it Beeper is ready
    const file = join(dir, 'beeper')
    const state = existsSync(file) ? readFileSync(file, 'utf8') : 'ok'
    if (state !== 'ok') return print({ ok: true, state })
    view.capabilities.send = true
    view.sources = { ...view.sources, beeper: 'ok' }
    if (!['no-answer', 'failed'].includes(view.sources.linked_helper)) for (const c of view.campaigns) c.failure = null
    save()
    return print({ ok: true, state })
  }
  if (verb === 'ask') {
    // P1991: a test holds one person's answer with a file hold-ask-<id>, and makes it fail with fail-ask-<id>
    const flag = (name) => existsSync(join(dir, `${name}-ask-${args[1]}`))
    const answer = () => {
      if (flag('hold')) return setTimeout(answer, 50)
      if (flag('fail')) return process.exit(1)
      const entries = [{ who: 'me', text: stdin, at: new Date().toISOString() }, { who: 'ai', text: `Answer to: ${stdin}`, draft: 'Asked proposal', at: new Date().toISOString() }]
      // like the real command: stored first, then reported. Read again, others may have saved meanwhile
      const now = JSON.parse(readFileSync(VIEW, 'utf8'))
      now.campaigns.flatMap((c) => c.leads).find((l) => l.id === args[1]).assistant.push(...entries)
      writeFileSync(VIEW, JSON.stringify(now))
      print({ ok: true, entries })
    }
    return answer()
  }
  // the private command's answers to the P1883 controls
  if (verb === 'first-send-checked') {
    delete view.first_send
    for (const l of view.campaigns.flatMap((c) => c.leads)) if (l.send_hold === 'check-the-first-answer-first') l.send_hold = null
  }
  if (verb === 'resolve-send') {
    const stuck = lead.thread.filter((m) => m.delivery === 'not-confirmed')
    if (!stuck.length) {
      print({ ok: false, error: 'no unconfirmed answer' })
      process.exitCode = 1
      return
    }
    if (args[2] === 'sent') for (const m of stuck) m.delivery = 'confirmed'
    else lead.thread = lead.thread.filter((m) => m.delivery !== 'not-confirmed')
    Object.assign(lead, { send_state: null, send_hold: args[2] === 'sent' ? 'already-answered' : null })
    save()
    return print({ ok: true, changed: stuck.length })
  }
  if (verb === 'set-stage') {
    if (view.refuse_stage) {
      print({ ok: false, error: 'status not saved' })
      process.exitCode = 1
      return
    }
    view.board.find((c) => c.campaign === args[0]).stage = args[1]
  }
  if (verb === 'move') Object.assign(lead, { status: args[2] === args[5] ? lead.status : args[2], card_order: Number(args[3]) })
  const version = args.indexOf('--version')
  if (verb === 'send' && version >= 0 && lead.next_reply) {
    // they wrote again after the page was drawn
    lead.thread.push(lead.next_reply)
    Object.assign(lead, { text: lead.next_reply.text, at: lead.next_reply.at, reply_version: 'v2', next_reply: undefined })
    save()
    return print({ ok: true, state: 'refused', reason: 'they-wrote-again' })
  }
  if (verb === 'send' && lead.refuse) {
    // P1992: the real command stores that it could not read Beeper, so the view says so afterwards
    if (lead.refuse === 'beeper-not-open') {
      Object.assign(view, { capabilities: { send: false }, sources: { ...view.sources, beeper: 'not-open' } })
      save()
    }
    return print({ ok: true, state: 'refused', reason: lead.refuse })
  }
  if (verb === 'send') {
    // long enough for a second click and for a look at the page while it runs
    return setTimeout(() => {
      lead.thread.push({ author: 'me', at: '2026-12-01T11:00:00.000Z', text: stdin, step: null, delivery: 'sending' })
      lead.draft = null
      save()
      print({ ok: true, state: 'sent' })
    }, 700)
  }
  if (verb === 'set-status') lead.status = args[2]
  if (verb === 'set-type') lead.type = args[2]
  if (verb === 'draft') lead.draft = stdin
  save()
  print({ ok: true })
})
