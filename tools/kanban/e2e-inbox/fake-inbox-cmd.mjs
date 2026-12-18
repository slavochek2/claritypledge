#!/usr/bin/env node
// P1880 test double for KANBAN_CAMPAIGNS_CMD with a memory: the test writes the view it wants to
// $FAKE_INBOX_DIR/view.json, and this prints it. Invented people only.
// Every run is appended to $FAKE_INBOX_DIR/runs.jsonl as {verb, args, stdin}.
import { appendFileSync, readFileSync, writeFileSync } from 'fs'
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
  if (verb === 'ask') {
    return print({ ok: true, entries: [{ who: 'me', text: stdin, at: '2026-12-01T10:00:00Z' }, { who: 'ai', text: 'Shorter.', draft: 'Asked proposal', at: '2026-12-01T10:00:01Z' }] })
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
