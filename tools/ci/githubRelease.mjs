// A GitHub release as a place to keep files: list a release's assets, create a release that is never the latest,
// upload and delete assets. The gh CLI when it is there (CI has it, with GH_TOKEN), else the REST API with
// GITHUB_TOKEN. No dependencies, so a CI job can use it before any install.
//
// Used by the rolling releases: example data (tools/examples/data.mjs), the example projects
// (tools/examples/release.mjs) and the Cleo Companion's installers (tools/companion/release.mjs).

import fs from 'fs'
import path from 'path'
import { execFileSync, spawnSync } from 'child_process'

// gh is spawned without a shell, on Windows too (gh.exe needs none): a shell joins the arguments with spaces and no
// quoting, so `--title 'Example data'` reached gh as a title and a file named `data`.

/** The repository ('owner/repo') of `cwd`'s `origin` remote. */
export function repoSlug(cwd = process.cwd()) {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' }).trim()
    const m = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/.exec(url)
    if (m) return `${m[1]}/${m[2]}`
  } catch { /* no git */ }
  throw new Error('cannot tell the GitHub repository from `git remote get-url origin`')
}

export const hasGh = () => spawnSync('gh', ['--version'], { stdio: 'ignore' }).status === 0
export const downloadUrl = (repo, release, name) => `https://github.com/${repo}/releases/download/${release}/${name}`

/** The release's assets (name -> {id, size}), and its id; null when it does not exist. */
export async function releaseAssets(repo, release) {
  const token = process.env.GITHUB_TOKEN
  if (hasGh()) {
    const r = spawnSync('gh', ['release', 'view', release, '--repo', repo, '--json', 'assets,databaseId'], { encoding: 'utf8' })
    if (r.status !== 0) return null
    const v = JSON.parse(r.stdout)
    return { id: v.databaseId, assets: new Map(v.assets.map(a => [a.name, { size: a.size }])) }
  }
  if (!token) throw new Error('publishing needs `gh auth login` or GITHUB_TOKEN (contents: write)')
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${release}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`)
  const v = await res.json()
  const assets = new Map()
  for (let page = 1; ; page++) {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/${v.id}/assets?per_page=100&page=${page}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } })
    const list = await r.json()
    for (const a of list) assets.set(a.name, { id: a.id, size: a.size })
    if (list.length < 100) break
  }
  return { id: v.id, assets }
}

/** A prerelease that is never the latest (desktop Studio's updater reads the latest). */
export async function createRelease(repo, release, { title, notes }) {
  if (hasGh()) {
    const r = spawnSync('gh', ['release', 'create', release, '--repo', repo, '--prerelease', '--latest=false', '--title', title, '--notes', notes], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error('gh release create failed')
    return
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/releases`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
    body: JSON.stringify({ tag_name: release, name: title, body: notes, prerelease: true, make_latest: 'false' }),
  })
  if (!res.ok) throw new Error(`creating the release: HTTP ${res.status} ${await res.text()}`)
}

/** Upload one file to a release. `clobber` replaces an asset of the same name (gh --clobber; REST: delete, then upload). */
export async function uploadAsset(repo, release, releaseId, file, { clobber = false, existingId } = {}) {
  if (hasGh()) {
    const r = spawnSync('gh', ['release', 'upload', release, file, '--repo', repo, ...(clobber ? ['--clobber'] : [])], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error(`gh release upload ${path.basename(file)} failed`)
    return
  }
  if (clobber && existingId) await deleteAsset(repo, release, path.basename(file), existingId)
  const res = await fetch(`https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(path.basename(file))}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'content-type': 'application/octet-stream' },
    body: fs.readFileSync(file),
  })
  if (!res.ok) throw new Error(`uploading ${path.basename(file)}: HTTP ${res.status}`)
}

/** Delete one asset from a release, by name (gh) or by id (REST). */
export async function deleteAsset(repo, release, name, id) {
  if (hasGh()) {
    const r = spawnSync('gh', ['release', 'delete-asset', release, name, '--repo', repo, '--yes'], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error(`gh release delete-asset ${name} failed`)
    return
  }
  if (!id) throw new Error(`deleting ${name} needs its asset id`)
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } })
  if (!res.ok && res.status !== 404) throw new Error(`deleting ${name}: HTTP ${res.status}`)
}
