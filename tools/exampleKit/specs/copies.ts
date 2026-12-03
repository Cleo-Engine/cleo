// What every example's placed template copies are held to, run by each example's tests/project.test.ts (through
// projectSpecs): each copy can be stored as its link (templateInstances.ts) and read back as itself.
//
// For every copy in every scene of the example:
//   - it is first brought to what Studio saves for it today (parsed, resynced, serialized: normalizeCopy), the form a
//     save compacts;
//   - its diff against its template's base, laid back over that base, gives the copy;
//   - the stub, expanded from the RAW template the way every reader will and saved again, gives the copy too;
//   - and saving THAT gives the same stub again, so opening and saving a scene changes nothing in it.
// Then each scene is saved as Studio saves it (every copy as its link) and the sizes and time are reported. The
// report lists what each template's copies change, so noise (a field the engine fills in, a value it drives) shows up
// as keys nobody authored.

import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { rewriteNodeTreeRefs } from 'cleo'
import { EXAMPLE, dataReady, readThisExample } from '../testKit'
import { CopyBases, normalizeCopy } from '@studio/utils/templateBase'
import {
  alignCopyIds, applyCopyPatch, captureCopy, compactSceneJson, expandCopy, isCopyStub, isEmptyPatch, sameCopy,
  sameValue, storedSize, stubOf, topLevelCopies,
} from '@studio/utils/templateInstances'
import { cloneJson, type TemplateDiff } from '@studio/utils/templateVariants'
import { resolveMaterialRefs } from '@studio/utils/materials'
import { device, setDevice } from '@engine/graphics/rhi/deviceHandle'
import { NullDevice } from '@engine/graphics/rhi/null/nullDevice'

/** A patch's changed fields, as `path: key` (and `+ path` / `- path` for added and removed nodes). */
function patchKeys(patch: TemplateDiff): string[] {
  const out: string[] = []
  for (const [p, np] of Object.entries(patch.nodes)) {
    for (const k of Object.keys(np.merge ?? {})) out.push(`${p || '<root>'}: ${k}`)
    for (const keys of np.unset ?? []) out.push(`${p || '<root>'}: -${keys.join('.')}`)
  }
  for (const a of patch.added) out.push(`+ ${a.parent ? a.parent + '/' : ''}${a.node?.name}`)
  for (const r of patch.removed) out.push(`- ${r}`)
  return out
}

export function copySpecs(dir: string = EXAMPLE): void {
  const slug = path.basename(dir)
  describe(`the ${slug} example's placed copies, stored as their links`, () => {
    it.skipIf(!dataReady(dir))('give every copy back from its template and its diff', async () => {
      // Copies are parsed here, models and all: on the device a headless engine runs on, which draws nothing.
      if (!device) setDevice(new NullDevice())
      const { bundle } = await readThisExample(dir)
      const libs = bundle.libraries
      const ctx = { libs, scriptAssets: libs.scripts }
      const bases = new CopyBases(ctx)
      const failures: string[] = []
      const byTemplate = new Map<string, { copies: number; empty: number; keys: Map<string, number> }>()
      const sizes: string[] = []

      for (const data of Object.values<any>(bundle.scenes)) {
        const root = cloneJson(data.scene)
        for (const { node: stored, parent } of topLevelCopies(root)) {
          if (isCopyStub(stored)) continue
          const template = bases.templateOf(stored)
          const label = `${stored.name} (${template?.name ?? 'no template'})`
          const saved = await normalizeCopy(stored, ctx)
          const base = saved ? await bases.baseFor(saved) : null
          if (!saved || !base || !template) { failures.push(`${label}: did not build`); continue }
          // The scene as Studio would save it now, for the whole-scene save below.
          parent.children[parent.children.indexOf(stored)] = saved
          const now = cloneJson(saved)
          const remap = alignCopyIds(now, base)
          const renumber = (n: any) => { if (remap.has(n.id)) n.id = remap.get(n.id); for (const c of n.children ?? []) renumber(c) }
          renumber(now)
          rewriteNodeTreeRefs(now, id => remap.get(id) ?? id)

          const patch = captureCopy(now, base)
          const over = cloneJson(base)
          applyCopyPatch(over, patch)
          if (!sameCopy(over, now)) failures.push(`${label}: its diff laid over its base is not the copy`)
          const stub = stubOf(now, patch)
          const expanded = await normalizeCopy(expandCopy(stub, template, json => resolveMaterialRefs(json, libs.materials)), ctx)
          if (!expanded || !sameCopy(expanded, now)) failures.push(`${label}: its stub, expanded and saved again, is not the copy`)
          else if (!sameValue(stubOf(expanded, captureCopy(expanded, base)), stub)) failures.push(`${label}: saving it again changes its stub`)

          const entry = byTemplate.get(template.name) ?? { copies: 0, empty: 0, keys: new Map() }
          entry.copies++
          if (isEmptyPatch(patch)) entry.empty++
          for (const k of patchKeys(patch)) entry.keys.set(k, (entry.keys.get(k) ?? 0) + 1)
          byTemplate.set(template.name, entry)
        }

        // The whole scene saved as Studio saves it, with bases built afresh (as the first save of a session does).
        const before = storedSize(root)
        const started = performance.now()
        const result = await compactSceneJson(root, new CopyBases(ctx).baseFor)
        const ms = Math.round(performance.now() - started)
        const whole = result.inline.filter(c => c.reason !== 'not-smaller')
        if (whole.length) failures.push(`${whole.length} copies saved whole: ${whole.map(c => `${c.name} (${c.reason})`).join(', ')}`)
        const after = storedSize(root)
        sizes.push(`  ${data.scene?.name ?? 'scene'}: ${result.stubs} stubs, ${result.inline.length} whole; ` +
          `${(before / 1e6).toFixed(2)} MB -> ${(after / 1e6).toFixed(2)} MB (${Math.round(100 * (1 - after / before))}% smaller); ${ms} ms`)
      }

      const lines = [...byTemplate].map(([name, e]) =>
        `  ${name}: ${e.copies} cop${e.copies === 1 ? 'y' : 'ies'}, ${e.empty} unchanged` +
        (e.keys.size ? `; changed: ${[...e.keys].map(([k, n]) => `${k} x${n}`).join(', ')}` : ''))
      console.log(`[copies] ${slug}\n${lines.join('\n')}\n[saved] ${slug}\n${sizes.join('\n')}`)
      expect(failures).toEqual([])
    }, 900_000)
  })
}
