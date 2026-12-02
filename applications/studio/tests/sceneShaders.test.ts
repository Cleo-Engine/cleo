import { describe, expect, it, vi, beforeEach } from 'vitest'
import { CustomMaterial, Scene, SPAWN_WARMUP_HOLDER, type Material } from 'cleo'
import type { LoadStepHandle } from '@cleo/app-kit/feedback/loadingStore'

// The loading screen holds on "Compiling shaders" until the renderer has built everything the open scene can draw
// with (Renderer.prepareShaders); at startup that one step counts the engine's own programs first. The step must settle whatever happens, show the count as it
// moves, and the WGSL translator must be loaded first when a custom material needs it on WebGPU.

const translator = vi.hoisted(() => ({ calls: 0 }))
vi.mock('@cleo/app-kit/engine/wgslTranslator', () => ({
  ensureWgslTranslator: async () => { translator.calls++; return true },
}))

import { prepareSceneShaders, sceneHasCustomMaterials, ensureTranslatorFor, engineShaderProgress, scenePrograms, sceneProgramSource,
         ensureScenePrograms, type ShaderPreparer } from '../src/utils/sceneShaders'

function sceneWith(opts: { model?: Material[]; screen?: Material[] } = {}): Scene {
  return {
    modelsExceptTerrain: opts.model ? [{ model: { materials: opts.model } }] : [],
    landscapes: [],
    cameras: opts.screen ? [{ screenMaterials: opts.screen }] : [{ screenMaterials: [] }],
  } as unknown as Scene
}

function recorder(): { step: LoadStepHandle; log: string[] } {
  const log: string[] = []
  const step: LoadStepHandle = {
    start: () => { log.push('start'); return step },
    progress: (d, n, detail) => { log.push(`progress ${d}/${n}${detail ? ' ' + detail : ''}`); return step },
    done: (detail) => { log.push(`done ${detail ?? ''}`.trim()); return step },
    fail: (m) => { log.push(`fail ${m}`); return step },
    skip: (detail) => { log.push(`skip ${detail ?? ''}`.trim()); return step },
  }
  return { step, log }
}

function renderer(backend: string, run: ShaderPreparer['prepareShaders']): ShaderPreparer {
  return { backend, prepareShaders: run }
}

beforeEach(() => { translator.calls = 0 })

describe('compiling the open scene\'s shaders', () => {
  it('finds a custom material on a model or in any camera\'s screen materials', () => {
    const screen = CustomMaterial.Create(null, 'screen')
    const surface = CustomMaterial.Create(null, 'forward')
    expect(sceneHasCustomMaterials(sceneWith())).toBe(false)
    expect(sceneHasCustomMaterials(sceneWith({ model: [{} as Material] }))).toBe(false)
    expect(sceneHasCustomMaterials(sceneWith({ model: [surface] }))).toBe(true)
    expect(sceneHasCustomMaterials(sceneWith({ screen: [screen] }))).toBe(true)
  })

  it('loads the translator first on WebGPU when a custom material needs it, and only then', async () => {
    const custom = sceneWith({ screen: [CustomMaterial.Create(null, 'screen')] })
    await ensureTranslatorFor({ backend: 'webgl2' }, custom)
    await ensureTranslatorFor({ backend: 'webgpu' }, sceneWith())
    expect(translator.calls).toBe(0)
    await ensureTranslatorFor({ backend: 'webgpu' }, custom)
    expect(translator.calls).toBe(1)
  })

  it('shows the count as it moves, without repeats, and what it built', async () => {
    const { step, log } = recorder()
    const r = renderer('webgpu', async (_scene, options) => {
      options.onProgress?.(0, 0)
      options.onProgress?.(0, 2)
      options.onProgress?.(0, 2)
      options.onProgress?.(1, 2)
      options.onProgress?.(2, 2)
      return { built: 2, remaining: 0, timedOut: false, seconds: 1 }
    })
    await prepareSceneShaders(r, sceneWith(), step)
    expect(log).toEqual(['start', 'progress 0/2', 'progress 1/2', 'progress 2/2', 'done 2 built'])
  })

  it("is one count at startup: the engine's programs, held short of done, then the scene's on top", async () => {
    const { step, log } = recorder()
    engineShaderProgress(step, 40, 120)
    const engine = engineShaderProgress(step, 120, 120)
    // All 120 in, but the step is not finished: the scene's shaders are still to come.
    expect(log).toEqual(['progress 40/121', 'progress 120/121'])
    log.length = 0
    const r = renderer('webgpu', async (_scene, options) => {
      options.onProgress?.(0, 3)
      options.onProgress?.(3, 3)
      return { built: 3, remaining: 0, timedOut: false, seconds: 1 }
    })
    await prepareSceneShaders(r, sceneWith(), step, undefined, engine)
    expect(log).toEqual(['start', 'progress 120/123', 'progress 123/123', 'done 123 built'])
  })

  it('says when nothing needed building, and when it gave up waiting', async () => {
    const quiet = recorder()
    await prepareSceneShaders(renderer('webgl2', async () => ({ built: 0, remaining: 0, timedOut: false, seconds: 0 })),
                              sceneWith(), quiet.step)
    expect(quiet.log).toEqual(['start', 'done up to date'])
    const slow = recorder()
    await prepareSceneShaders(renderer('webgpu', async () => ({ built: 3, remaining: 2, timedOut: true, seconds: 300 })),
                              sceneWith(), slow.step)
    expect(slow.log.at(-1)).toBe('done 2 still building')
  })

  it('settles the step on an error, and skips it with no renderer or once the project closed', async () => {
    const broken = recorder()
    await prepareSceneShaders(renderer('webgpu', async () => { throw new Error('device lost') }), sceneWith(), broken.step)
    expect(broken.log).toEqual(['start', 'fail device lost'])
    const none = recorder()
    await prepareSceneShaders(null, sceneWith(), none.step)
    expect(none.log).toEqual(['skip no renderer'])
    const closed = recorder()
    const abort = new AbortController()
    await prepareSceneShaders(renderer('webgpu', async () => { abort.abort(); return { built: 0, remaining: 1, timedOut: false, seconds: 0 } }),
                              sceneWith(), closed.step, abort.signal)
    expect(closed.log).toEqual(['start', 'skip closed'])
  })

  it('draws what the scene can spawn with it, and takes it away after, whatever happens', async () => {
    // The Sandbox's first shot: its muzzle flash and bullet hole are templates the scene never places.
    const scene = new Scene()
    const spark = () => [{ id: 's1', name: 'Spark', type: 'node', script: 'export default class {}', children: [] }]
    const holderIn = (sc: Scene) => sc.root.children.some(c => c.name === SPAWN_WARMUP_HOLDER)
    let during = false, count = 0
    const ok = recorder()
    await prepareSceneShaders(renderer('webgpu', async (sc, options) => {
      during = holderIn(sc)
      count = options.warmup?.count ?? 0
      return { built: 1, remaining: 0, timedOut: false, seconds: 0 }
    }), scene, ok.step, undefined, undefined, spark)
    expect(during).toBe(true)
    expect(count).toBe(1)
    expect(holderIn(scene)).toBe(false)
    expect(ok.log.at(-1)).toBe('done 1 built')

    const broken = recorder()
    await prepareSceneShaders(renderer('webgpu', async () => { throw new Error('device lost') }), scene, broken.step,
                              undefined, undefined, spark)
    expect(broken.log.at(-1)).toBe('fail device lost')
    expect(holderIn(scene)).toBe(false)
  })

  it("still builds the scene's own shaders when what it can spawn cannot be read", async () => {
    const { step, log } = recorder()
    let asked = false
    await prepareSceneShaders(renderer('webgl2', async (_sc, options) => {
      asked = true
      expect(options.warmup).toBeUndefined()
      return { built: 0, remaining: 0, timedOut: false, seconds: 0 }
    }), new Scene(), step, undefined, undefined, () => { throw new Error('library gone') })
    expect(asked).toBe(true)
    expect(log).toEqual(['start', 'done up to date'])
  })
})

// Only what the project uses: the effects its scripts can switch on are prepared with the scene, and the scene's
// programs are linked side by side before it parses (Studio's engine boots with its core and editor ones alone).
describe('what the project uses', () => {
  it('prepares the effects its scripts can switch on, and every one when they cannot be read', async () => {
    const seen: unknown[] = []
    const run: ShaderPreparer['prepareShaders'] = async (_sc, options) => {
      seen.push(options.switchable ? [...options.switchable] : undefined)
      return { built: 0, remaining: 0, timedOut: false, seconds: 0 }
    }
    await prepareSceneShaders(renderer('webgpu', run), new Scene(), recorder().step, undefined, undefined, undefined,
                              () => new Set(['bloom', 'depthOfField'] as const))
    await prepareSceneShaders(renderer('webgpu', run), new Scene(), recorder().step, undefined, undefined, undefined,
                              () => { throw new Error('library gone') })
    await prepareSceneShaders(renderer('webgpu', run), new Scene(), recorder().step)
    expect(seen).toEqual([['bloom', 'depthOfField'], undefined, undefined])
  })

  it("reads a scene's programs off its saved JSON, its settings and what its scripts name", () => {
    const blob = { scene: { type: 'scene', children: [{ type: 'decal', children: [] }, { type: 'tilemap', children: [] }] },
                   config: { render: { bloomEnabled: false, dofEnabled: false } } }
    const names = scenePrograms(sceneProgramSource(blob))
    expect(names).toEqual(expect.arrayContaining(['decalSurface', 'decalResolve', 'decalColor', 'tilemap']))
    expect(names).not.toContain('bloom')
    expect(names).not.toContain('dofGather')
    const scripted = scenePrograms(sceneProgramSource(blob, [{ source: 'Game.updateRenderSettings({ dofEnabled: true })' }, { source: 42 }]))
    expect(scripted).toEqual(expect.arrayContaining(['dofCoc', 'dofGather', 'dofComposite']))
    expect(scenePrograms(sceneProgramSource(null)).length).toBeGreaterThan(0)
  })

  it("links them in the startup's one shaders count, after the engine's, and never fails the load", async () => {
    const { step, log } = recorder()
    const asked: string[][] = []
    const preparer: ShaderPreparer = {
      backend: 'webgl2', prepareShaders: async () => ({ built: 0, remaining: 0, timedOut: false, seconds: 0 }),
      ensurePrograms: async (names, onProgress) => { asked.push([...names]); onProgress?.(0, 3); onProgress?.(3, 3); return 3 },
    }
    const counted = await ensureScenePrograms(preparer, { roots: [{ type: 'decal', children: [] }] }, step, { done: 40, total: 40 })
    expect(asked[0]).toEqual(expect.arrayContaining(['decalSurface']))
    expect(counted).toEqual({ done: 43, total: 43 })
    // Held short of done: the scene's sweep is still to come in the same step.
    expect(log).toEqual(['progress 40/44', 'progress 43/44'])
    const failing: ShaderPreparer = { ...preparer, ensurePrograms: async () => { throw new Error('context lost') } }
    expect(await ensureScenePrograms(failing, { roots: [] }, step, { done: 1, total: 1 })).toEqual({ done: 1, total: 1 })
    expect(await ensureScenePrograms({ backend: 'webgpu', prepareShaders: preparer.prepareShaders }, { roots: [] })).toEqual({ done: 0, total: 0 })
  })

  it('links what the scene can spawn before its sweep draws it', async () => {
    const order: string[] = []
    const preparer: ShaderPreparer = {
      backend: 'webgl2',
      prepareShaders: async () => { order.push('sweep'); return { built: 0, remaining: 0, timedOut: false, seconds: 0 } },
      ensurePrograms: async (names) => { order.push(`ensure ${[...names].includes('decalSurface')}`); return 0 },
    }
    await prepareSceneShaders(preparer, new Scene(), recorder().step, undefined, undefined,
                              () => [{ id: 'h', name: 'Hole', type: 'decal', children: [] }])
    expect(order).toEqual(['ensure true', 'sweep'])
  })
})
