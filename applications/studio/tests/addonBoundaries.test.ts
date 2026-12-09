import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { DISCOVERED_ADDONS } from '../src/addons'
import { BUILT_IN_ADDONS } from '../src/features/addons/registry'

// An addon in src/addons is written against the addon API (src/addons/api) and nothing else of Studio: that is what
// lets anyone write one, and what lets Studio change its insides without breaking them. Every addon folder is held to
// it here, as noNativeDialogs.test.ts holds the whole source to its rule.

const ADDONS = path.join(__dirname, '../src/addons')
const DOCS = path.resolve(__dirname, '../../../docs')

const addonFolders = () => readdirSync(ADDONS).filter(name => name !== 'api' && statSync(path.join(ADDONS, name)).isDirectory())
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const full = path.join(dir, name)
  if (statSync(full).isDirectory()) return sourceFiles(full)
  return /\.(ts|tsx)$/.test(name) ? [full] : []
})
/** Every module specifier a file imports or re-exports, static or dynamic. */
const importsOf = (source: string): string[] => [
  ...source.matchAll(/(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]/g),
  ...source.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ...source.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm),
].map(m => m[1])

describe('the addons of src/addons', () => {
  it('import only the addon API, their own folder and packages', () => {
    const offenders: string[] = []
    for (const folder of addonFolders()) {
      for (const file of sourceFiles(path.join(ADDONS, folder))) {
        for (const spec of importsOf(readFileSync(file, 'utf8'))) {
          if (!spec.startsWith('.')) continue // a package (jszip, react)
          if (spec.startsWith('./')) continue // its own folder
          if (spec === '../api' || spec === '../api/manifest') continue
          offenders.push(`${path.relative(ADDONS, file)} imports ${spec}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('are each found by their manifest, with a unique id and an existing docs page', () => {
    const folders = addonFolders()
    expect(folders.length).toBeGreaterThan(0)
    for (const folder of folders) expect(existsSync(path.join(ADDONS, folder, 'manifest.ts')), `${folder}/manifest.ts`).toBe(true)
    expect(DISCOVERED_ADDONS.map(a => a.id).sort()).toHaveLength(folders.length)
    const ids = BUILT_IN_ADDONS.map(a => a.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const a of DISCOVERED_ADDONS) {
      expect(existsSync(path.join(DOCS, `${a.docPage}.md`)), a.docPage).toBe(true)
      for (const p of a.panels ?? []) expect(existsSync(path.join(DOCS, `${p.docPage}.md`)), p.docPage).toBe(true)
      // A logo is only for an addon built on another company's service (projectFeatures.test.ts lists them).
      if (a.logo) expect(typeof a.logo, `${a.id} logo`).toBe('function')
      expect(typeof a.load).toBe('function')
    }
    // Discovered addons follow Studio's own, by name.
    expect(BUILT_IN_ADDONS.slice(-DISCOVERED_ADDONS.length)).toEqual(DISCOVERED_ADDONS)
  })

  it("keep the addon API's manifest half light: no Studio UI, so reading every manifest at startup stays cheap", () => {
    const manifestApi = readFileSync(path.join(ADDONS, 'api/manifest.tsx'), 'utf8')
    expect(importsOf(manifestApi).filter(s => s.startsWith('.') && !/features\/addons\/types$/.test(s))).toEqual([])
    for (const folder of addonFolders()) {
      const manifest = readFileSync(path.join(ADDONS, folder, 'manifest.ts'), 'utf8')
      const relative = importsOf(manifest).filter(s => s.startsWith('.'))
      // Its logo file, the light API, and its module only behind `load` (a dynamic import).
      for (const spec of relative) expect(['../api/manifest', './addon'].includes(spec) || /^\.\/logo\.(svg|png|webp)$/.test(spec), `${folder}: ${spec}`).toBe(true)
      expect(manifest, folder).toMatch(/load:\s*\(\)\s*=>\s*import\('\.\/addon'\)/)
    }
  })
})
