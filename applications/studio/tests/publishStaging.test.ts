import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { stagePacks, type DesktopBridge } from '../src/features/publish/publishClient'
import type { PublishFiles } from '../src/workers/projectJobs'

// A large application's packs reach the desktop shell one at a time (publishClient.ts stagePacks; the shell's
// publish:stage and publish:stage-pack), each let go of once it is written: one call carrying every pack copied them
// all at once across the bridge and over IPC, and ran Studio's page out of memory on a 1 GB application.

const files = (n: number): PublishFiles => ({
  indexHtml: '<html></html>', playerFiles: {}, scriptsJs: '', dataBin: new ArrayBuffer(16),
  packs: Array.from({ length: n }, (_, i) => ({ file: `packs/${String(i).padStart(20, '0')}.bin`, bytes: new ArrayBuffer(8 + i) })),
} as unknown as PublishFiles)

describe('staging the packs', () => {
  it('sends each pack on its own, then names them in the files without their bytes', async () => {
    const sent: { stage: string; file: string; bytes: number }[] = []
    const bridge = {
      publishStage: async () => 'cleo-packs-1',
      publishStagePack: async (stage: string, file: string, bytes: ArrayBuffer) => { sent.push({ stage, file, bytes: bytes.byteLength }); return true },
    } as unknown as DesktopBridge
    const input = files(3)
    const out = await stagePacks(bridge, input)
    expect(sent.map(s => s.bytes)).toEqual([8, 9, 10])
    expect(sent.every(s => s.stage === 'cleo-packs-1')).toBe(true)
    expect(out.packsStage).toBe('cleo-packs-1')
    expect(out.packs).toEqual(input.packs.map(p => ({ file: p.file })))
    // The page holds none of them any more.
    expect(input.packs.every(p => (p as { bytes?: ArrayBuffer }).bytes === undefined)).toBe(true)
    expect(out.dataBin.byteLength).toBe(16)
  })

  it('leaves the files as they are for a shell that cannot stage', async () => {
    const input = files(2)
    expect(await stagePacks({} as DesktopBridge, input)).toBe(input)
  })

  it('is what the shell offers and takes', () => {
    const desktop = (f: string) => readFileSync(join(__dirname, '..', '..', 'app-kit', 'desktop', f), 'utf-8')
    expect(desktop('preload.js')).toContain("publishStagePack: (stage, file, bytes) => ipcRenderer.invoke('publish:stage-pack', stage, file, bytes)")
    const main = desktop('main.js')
    expect(main).toContain("ipcMain.handle('publish:stage-pack'")
    expect(main).toMatch(/if \(typeof file !== 'string' \|\| !PACK_FILE\.test\(file\)\) throw/)
    expect(main).toContain('else if (stage) await moveFile(')
    // Every publish lets go of its stage, done, cancelled or failed.
    expect(main.match(/finally \{\s+await dropPackStage\(files && files\.packsStage\);/g)?.length).toBe(2)
  })
})
