#!/usr/bin/env node
// Stage what the Cleo Companion's installer ships beside the app (applications/companion, package.json
// `extraResources`), in applications/companion/build/stage/:
//
//   mcp/           the agent host: applications/mcp's src/ and package.json, with its production node_modules
//                  installed here for THIS platform (node-pty is native: a Linux runner compiles it, Windows takes
//                  its prebuild), pruned of what never runs (sources, other platforms' binaries, TypeScript's
//                  compiler front ends: engine_api only uses its checker)
//   config.json    {askableOrigins}: the web editors that may ask to connect (paths.js). CLEO_EDITOR_ORIGIN (the
//                  repository variable release.yml passes) names the editor's site; CLEO_COMPANION_ORIGINS adds
//                  more, comma-separated (a staging site).
//
//   node tools/companion/stage.mjs            (npm run dist in applications/companion runs it first)

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MCP = path.join(ROOT, 'applications', 'mcp')
const STAGE = path.join(ROOT, 'applications', 'companion', 'build', 'stage')
export const DEFAULT_ORIGIN = 'https://editor.cleoengine.com'

/** The origins the companion may be asked by. Pure: tests read it. */
export function askableOriginsFrom(env) {
  const out = new Set()
  const main = (env.CLEO_EDITOR_ORIGIN ?? '').trim() || DEFAULT_ORIGIN
  for (const o of [main, ...(env.CLEO_COMPANION_ORIGINS ?? '').split(',')]) {
    const origin = o.trim().replace(/\/+$/, '')
    if (!origin) continue
    const url = new URL(origin)
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`${origin}: a web editor that may ask must be https`)
    out.add(url.origin)
  }
  return [...out]
}

/** What is removed from the staged node_modules (relative paths, posix). Pure: tests read it. */
export function prunable(rel, platform = process.platform, arch = process.arch) {
  if (rel.endsWith('.map')) return true
  const ptyMatch = /^node-pty\/(.+)$/.exec(rel)
  if (ptyMatch) {
    const r = ptyMatch[1]
    if (/^(deps|src|third_party|scripts)\//.test(r) || r === 'binding.gyp') return true
    const pre = /^prebuilds\/([^/]+)\//.exec(r)
    if (pre && pre[1] !== `${platform}-${arch}`) return true
    if (/\.pdb$/.test(r)) return true
    return false
  }
  const tsMatch = /^typescript\/lib\/(.+)$/.exec(rel)
  if (tsMatch) {
    const r = tsMatch[1]
    if (r === 'typescript.js') return false
    // Its compiler front ends, language service, default libraries and translations: engine_api uses none.
    return /^(tsc|tsserver|tsserverlibrary|typingsInstaller|watchGuard|_tsc|_tsserver|_typingsInstaller|cancellationToken)\.js$/.test(r)
      || /^lib\..*\.d\.ts$/.test(r) || /\.d\.ts$/.test(r) || /^[a-z]{2}(-[a-z]+)?\//i.test(r)
  }
  return false
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name)
    if (e.isDirectory()) copyDir(a, b)
    else fs.copyFileSync(a, b)
  }
}

function prune(nodeModules) {
  let removed = 0
  const visit = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      const abs = path.join(dir, e.name)
      if (prunable(e.isDirectory() ? `${r}/` : r)) { fs.rmSync(abs, { recursive: true, force: true }); removed++; continue }
      if (e.isDirectory()) visit(abs, r)
    }
  }
  visit(nodeModules, '')
  return removed
}

function size(dir) {
  let total = 0
  const visit = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) visit(p); else total += fs.statSync(p).size } }
  visit(dir)
  return total
}

function main() {
  fs.rmSync(STAGE, { recursive: true, force: true })
  const mcp = path.join(STAGE, 'mcp')
  copyDir(path.join(MCP, 'src'), path.join(mcp, 'src'))
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(MCP, f), path.join(mcp, f))
  console.log('Installing the agent host\'s packages for this platform')
  const npm = spawnSync('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: mcp, stdio: 'inherit', shell: process.platform === 'win32' })
  if (npm.status !== 0) throw new Error('npm ci failed in the staged agent host')
  const removed = prune(path.join(mcp, 'node_modules'))
  const pty = path.join(mcp, 'node_modules', 'node-pty')
  const hasBinary = fs.existsSync(path.join(pty, 'build', 'Release', 'pty.node')) || fs.existsSync(path.join(pty, 'prebuilds', `${process.platform}-${process.arch}`))
  if (!hasBinary) throw new Error(`node-pty has no binary for ${process.platform}-${process.arch}: the companion could not host Claude Code`)
  const askableOrigins = askableOriginsFrom(process.env)
  fs.writeFileSync(path.join(STAGE, 'config.json'), JSON.stringify({ askableOrigins }, null, 2))
  console.log(`Staged the agent host (${(size(mcp) / 1048576).toFixed(1)} MB, ${removed} entries pruned); web editors that may ask: ${askableOrigins.join(', ')}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (err) { console.error(`stage: ${err.message}`); process.exit(1) }
}
