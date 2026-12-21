// Every shader the open scene can draw with, built before Studio shows it: the loading screen of a project
// (or of a scene opened in it) holds on this step until the renderer has nothing left to compile for the scene
// (Renderer.prepareShaders). Custom materials included, and every camera's screen materials, which nothing
// looks through until Play.
//
// Why: on WebGPU a pipeline's shader compiles when the pipeline is made. On Electron 31, whose Windows runtime had
// no dxcompiler.dll, Chromium's D3D12 backend compiled the big ones with FXC for seconds each (the Sketch project's
// pencil screen material took 45 s); Electron 45 ships DXC, many times faster, but a cold compile still takes a
// while. Built while the project was already open, a material popped in late, and the application camera's effect
// arrived well into Play.
//
// What the scene can SPAWN is drawn with it too (`spawnables`, mounted by spawnWarmup.ts): a template only a script
// instantiates met its shaders the frame it first appeared, and the Sandbox's first shot froze the application for
// seconds while its muzzle flash's particles and its bullet hole's decal compiled.
//
// Only what the PROJECT uses, though, never the engine's every shader: Studio's engine boots with its core and
// editor programs alone (`lazyPrograms`), each scene's own are linked before it parses (`ensureScenePrograms`), and
// of the effects an application can switch on in play the sweep prepares those on in the settings and those the
// project's scripts name (`effects`). Anything else (an effect turned on in the settings panel, a node type added)
// builds when it is first drawn: off the main thread where the draw can wait a few frames.

import { CustomMaterial, mountSpawnWarmup, createProgramUsage, usageFromSceneJson, usageFromRenderSettings,
         usageFromScriptSources, castsShadows, type Scene, type RenderSettings, type SwitchableEffect } from 'cleo'
import type { LoadStepHandle } from '@cleo/app-kit/feedback/loadingStore'
import { ensureWgslTranslator } from '@cleo/app-kit/engine/wgslTranslator'

/** What this module needs of the renderer. */
export interface ShaderPreparer {
  readonly backend: string
  prepareShaders(scene: Scene, options: {
    onProgress?: (done: number, total: number) => void
    signal?: AbortSignal
    warmup?: { readonly count: number; beforeFrame(dt: number): void }
    switchable?: ReadonlySet<SwitchableEffect>
  }): Promise<{ built: number; remaining: number; timedOut: boolean; seconds: number }>
  ensurePrograms?(names: Iterable<string>, onProgress?: (done: number, total: number) => void,
                  signal?: AbortSignal): Promise<number>
}

/** The effects a project's scripts can switch on in play (render/switchableEffects.ts). Read when the step starts. */
export type EffectSource = () => ReadonlySet<SwitchableEffect>

/** What a scene draws with, to work out its programs before it is parsed: its saved JSON and what goes with it. */
export interface SceneProgramSource {
  /** The scene's saved JSON (a scene blob's `scene`), or a template's node. */
  readonly roots: readonly unknown[]
  /** The scene's render settings (a scene blob's `config.render`). */
  readonly render?: Partial<RenderSettings> | null
  /** The project's script sources: what they can switch on counts. */
  readonly scripts?: readonly string[]
}

/** A scene blob's program source (utils/sceneStorage.ts SceneAssetData), with the project's script assets. */
export function sceneProgramSource(data: { readonly scene?: unknown; readonly config?: { readonly render?: Partial<RenderSettings> } } | null | undefined,
                                   scripts: readonly { readonly source?: unknown }[] = []): SceneProgramSource {
  return {
    roots: data?.scene ? [data.scene] : [],
    render: data?.config?.render ?? null,
    scripts: scripts.map(a => a.source).filter((src): src is string => typeof src === 'string'),
  }
}

/**
 * The programs (logical names, programUsage.ts) `source` draws with: its models' materials, landscapes, water,
 * particles, sky, the effects its settings and scripts switch on. What a lazy engine (`lazyPrograms`) links
 * before the scene parses; the ones it misses build the first time they are drawn.
 */
export function scenePrograms(source: SceneProgramSource): string[] {
  const use = createProgramUsage()
  const roots = source.roots.filter(r => r && typeof r === 'object')
  const shadows = roots.some(castsShadows)
  for (const root of roots) usageFromSceneJson(root, use, shadows)
  usageFromRenderSettings(source.render ?? undefined, use)
  if (source.scripts?.length) usageFromScriptSources(source.scripts, use)
  return [...use.names]
}

/**
 * Link the programs `source` draws with that the engine has not built yet, side by side, reported in `step` (the
 * startup's one shaders step, after `already`: the engine's own). Before the scene parses: parsing a model reads
 * its program's attributes, and on WebGL 2 a program it found missing would be linked there, alone, one after
 * another. Resolves with the step's count so far. Never fails the load: what it misses builds on first use.
 */
export async function ensureScenePrograms(renderer: ShaderPreparer | null | undefined, source: SceneProgramSource,
                                          step?: LoadStepHandle, already: CountedShaders = { done: 0, total: 0 },
                                          signal?: AbortSignal): Promise<CountedShaders> {
  if (!renderer?.ensurePrograms) return already
  let counted = already
  try {
    await renderer.ensurePrograms(scenePrograms(source), (done, total) => {
      counted = { done: already.done + done, total: already.total + total }
      if (step) engineShaderProgress(step, counted.done, counted.total)
    }, signal)
  } catch { /* the draws that want them build them */ }
  return counted
}

/** What a scene can spawn, as subtrees to draw with it while its shaders are prepared. Read when the step starts. */
export type SpawnableSource = () => unknown[] | Promise<unknown[]>

/** Whether `scene` draws with a custom material anywhere: a model, a landscape, or any camera's screen materials. */
export function sceneHasCustomMaterials(scene: Scene): boolean {
  for (const node of scene.modelsExceptTerrain)
    if (node.model?.materials?.some(m => m instanceof CustomMaterial)) return true
  for (const landscape of scene.landscapes)
    if (landscape.terrain?.material instanceof CustomMaterial) return true
  for (const camera of scene.cameras)
    if (camera.screenMaterials.some(m => m instanceof CustomMaterial)) return true
  return false
}

/**
 * On WebGPU a custom material draws through WGSL translated from its GLSL by naga, which Studio otherwise
 * loads only with the material inspector; the translation saved with the material goes stale with any engine
 * change to its prelude. Load the translator before the scene first draws when the scene has custom materials,
 * or they draw nothing (or the magenta fallback) until the inspector is opened.
 */
export async function ensureTranslatorFor(renderer: { readonly backend: string } | null | undefined, scene: Scene): Promise<void> {
  if (renderer?.backend === 'webgpu' && sceneHasCustomMaterials(scene)) await ensureWgslTranslator()
}

/** Shaders a step has already counted before the scene's: the engine's own programs, at startup. */
export interface CountedShaders { readonly done: number; readonly total: number }

/**
 * The startup's shaders step while the engine's own programs build: their count, with one more to come (the
 * scene's shaders, counted once they are known), so the step reads as under way, not finished, through the
 * loading between the two.
 */
export function engineShaderProgress(step: LoadStepHandle, done: number, total: number): CountedShaders {
  step.progress(Math.min(done, total), total + 1)
  return { done: Math.min(done, total), total }
}

/**
 * Report `renderer.prepareShaders(scene)` as `step`: its count while it runs, then what it built. Settles the step
 * whatever happens (an error fails it), so the loading screen never waits on it forever. `already`: what the step
 * counted before (the engine's programs, when it is the startup's one shaders step), carried in its count.
 * `spawnables`: what the scene can spawn, drawn with it for the step and taken away after (spawnWarmup.ts).
 * `effects`: the effects the project's scripts can switch on (EffectSource), prepared whatever the settings; absent,
 * every switchable effect is.
 */
export async function prepareSceneShaders(renderer: ShaderPreparer | null | undefined, scene: Scene,
                                          step: LoadStepHandle, signal?: AbortSignal,
                                          already: CountedShaders = { done: 0, total: 0 },
                                          spawnables?: SpawnableSource, effects?: EffectSource): Promise<void> {
  if (!renderer) { step.skip('no renderer'); return }
  step.start()
  let warmup: ReturnType<typeof mountSpawnWarmup> | null = null
  try {
    await ensureTranslatorFor(renderer, scene)
    // What it can spawn, mounted for the sweep. Never a reason to fail the step: without it the scene's own
    // shaders are still built.
    let subtrees: unknown[] = []
    try {
      subtrees = spawnables ? await spawnables() : []
      if (subtrees.length) warmup = mountSpawnWarmup(scene, subtrees)
    } catch { warmup = null }
    // Their programs, linked side by side before the sweep's frames would link them one at a time.
    if (subtrees.length) already = await ensureScenePrograms(renderer, { roots: subtrees }, step, already, signal)
    let switchable: ReadonlySet<SwitchableEffect> | undefined
    try { switchable = effects?.() } catch { switchable = undefined }
    const spawned = warmup?.count ? ` · ${warmup.count} it can spawn` : ''
    const started = performance.now()
    let shown = ''
    const report = await renderer.prepareShaders(scene, {
      signal,
      ...(warmup?.count ? { warmup } : {}),
      ...(switchable ? { switchable } : {}),
      onProgress: (done, total) => {
        if (total <= 0) return
        // The renderer reports every frame; the screen redraws on a change, and once a second while a long
        // build keeps the count still: one shader can take a minute, and the step must read as alive (it is
        // also what keeps the loading screen's watchdog from closing on it).
        const seconds = Math.floor((performance.now() - started) / 1000)
        const left = total - done
        const detail = left > 0 && seconds >= 3 ? `${left} building · ${seconds} s${spawned}` : ''
        const key = `${done}/${total}/${detail}`
        if (key === shown) return
        shown = key
        step.progress(already.done + Math.min(done, total), already.total + total, detail)
      },
    })
    if (signal?.aborted) { step.skip('closed'); return }
    const built = already.done + report.built
    if (report.timedOut) step.done(`${report.remaining} still building`)
    else step.done(built ? `${built} built` : 'up to date')
  } catch (e) {
    step.fail(String((e as Error)?.message ?? e))
  } finally {
    warmup?.dispose()
  }
}
