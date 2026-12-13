// Cleo's prefabs as Studio's Prefabs tab downloads them: one `.cleoprefab` per prefab on the repository's rolling
// `prefabs` release, with the index.json the tab lists them from (web, through the examples Worker, and desktop alike).
//
//   node tools/prefabs/release.mjs [--publish] [--skip-pack]
//
// Packs every prefab (tools/prefabs/pack.ts, through vite-node with Studio's aliases) into build/prefabs-release/. A
// pack and its picture are named by their content, so a published file never changes under its name and an unchanged
// prefab is not uploaded again. --publish uploads the new files, then the index (last, so it never names a file that
// is not there yet), then deletes what the index no longer names. It needs `gh auth login`, or GITHUB_TOKEN with
// contents: write (CI: release.yml).
//
// The release is never the latest one: desktop Studio's updater reads the latest release.

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as gh from '../ci/githubRelease.mjs'

export const RELEASE = 'prefabs'
export const INDEX = 'index.json'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = path.join(ROOT, 'build', 'prefabs-release')
const NOTES = "Cleo's prefabs, as Cleo Studio's Prefabs tab installs them: one .cleoprefab each, listed in index.json. " +
  'Built from prefabs/ by tools/prefabs/release.mjs; never the latest release.'

/** The asset names an index references (its packs and pictures), and the index itself. */
export function referencedAssets(index) {
  const names = new Set([INDEX])
  for (const p of index.prefabs ?? []) { names.add(p.zip); if (p.thumbnail) names.add(p.thumbnail) }
  return names
}

function pack() {
  const viteNode = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node')
  const run = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/prefabs/pack.ts', '--out', OUT],
    { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' })
  if (run.status !== 0) throw new Error('packing the prefabs failed')
}

async function publish(index) {
  const repo = gh.repoSlug()
  let rel = await gh.releaseAssets(repo, RELEASE)
  if (!rel) {
    await gh.createRelease(repo, RELEASE, { title: 'Prefabs', notes: NOTES })
    rel = await gh.releaseAssets(repo, RELEASE)
    if (!rel) throw new Error(`could not create the ${RELEASE} release`)
  }
  for (const name of referencedAssets(index)) {
    if (name === INDEX || rel.assets.has(name)) continue
    console.log(`  uploading ${name}`)
    await gh.uploadAsset(repo, RELEASE, rel.id, path.join(OUT, name))
  }
  console.log(`  uploading ${INDEX}`)
  await gh.uploadAsset(repo, RELEASE, rel.id, path.join(OUT, INDEX), { clobber: true, existingId: rel.assets.get(INDEX)?.id })
  const keep = referencedAssets(index)
  for (const [name, { id }] of rel.assets) {
    if (keep.has(name)) continue
    console.log(`  deleting ${name}`)
    await gh.deleteAsset(repo, RELEASE, name, id)
  }
}

async function main(args) {
  if (!args.includes('--skip-pack')) pack()
  const index = JSON.parse(fs.readFileSync(path.join(OUT, INDEX), 'utf8'))
  console.log(`prefabs: ${index.prefabs.length} in the index (${OUT})`)
  if (args.includes('--publish')) await publish(index)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1 })
}
