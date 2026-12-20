// The Point Cloud and Gaussian Splats scenes, played headless and offline: their panels hand the first dataset's
// address to the Datasets source, the Data Binding under each node asks its parent to load it, and the scene's bar says
// where that load is (headless, with no renderer to read the file for, it stays loading). Nothing here reaches the
// network: fetch is refused.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Data, Logger, type UIButtonNode } from 'cleo'
import { openProject, type TestGame } from 'cleo/testing'
import { dataReady, exampleScript } from '@tools/exampleKit/testKit'

const urlsIn = (source: string) => [...source.matchAll(/url: '([^']+)'/g)].map(m => m[1])
const DATASETS = dataReady() ? exampleScript('/Viewer/Scripts/Datasets.script') : ''

describe.skipIf(!dataReady())('the scenes that load their data from an address', { timeout: 300_000 }, () => {
  let game: TestGame | null = null
  let errors: string[] = []
  let spy: ReturnType<typeof vi.spyOn>
  const asked: string[] = []

  beforeEach(() => {
    errors = []
    asked.length = 0
    spy = vi.spyOn(Logger, 'error').mockImplementation((message: unknown) => { errors.push(String(message)) })
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => { asked.push(String(input)); throw new TypeError('offline') }))
  })
  afterEach(() => {
    game?.dispose()
    game = null
    spy.mockRestore()
    vi.unstubAllGlobals()
  })

  /** Play `scene` for a second. */
  async function play(scene: string) {
    game = await openProject({ scene })
    for (let i = 0; i < 10; i++) {
      game.step(0.1)
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    return game
  }

  for (const [scene, nodeName, key, panelName] of [
    ['Point Cloud', 'Lidar', 'cloud', 'Cloud Panel'],
    ['Gaussian Splats', 'Capture', 'splats', 'Splat Panel'],
  ] as const) {
    it(`${scene}: asks for the first dataset's address, and says how its load is going`, async () => {
      const g = await play(scene)
      const panel = g.find(panelName)!
      const node = g.find(nodeName)!
      const url = panel.dataset.url
      expect(urlsIn(DATASETS)).toContain(url)
      expect(Data.latest('Datasets', key)?.values.url).toBe(url)
      expect(node.boundAssetState?.asset).toBe(url)
      const bar = g.find('Scene Bar')!
      expect(['loading', 'failed']).toContain(bar.status.phase)
      expect(bar.status.text).toContain(decodeURIComponent(url.split('/').pop()!))
      expect(errors).toEqual([])
    })
  }

  it('Point Cloud: another dataset replaces the first', async () => {
    const g = await play('Point Cloud')
    const panel = g.find('Cloud Panel')!
    const first = panel.dataset.url
    ;(panel.find('Dataset/Autzen, ground removed') as UIButtonNode).press()
    g.step(0.2)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(panel.dataset.url).not.toBe(first)
    expect(g.find('Lidar')!.boundAssetState?.asset).toBe(panel.dataset.url)
  })

  it('every address is one of the two hosts the credits name', () => {
    for (const url of urlsIn(DATASETS))
      expect(url).toMatch(/^https:\/\/(s3\.amazonaws\.com\/hobu-lidar\/|raw\.githubusercontent\.com\/nianticlabs\/spz\/[0-9a-f]{40}\/)/)
  })
})
