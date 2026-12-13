import type { AddonManifest } from '../features/addons/types'

// Every addon folder of src/addons, found by its `manifest.ts` (whose default export is the addon's manifest):
// adding an addon is adding a folder. Read at startup, which is why a manifest stays light and its module (`load`)
// is imported only when a project turns the addon on. Studio's own addons (the MCP server, Claude Code) are listed in
// features/addons/registry.ts, before these.

const found = import.meta.glob<AddonManifest>('./*/manifest.ts', { eager: true, import: 'default' })

/** The addons of src/addons, by name. */
export const DISCOVERED_ADDONS: readonly AddonManifest[] = Object.entries(found)
  .map(([path, manifest]) => {
    if (!manifest?.id) throw new Error(`${path} exports no addon manifest (export default defineAddon({...}))`)
    return manifest
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
