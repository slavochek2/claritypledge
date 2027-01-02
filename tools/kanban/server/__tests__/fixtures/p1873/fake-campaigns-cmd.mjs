#!/usr/bin/env node
// P1873 test double for KANBAN_CAMPAIGNS_CMD. Invented people only.
// Records every run (argv + stdin) to $FAKE_CMD_LOG as one JSON line; behaviour by $FAKE_CMD_MODE.
import { appendFileSync } from 'fs'
import { spawn } from 'child_process'
import { fakeView } from './fake-view.mjs'

const [verb, ...args] = process.argv.slice(2)
let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (c) => (stdin += c))
process.stdin.on('end', main)

function main() {
  const mode = process.env.FAKE_CMD_MODE || 'ok'
  if (process.env.FAKE_CMD_LOG) appendFileSync(process.env.FAKE_CMD_LOG, JSON.stringify({ verb, args, stdin }) + '\n')
  if (mode === 'hang') {
    // a grandchild that would outlive us unless the whole group is killed
    const g = spawn(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(process.env.FAKE_CMD_PIDFILE || '/dev/null')}, String(process.pid)); setInterval(()=>{}, 1000)`], { stdio: 'ignore' })
    g.unref()
    setInterval(() => {}, 1000)
    return
  }
  if (mode === 'slow') return setTimeout(() => out(), 1500)
  if (mode === 'fail') {
    process.stderr.write('SECRET-STDERR Ada Example wrote something\n')
    process.stdout.write(JSON.stringify({ ok: false, error: 'SECRET-OUTPUT unknown lead' }))
    process.exit(1)
  }
  if (mode === 'shape') return process.stdout.write(JSON.stringify({ ok: true, campaigns: 'nope' }))
  out()
}

function out() {
  if (verb === 'view' || verb === 'fetch') return process.stdout.write(JSON.stringify({ ...fakeView(process.env.FAKE_CMD_SEND === '1', Number(process.env.FAKE_CMD_LEADS) || 4, process.env.FAKE_CMD_LONG === '1'), ...(process.env.FAKE_CMD_BOARD ? { board: JSON.parse(process.env.FAKE_CMD_BOARD) } : {}) }))
  if (verb === 'ask') return process.stdout.write(JSON.stringify({ ok: true, entries: [{ who: 'me', text: stdin, at: '2026-12-01T10:00:00Z' }, { who: 'ai', text: 'Try this.', draft: 'Hi Ada, <b>yes</b>', at: '2026-12-01T10:00:01Z' }] }))
  if (verb === 'beeper-check') return process.stdout.write(JSON.stringify({ ok: true, state: process.env.FAKE_CMD_BEEPER ?? 'ok' }))
  if (verb === 'send') return process.stdout.write(JSON.stringify({ ok: true, state: 'sent' }))
  if (verb === 'resolve-send') return process.stdout.write(JSON.stringify({ ok: true, changed: Number(process.env.FAKE_CMD_CHANGED ?? 1) }))
  process.stdout.write(JSON.stringify({ ok: true, lead: {} }))
}
