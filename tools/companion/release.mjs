#!/usr/bin/env node
// Publish the Cleo Companion's installers to the rolling `companion` release (a prerelease, never the latest), the
// way the example projects ship (tools/examples/release.mjs). Web Studio reads it through the examples Worker
// (tools/ci/examples-worker: /companion/index.json and /companion/download/<os>); an installed companion updates
// itself from it (electron-updater's generic feed, package.json `publish`).
//
//   node tools/companion/release.mjs --from <dir> [--out <dir>] [--index <file>] [--publish]
//
// <dir> holds what electron-builder made on each platform (release.yml's `companion` jobs), in any layout:
//   Cleo-Companion-Setup-<v>.exe (+ .blockmap) and latest.yml          Windows
//   Cleo-Companion-<v>-x86_64.AppImage and latest-linux.yml              Linux (its block map is inside it)
//
// The release then holds those, and `index.json`:
//   {version: 1, companion: {version, files: [{os, arch, name, bytes, sha256, version}]}}
// merged with the release's current index, so a platform that failed to build this time keeps its last installer.
// Order (as the examples): installers and block maps not there yet, then the update feeds (replaced), then the
// index LAST, then what the index no longer names.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRelease, deleteAsset, downloadUrl, releaseAssets, repoSlug, uploadAsset } from '../ci/githubRelease.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const RELEASE = 'companion'
const INDEX = 'index.json'
const NOTES = 'The Cleo Companion: the tray app that runs the agent host (MCP server and Claude Code) for the web and desktop Studios. '
  + 'Rolling: each release that changes it replaces the installers. Download it from Studio (the Agent chip or the Claude panel).'
/** Each platform's update feed (electron-builder's names). */
export const FEEDS = { windows: 'latest.yml', linux: 'latest-linux.yml' }

/** Which platform an asset name belongs to, and what it is; null for anything else. */
export function classify(name) {
  if (name === FEEDS.windows) return { os: 'windows', kind: 'feed' }
  if (name === FEEDS.linux) return { os: 'linux', kind: 'feed' }
  let m = /^Cleo-Companion-Setup-(\d+\.\d+\.\d+)\.exe(\.blockmap)?$/.exec(name)
  if (m) return { os: 'windows', arch: 'x64', version: m[1], kind: m[2] ? 'blockmap' : 'installer' }
  m = /^Cleo-Companion-(\d+\.\d+\.\d+)-(x86_64|arm64)\.AppImage(\.blockmap)?$/.exec(name)
  if (m) return { os: 'linux', arch: m[2] === 'x86_64' ? 'x64' : 'arm64', version: m[1], kind: m[3] ? 'blockmap' : 'installer' }
  return null
}

/** A feed's `version:` line. */
export function feedVersion(text) {
  return /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1] ?? null
}

/** The installers a feed names (its `url:` and `path:` entries). */
export function feedFiles(text) {
  return [...new Set([...text.matchAll(/^\s*(?:-\s*)?(?:url|path):\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map(m => m[1]))]
}

/**
 * The new index: this run's installers, and the current index's for a platform this run did not build.
 * @param {string} version
 * @param {{os: string, arch: string, name: string, bytes: number, sha256: string}[]} built
 * @param {any} current the release's index, or null
 */
export function buildIndex(version, built, current) {
  const files = [...built.map(f => ({ ...f, version }))]
  for (const old of current?.companion?.files ?? []) if (!files.some(f => f.os === old.os)) files.push(old)
  files.sort((a, b) => a.os.localeCompare(b.os))
  return { version: 1, companion: { version, files } }
}

/**
 * Every asset the index needs on the release: each installer, its platform's feed, and the Windows installer's block
 * map. An AppImage carries its block map inside itself (electron-builder writes no .blockmap beside it), so v1.2.0.0's
 * publish waited for a Linux file that is never built.
 */
export function referencedAssets(index) {
  const out = new Set([INDEX])
  for (const f of index.companion.files) { out.add(f.name); if (f.os === 'windows') out.add(`${f.name}.blockmap`); out.add(FEEDS[f.os]) }
  return out
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

function listFiles(dir) {
  const out = []
  const visit = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) visit(p); else out.push(p) } }
  visit(dir)
  return out
}

/** What `from` holds, checked: this version's installers, their block maps, and feeds that name them. */
export function collect(from, version) {
  const found = new Map()
  for (const file of listFiles(from)) {
    const name = path.basename(file)
    const c = classify(name)
    if (!c) continue
    if (c.version && c.version !== version) continue
    found.set(name, { file, ...c })
  }
  const built = []
  for (const [name, f] of found) {
    if (f.kind !== 'installer') continue
    const feedName = FEEDS[f.os]
    const feed = found.get(feedName)
    if (!feed) throw new Error(`${name} has no ${feedName} beside it`)
    const text = fs.readFileSync(feed.file, 'utf8')
    if (feedVersion(text) !== version) throw new Error(`${feedName} names version ${feedVersion(text)}, not ${version}`)
    if (!feedFiles(text).includes(name)) throw new Error(`${feedName} does not name ${name}`)
    built.push({ os: f.os, arch: f.arch, name, bytes: fs.statSync(f.file).size, sha256: sha256(f.file) })
  }
  if (!built.length) throw new Error(`no Cleo Companion ${version} installers in ${from}`)
  return { built, found }
}

async function currentIndex(repo, file) {
  if (file) return JSON.parse(fs.readFileSync(file, 'utf8'))
  const res = await fetch(downloadUrl(repo, RELEASE, INDEX), { redirect: 'follow' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`reading the current index: HTTP ${res.status}`)
  return res.json()
}

async function publish(repo, out, index) {
  let rel = await releaseAssets(repo, RELEASE)
  if (!rel) {
    await createRelease(repo, RELEASE, { title: 'Cleo Companion', notes: NOTES })
    rel = await releaseAssets(repo, RELEASE)
    if (!rel) throw new Error(`could not create the ${RELEASE} release`)
  }
  const keep = referencedAssets(index)
  const here = (name) => fs.existsSync(path.join(out, name))
  // The installers and block maps: a version-named file already there is that same file.
  for (const name of keep) {
    if (name === INDEX || Object.values(FEEDS).includes(name) || rel.assets.has(name)) continue
    if (!here(name)) throw new Error(`${name} is in the index but neither on the release nor in ${out}`)
    console.log(`  uploading ${name}`)
    await uploadAsset(repo, RELEASE, rel.id, path.join(out, name))
  }
  // The feeds an installed companion updates from, replaced: only once the installers they name are up.
  for (const feed of Object.values(FEEDS)) {
    if (!keep.has(feed) || !here(feed)) continue
    console.log(`  uploading ${feed}`)
    await uploadAsset(repo, RELEASE, rel.id, path.join(out, feed), { clobber: true, existingId: rel.assets.get(feed)?.id })
  }
  console.log(`  uploading ${INDEX}`)
  await uploadAsset(repo, RELEASE, rel.id, path.join(out, INDEX), { clobber: true, existingId: rel.assets.get(INDEX)?.id })
  for (const [name, { id }] of rel.assets) {
    if (keep.has(name)) continue
    console.log(`  deleting ${name}`)
    await deleteAsset(repo, RELEASE, name, id)
  }
}

async function main(args) {
  const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
  const from = flag('--from')
  if (!from) throw new Error('--from <dir> names the folder with the built installers')
  const out = path.resolve(flag('--out') ?? path.join(ROOT, 'build', 'companion-release'))
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'applications', 'companion', 'package.json'), 'utf8')).version
  const { built, found } = collect(path.resolve(from), version)
  const repo = repoSlug(ROOT)
  const index = buildIndex(version, built, await currentIndex(repo, flag('--index')))
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  for (const [name, f] of found) fs.copyFileSync(f.file, path.join(out, name))
  fs.writeFileSync(path.join(out, INDEX), JSON.stringify(index, null, 2) + '\n')
  console.log(`Cleo Companion ${version}: ${built.map(f => `${f.os} ${f.name} (${(f.bytes / 1048576).toFixed(1)} MB)`).join(', ')}`)
  if (args.includes('--publish')) {
    console.log(`Publishing to ${repo}, release ${RELEASE}`)
    await publish(repo, out, index)
  } else {
    console.log(`Wrote ${out} (add --publish to upload)`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => { console.error(`companion release: ${err.message}`); process.exit(1) })
}
