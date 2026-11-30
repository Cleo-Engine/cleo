#!/usr/bin/env node
// The Cleo Companion end to end, isolated: never the user's own companion, agent host, port or files.
//
//   node applications/companion/tools/e2e.mjs [--keep]
//   node applications/companion/tools/e2e.mjs --exe applications/companion/dist/win-unpacked/cleo-companion.exe
//
// --exe runs a packaged build instead (CLEO_COMPANION_INTEGRATE=0: it registers nothing either). A packaged build
// never takes the test answer, so there the fake editor links with the token, as the desktop editor does, and the
// run proves what packaging can break: node-pty and the staged agent host in resources/, the MCP server started on
// the companion as Node.
//
// It runs the companion from the repository (unpackaged: nothing registered with the system) with every file in a
// scratch folder, on a scratch port, its questions answered by CLEO_COMPANION_TEST_ANSWER, and a fake `claude`.
// A fake WEB editor then connects the way a hosted page does -- no token, an Origin header -- and checks:
//   1. the companion asks, allows it with Claude Code, and the welcome offers the terminal;
//   2. the host mirrors the editor's engine files (engine.files) into the workspace;
//   3. the terminal starts the fake claude, which starts the MCP server from its --mcp-config (the companion's own
//      executable as Node) and calls a tool through the host, answered by this fake editor;
//   4. an origin the companion was not built for is refused at the door, and a "no" closes with 4403.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP = path.resolve(HERE, '..')
const require = createRequire(path.join(APP, 'package.json'))
const WebSocket = createRequire(path.join(APP, '..', 'mcp', 'package.json'))('ws')
const ELECTRON = require('electron')
const PORT = 47699
const ORIGIN = 'http://127.0.0.1:4199'
const keep = process.argv.includes('--keep')
const exeAt = process.argv.indexOf('--exe')
const EXE = exeAt > 0 ? path.resolve(process.argv[exeAt + 1]) : null

const S = fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-companion-e2e-'))
const DATA = path.join(S, 'data')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (msg) => { throw new Error(msg) }

function fakeClaude() {
  const script = path.join(S, 'fake-claude.mjs')
  fs.writeFileSync(script, `
import fs from 'node:fs'
import { spawn } from 'node:child_process'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('9.9.9 (Claude Code, fake)'); process.exit(0) }
const config = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.cleo
const server = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, stdio: ['pipe', 'pipe', 'inherit'] })
let buf = ''
const waiting = new Map()
server.stdout.on('data', d => {
  buf += d
  let i
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    let msg; try { msg = JSON.parse(line) } catch { continue }
    if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id) }
  }
})
let id = 0
const rpc = (method, params) => new Promise(resolve => { const n = ++id; waiting.set(n, resolve); server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\\n') })
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude', version: '1' } })
server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n')
const tools = await rpc('tools/list', {})
const call = await rpc('tools/call', { name: 'editor_status', arguments: {} })
const text = (call.result?.content ?? []).map(c => c.text).join(' ').replace(/\\s+/g, ' ').slice(0, 60)
console.log('E2E-OK tools=' + (tools.result?.tools?.length ?? 0) + ' server=' + (init.result?.serverInfo?.name ?? '?') + ' status=' + text)
setInterval(() => {}, 1000)
`)
  if (process.platform !== 'win32') {
    const sh = path.join(S, 'fake-claude')
    fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    return sh
  }
  const cmd = path.join(S, 'fake-claude.cmd')
  fs.writeFileSync(cmd, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)
  return cmd
}

const children = []
function startCompanion(answer) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, {
    CLEO_COMPANION_DIR: DATA, CLEO_MCP_PORT: String(PORT), CLEO_MCP_ASKABLE_ORIGINS: ORIGIN,
    CLEO_COMPANION_TEST_ANSWER: answer, CLEO_CLAUDE_PATH: CLAUDE, CLEO_UPDATES: '0', CLEO_COMPANION_INTEGRATE: '0',
  })
  const child = EXE ? spawn(EXE, [], { env, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(ELECTRON, [APP], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (d) => process.stdout.write(`  [companion] ${d}`))
  child.stderr.on('data', (d) => { const s = String(d); if (!/^\s*$/.test(s)) process.stdout.write(`  [companion!] ${s}`) })
  children.push(child)
  return child
}

function stop(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGKILL')
}

async function hostUp() {
  const file = path.join(DATA, 'agent-bridge.json')
  for (let i = 0; i < 150; i++) {
    try { const info = JSON.parse(fs.readFileSync(file, 'utf8')); if (info.port === PORT && info.companion) return info } catch { /* not yet */ }
    await sleep(200)
  }
  fail('the companion\'s agent host did not come up')
}

const PACK = {
  stamp: 'e2e-1',
  declarations: [{ rel: 'cleo.d.ts', content: "export { Node } from './node';\n" }, { rel: 'node.d.ts', content: '/** A node. */\nexport declare class Node { name: string; }\n' }],
  docs: [{ rel: 'README.md', content: '# Docs\n' }],
}

/** A hosted page's link: no token, an Origin header. Records frames; answers calls. */
function webEditor(origin = ORIGIN, token = null) {
  const frames = []
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: token ? 'app://studio' : origin })
  const closed = new Promise((resolve) => {
    ws.on('close', (code, reason) => resolve({ code, reason: String(reason) }))
    ws.on('unexpected-response', (_req, res) => resolve({ code: `HTTP ${res.statusCode}` }))
    ws.on('error', () => {})
  })
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', ...(token ? { token } : {}), want: ['terminal'], client: { app: 'cleo-studio', version: 'e2e', project: { id: 'p', name: 'E2E' } } })))
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    frames.push(msg)
    if (msg.type !== 'call') return
    const result = msg.method === 'engine.files' ? { data: msg.params?.since === PACK.stamp ? { stamp: PACK.stamp, unchanged: true } : PACK }
      : msg.method === 'status' ? { data: { project: 'E2E', from: 'the fake web editor' } }
      : { text: 'ok' }
    ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result }))
  })
  const until = async (pred, what, ms = 30000) => {
    const end = Date.now() + ms
    while (Date.now() < end) { const v = pred(frames); if (v) return v; await sleep(50) }
    fail(`timed out waiting for ${what}; frames: ${frames.map((f) => f.type).join(', ')}`)
  }
  return { ws, frames, closed, until }
}

const CLAUDE = fakeClaude()
let companion = null
try {
  console.log(`Scratch folder: ${S}`)
  companion = startCompanion('allow,terminal')
  const info = await hostUp()
  let e
  if (EXE) {
    console.log(`1. the packaged companion's host is up (${EXE}); an editor links with the token, as the desktop app does`)
    e = webEditor(ORIGIN, info.token)
    const welcome = await e.until((f) => f.find((m) => m.type === 'welcome'), 'the welcome')
    if (!welcome.capabilities.includes('terminal') || welcome.grant?.via !== 'token') fail(`unexpected welcome ${JSON.stringify(welcome)}`)
  } else {
    console.log('1. the companion\'s host is up; a web editor connects without a token')
    e = webEditor()
    await e.until((f) => f.find((m) => m.type === 'pending'), 'the companion to say it asks')
    const welcome = await e.until((f) => f.find((m) => m.type === 'welcome'), 'the welcome')
    if (!welcome.capabilities.includes('terminal') || welcome.grant?.via !== 'approval' || !welcome.grant.terminal) fail(`unexpected welcome ${JSON.stringify(welcome)}`)
    const approvals = JSON.parse(fs.readFileSync(path.join(DATA, 'approvals.json'), 'utf8'))
    if (!approvals.origins[ORIGIN]?.terminal) fail('the answer was not remembered')
    console.log('   allowed with Claude Code, and remembered')
  }

  for (let i = 0; i < 100 && !fs.existsSync(path.join(DATA, 'workspace', 'dist', 'node.d.ts')); i++) await sleep(100)
  if (!fs.existsSync(path.join(DATA, 'workspace', 'dist', 'node.d.ts'))) fail('the engine files were not mirrored')
  console.log('2. the engine files are mirrored into the workspace')

  e.ws.send(JSON.stringify({ type: 'term', op: 'attach' }))
  e.ws.send(JSON.stringify({ type: 'term', op: 'start', cols: 120, rows: 30 }))
  const output = () => e.frames.filter((m) => m.type === 'term-event' && (m.event.kind === 'output' || m.event.kind === 'snapshot')).map((m) => m.event.data).join('')
  const ok = await e.until(() => /E2E-OK[^\r\n]*/.exec(output())?.[0], 'the fake claude to call a tool through the host', 90000)
  if (!/tools=\d{2,}/.test(ok) || !/fake web editor|E2E/.test(ok)) fail(`the tool call did not come back from the editor: ${ok}`)
  console.log(`3. Claude Code ran, started the MCP server on the companion and called a tool: ${ok}`)

  const foreign = webEditor('https://elsewhere.example')
  const refused = await foreign.closed
  if (refused.code !== 'HTTP 403') fail(`a foreign origin got ${JSON.stringify(refused)}`)
  e.ws.close()
  stop(companion)
  await sleep(1000)
  if (EXE) throw Object.assign(new Error('done'), { done: true })

  fs.rmSync(path.join(DATA, 'approvals.json'), { force: true })
  fs.rmSync(path.join(DATA, 'agent-bridge.json'), { force: true })
  companion = startCompanion('deny')
  await hostUp()
  const denied = await webEditor().closed
  if (denied.code !== 4403) fail(`a "no" closed with ${JSON.stringify(denied)}`)
  console.log('4. a foreign origin is refused (403), and a "no" closes with 4403')
  console.log('\nThe Cleo Companion works end to end.')
} catch (err) {
  if (err.done) console.log('\nThe packaged Cleo Companion works end to end.')
  else {
    console.error(`\nFAILED: ${err.message}`)
    console.error(`Logs: ${path.join(DATA, 'companion.log')} and ${path.join(DATA, 'agent-host.log')}`)
    process.exitCode = 1
  }
} finally {
  for (const c of children) stop(c)
  if (!keep && process.exitCode !== 1) {
    // Electron lets go of its profile a moment after it is killed.
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(S, { recursive: true, force: true }); break } catch { await sleep(250) }
    }
  }
}
