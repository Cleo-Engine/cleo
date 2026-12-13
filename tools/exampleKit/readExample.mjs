// Read a shipped example the way Studio does, from Node: a project folder (examples/<slug>/, see folder.mjs),
// or a bundle in either format (what the gallery serves from applications/studio/public/examples/<slug>/).
//
// Bundle format 2 keeps no payload in the JSON — geometry, terrain blobs and textures sit in `assets.bin` behind
// markers — and a folder keeps them in Blobs/, so code that inspects an example (its tests, the gallery) cannot
// just JSON.parse the files. This runs Studio's own reader over either, which inflates every payload
// back into the original JSON, and offers the result under the familiar bundle paths.

import fs from 'fs'
import path from 'path'
import { bundleModules, copyModules } from './editorModules.mjs'
import { isExampleFolder, readExampleFolder, settleScriptCopies } from './folder.mjs'

export { bundleModules }

/** A `BundleSource` over a bundle folder on disk. */
export function folderSource(dir) {
  const file = (p) => path.join(dir, ...p.split('/'))
  return {
    async json(p) {
      const f = file(p)
      return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null
    },
    async bytes(p) {
      const f = file(p)
      if (!fs.existsSync(f)) return null
      const b = fs.readFileSync(f)
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    },
    async scenePaths(manifest) {
      return (manifest.sceneMetas ?? []).map(m => `scenes/${m.id}.json`)
    },
  }
}

/**
 * The fully inflated bundle at `dir` (a project folder or a bundle), plus `read(...parts)` answering the bundle's
 * paths (`manifest.json`, `vfs.json`, `libraries/<name>.json`, `scenes/<id>.json`, `textures/index.json`) from it.
 * Treat everything it returns as read-only.
 *
 * `expandCopies`: rebuild the placed copies its scenes store as links into whole copies, as Studio reads them (with
 * the materials their templates embed: what a tool or test reads of a copy is its nodes, not its look). Off, the
 * scenes are as stored, for a tool that writes the example back.
 */
export async function readExample(dir, { expandCopies = false } = {}) {
  const { bundle } = isExampleFolder(dir)
    ? await readExampleFolder(dir)
    : await bundleModules().readBundle(folderSource(dir))
  if (expandCopies) {
    const { expandSceneJson } = copyModules()
    const templates = new Map((bundle.libraries?.templates ?? []).map(t => [t.id, t]))
    for (const file of Object.values(bundle.scenes ?? {})) if (file?.scene) expandSceneJson(file.scene, id => templates.get(id))
    // A copy's nodes come from its template, which keeps no source on them: each gets the library's, as the scene's
    // own nodes did on reading (a folder leaves those copies out; a reader puts them back).
    settleScriptCopies(bundle, { fill: true, templates: false })
  }
  const read = (...parts) => {
    const p = parts.join('/')
    if (p === 'manifest.json') return bundle.manifest
    if (p === 'vfs.json') return bundle.vfs
    if (p === 'textures/index.json') return bundle.textures.map(t => ({ id: t.id, mime: t.mime, config: t.config }))
    let m = p.match(/^libraries\/(\w+)\.json$/)
    if (m) return bundle.libraries[m[1]] ?? null
    m = p.match(/^scenes\/(\w+)\.json$/)
    if (m) return bundle.scenes[m[1]] ?? null
    throw new Error(`readExample: no bundle entry for ${p}`)
  }
  return { bundle, read }
}
