// Dev guard for the local prefab catalogue (applications/studio/public/prefabs/, packed from prefabs/ by
// tools/prefabs/pack.ts), the prefab twin of tools/ensureExamples.mjs. Studio's dev server runs it in the background
// as it starts (vite.config.ts `localPrefabs`), and `npm run prefabs:local` runs it by hand after editing a prefab in
// desktop Studio. Packs only the prefabs whose folder, docs page or packing tools changed; never downloads anything.
// A prefab whose data has not been fetched is left out with a hint (npm run prefabs:fetch), and nothing here stops
// anyone from working: a failure is reported, not thrown. CLEO_PREFABS_REQUIRED=1 makes a failure an exit code.
//
// A dev Studio's Prefabs tab reads the local catalogue afresh each time it lists it, so a pack that lands while
// Studio runs shows on its next search.
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { localCatalogueState } from './prefabs/local.mjs'
import { ROOT } from './exampleKit/folder.mjs'

const say = (m) => console.log(`[prefabs] ${m}`)

try {
    const { stale, noData } = localCatalogueState()
    if (noData.length) say(`no data for ${noData.join(', ')} (left out of the local catalogue): npm run prefabs:fetch`)
    if (!stale.length) {
        say('the local catalogue is up to date')
    } else {
        say(`packing ${stale.join(', ')} into the local catalogue; the Prefabs tab lists ${stale.length === 1 ? 'it' : 'them'} once this is done`)
        // vite-node, with Studio's test config: the packer is Studio's own code (features/prefabs), which imports the
        // `cleo` barrel and its shaders.
        const viteNode = path.join(ROOT, 'node_modules', 'vite-node', 'vite-node.mjs')
        const config = path.join(ROOT, 'applications', 'studio', 'vitest.config.ts')
        const r = spawnSync(process.execPath, [viteNode, '--config', config, path.join(ROOT, 'tools', 'prefabs', 'pack.ts'), '--local', ...stale], {
            cwd: ROOT, stdio: 'inherit',
        })
        if (r.status !== 0) throw new Error(`packing stopped (exit ${r.status ?? r.signal}): the catalogue keeps what it had`)
    }
} catch (e) {
    say(e.message)
    if (process.env.CLEO_PREFABS_REQUIRED === '1') process.exit(1);
}
