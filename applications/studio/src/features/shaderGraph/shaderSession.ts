// One custom material's editing session, shared by its two editors: the code (CustomMaterialEditor in the
// inspector) and the graph (the Shader Graph dock panel). Both read and write the same typed source here, so a
// keystroke redraws the graph and a graph edit rewrites the code. Compiling stays explicit in both (the Compile
// button, Ctrl+Enter): GL compiles are synchronous main-thread work, and the material keeps its last good program
// until the user asks for the new one.
import { useMemo, useSyncExternalStore } from 'react'
import { CustomMaterial, assembleCustomFragment, customWgslHash, tryCompileCustom, vulkanUnsupportedReason } from 'cleo'
import type { CustomUniform } from 'cleo'
import { ensureGlslParser, glslParserReady, lineOf } from './glslParse'
import { extractGraph } from './extract'
import { applyGraphOp, type EditOutcome, type GraphOp } from './edit'
import { emptyLayout, placeMissing, renameKeys, type GraphLayout, type XY } from './layout'
import { registerGraphLayout } from './layoutRegistry'
import type { ShaderGraph, Span } from './types'

export interface ShaderSessionHost {
  /** The material changed: mark its tab dirty (a bare SCENE_CHANGED). */
  changed: () => void
  /** Record an undo step on the tab's history. */
  push?: (entry: { label: string; coalesceKey?: string; undo: () => void; redo: () => void }) => void
  /** Say why the graph did not make an edit. */
  refuse?: (reason: string) => void
}

export interface ShaderSessionState {
  /** The source as typed or edited: what the code editor shows. */
  source: string
  /** The source the live program (and `error`) reflect. */
  compiledSource: string
  /** Typed or graph-made changes the preview doesn't show yet: Compile applies them. */
  stale: boolean
  error: string | null
  wgslWarning: string | null
  /** The graph of the last source that parsed. */
  graph: ShaderGraph | null
  /** Set while the current source doesn't parse: the graph shows the last good one, read-only. */
  parseError: { message: string; line?: number } | null
  parserReady: boolean
  layout: GraphLayout
  /** The code editor's caret, as an offset: the graph lights the node it is in. */
  caret: number | null
  /** A request for the code editor to select and show a span (a node clicked in the graph). */
  reveal: { span: Span; seq: number } | null
  /** Lines of the source the last compile error points at. */
  errorLines: number[]
}

type Snapshot = {
  source: string
  uniforms: CustomUniform[]
  values: [string, unknown][]
  textures: [string, string][]
  layout: GraphLayout
}

const uniformSig = (us: CustomUniform[]) => us.map(u => `${u.name}:${u.type}`).join(',')
const isSamplerType = (t: string) => t === 'sampler2D' || t === 'samplerCube'

/** Lines of `src` that a GL compile log names, from its line numbers in the assembled program. */
function errorLinesOf(error: string | null, mat: CustomMaterial, src: string): number[] {
  if (!error) return []
  let full: string
  try { full = assembleCustomFragment(mat.renderMode, src, mat.uniforms) } catch { return [] }
  const at = full.indexOf(src)
  if (at < 0) return []
  const prelude = lineOf(full, at) - 1
  const total = src.split('\n').length
  const lines = new Set<number>()
  for (const m of error.matchAll(/\b0:(\d+)/g)) {
    const l = Number(m[1]) - prelude
    if (l >= 1 && l <= total) lines.add(l)
  }
  return [...lines]
}

export class ShaderSession {
  private state: ShaderSessionState
  private readonly listeners = new Set<() => void>()
  private storeTimer: ReturnType<typeof setTimeout> | null = null
  private parseTimer: ReturnType<typeof setTimeout> | null = null
  private compiledUniforms: string
  private layoutAdopted = false
  private verdictChecked = false
  private revealSeq = 0
  /** The source `state.graph` was extracted from. */
  private graphSource: string | null = null
  host: ShaderSessionHost = { changed: () => {} }

  constructor(readonly mat: CustomMaterial) {
    this.compiledUniforms = uniformSig(mat.uniforms)
    this.state = {
      source: mat.fragmentSource, compiledSource: mat.fragmentSource, stale: false, error: null, wgslWarning: null,
      graph: null, parseError: null, parserReady: glslParserReady(), layout: emptyLayout(), caret: null, reveal: null,
      errorLines: [],
    }
    // What the material tab's save stores: only once there is an arrangement worth keeping.
    registerGraphLayout(mat, () => {
      const { positions, pinned } = this.state.layout
      return Object.keys(positions).length || pinned.length ? { positions: { ...positions }, pinned: [...pinned] } : undefined
    })
    this.parseNow()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): ShaderSessionState => this.state

  private set(patch: Partial<ShaderSessionState>): void {
    const next = { ...this.state, ...patch }
    next.stale = next.source !== next.compiledSource || uniformSig(this.mat.uniforms) !== this.compiledUniforms
    this.state = next
    for (const l of this.listeners) l()
  }

  // --- Source ---------------------------------------------------------------------------------------------

  /** Typing in the code editor: stored after a pause, drawn after a shorter one. Never compiles. */
  typed(src: string): void {
    if (src === this.state.source) return
    this.set({ source: src })
    if (this.storeTimer) clearTimeout(this.storeTimer)
    this.storeTimer = setTimeout(() => {
      this.storeTimer = null
      this.mat.fragmentSource = src
      this.host.changed()
    }, 300)
    this.parseSoon()
  }

  /** Write any typed-but-unstored text into the material now (before a save reads it). */
  flush(): void {
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.mat.fragmentSource = this.state.source
  }

  /** The material's source was replaced from outside (a new scaffold, a mode switch): start over from it. */
  resetFromMaterial(): void {
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.set({ source: this.mat.fragmentSource, compiledSource: this.mat.fragmentSource, caret: null })
    this.parseNow()
  }

  /** The uniform list changed outside the graph (the Uniforms card): parameters come and go. */
  uniformsChanged(): void { this.parseNow() }

  /** A uniform's value changed outside the graph: the Parameter nodes redraw with it. */
  valuesChanged(): void { this.set({}) }

  // --- Compiling ------------------------------------------------------------------------------------------

  /** Compile `src` without adopting it: the error and WebGPU verdicts only. */
  private verdict(src: string): { ok: boolean; wgsl: string | null } {
    const res = tryCompileCustom(this.mat.renderMode, src, this.mat.uniforms)
    if (!res.ok) {
      const error = res.error ?? 'Compile error'
      this.set({ error, wgslWarning: null, errorLines: errorLinesOf(error, this.mat, src) })
      return { ok: false, wgsl: null }
    }
    if (res.wgsl) { this.set({ error: null, wgslWarning: null, errorLines: [] }); return { ok: true, wgsl: res.wgsl } }
    // No WGSL and no error means no translator is installed.
    this.set({
      error: null, errorLines: [],
      wgslWarning: res.wgslError
        ? 'Compiles and runs on WebGL2, but will not run on WebGPU:\n' + res.wgslError
        : vulkanUnsupportedReason(this.mat.renderMode),
    })
    return { ok: true, wgsl: null }
  }

  /** The verdict on what the material holds, once per session (when the inspector first opens it). */
  checkOnce(): void {
    if (this.verdictChecked) return
    this.verdictChecked = true
    this.verdict(this.mat.fragmentSource)
  }

  /** Store the current source, compile it, and on success advance the shader key so the preview picks it up. */
  compile(): void {
    const src = this.state.source
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.mat.fragmentSource = src
    const res = this.verdict(src)
    if (res.ok) {
      this.mat.refreshType()
      // Must be stamped AFTER refreshType: `compiledWgslType` records the hash this WGSL came from.
      this.mat.compiledWgsl = res.wgsl
      this.mat.compiledWgslType = res.wgsl ? this.mat.type : null
      // What a published game (no translator) checks before trusting the stored WGSL.
      this.mat.compiledWgslHash = res.wgsl ? customWgslHash(this.mat.renderMode, src, this.mat.uniforms) : null
    }
    this.compiledUniforms = uniformSig(this.mat.uniforms)
    this.set({ compiledSource: src })
    this.host.changed()
  }

  // --- The graph ------------------------------------------------------------------------------------------

  private parseSoon(): void {
    if (this.parseTimer) clearTimeout(this.parseTimer)
    this.parseTimer = setTimeout(() => { this.parseTimer = null; this.parseNow() }, 150)
  }

  parseNow(): void {
    if (!glslParserReady()) {
      void ensureGlslParser().then(() => { this.set({ parserReady: true }); this.parseNow() })
      return
    }
    const r = extractGraph(this.state.source, { mode: this.mat.renderMode, uniforms: this.mat.uniforms, pinned: this.state.layout.pinned })
    if (r.ok) {
      this.graphSource = this.state.source
      const positions = placeMissing(r.graph, this.state.layout.positions)
      this.set({
        graph: r.graph, parseError: null,
        ...(positions !== this.state.layout.positions ? { layout: { ...this.state.layout, positions } } : {}),
      })
    } else {
      this.set({ parseError: { message: r.error, line: r.line } })
    }
  }

  /** The positions a saved material keeps. Taken once, by the first panel to show this material. */
  adoptLayout(stored: GraphLayout | undefined): void {
    if (this.layoutAdopted) return
    this.layoutAdopted = true
    if (!stored) return
    const layout: GraphLayout = { positions: { ...stored.positions }, pinned: [...(stored.pinned ?? [])] }
    this.set({ layout })
    this.parseNow()
  }

  private capture(): Snapshot {
    const names = this.mat.uniforms.map(u => u.name)
    return {
      source: this.state.source,
      uniforms: this.mat.uniforms.map(u => ({ ...u, value: Array.isArray(u.value) ? [...u.value] : u.value })),
      values: names.filter(n => this.mat.properties.has(n)).map(n => [n, structuredCloneSafe(this.mat.properties.get(n))]),
      textures: names.filter(n => this.mat.textures.has(n)).map(n => [n, this.mat.textures.get(n) as string]),
      layout: { positions: { ...this.state.layout.positions }, pinned: [...this.state.layout.pinned] },
    }
  }

  private restore(s: Snapshot): void {
    for (const u of this.mat.uniforms) { this.mat.properties.delete(u.name); this.mat.textures.delete(u.name) }
    this.mat.uniforms = s.uniforms.map(u => ({ ...u, value: Array.isArray(u.value) ? [...u.value] : u.value }))
    for (const [k, v] of s.values) this.mat.properties.set(k, structuredCloneSafe(v))
    for (const [k, v] of s.textures) this.mat.textures.set(k, v)
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.mat.fragmentSource = s.source
    this.set({ source: s.source, layout: { positions: { ...s.layout.positions }, pinned: [...s.layout.pinned] } })
    this.parseNow()
    this.host.changed()
  }

  private applyUniforms(next: CustomUniform[], renames: { from: string; to: string }[] = []): void {
    const mat = this.mat
    for (const r of renames) {
      if (mat.properties.has(r.from)) { mat.properties.set(r.to, mat.properties.get(r.from)); mat.properties.delete(r.from) }
      if (mat.textures.has(r.from)) { mat.textures.set(r.to, mat.textures.get(r.from)!); mat.textures.delete(r.from) }
    }
    const keep = new Set(next.map(u => u.name))
    for (const u of mat.uniforms) {
      const renamed = renames.find(r => r.from === u.name)
      if (!keep.has(renamed ? renamed.to : u.name)) { mat.properties.delete(u.name); mat.textures.delete(u.name) }
    }
    for (const u of next)
      if (!isSamplerType(u.type) && !mat.properties.has(u.name)) mat.properties.set(u.name, u.value)
    mat.uniforms = next.map(u => ({ ...u }))
  }

  /**
   * Run a graph edit. The new source goes straight into the material (a graph edit is one deliberate act, unlike a
   * keystroke) and is drawn at once; it shows as unapplied until compiled. `at` places a node an add made.
   */
  apply(op: GraphOp, label: string, opts: { at?: XY; coalesceKey?: string } = {}): EditOutcome {
    if (this.state.parseError) {
      const r: EditOutcome = { ok: false, reason: 'The code has a syntax error: fix it before editing the graph.' }
      this.host.refuse?.(r.reason)
      return r
    }
    // The graph on screen is the source's own unless typing is still waiting to be parsed: then parse first.
    if (this.parseTimer) { clearTimeout(this.parseTimer); this.parseTimer = null; this.parseNow() }
    const before = this.capture()
    const out = applyGraphOp(this.state.source, {
      mode: this.mat.renderMode, uniforms: this.mat.uniforms, pinned: this.state.layout.pinned,
    }, op, this.state.graph && !this.state.parseError && this.graphSource === this.state.source ? this.state.graph : undefined)
    if (!out.ok) { this.host.refuse?.(out.reason); return out }
    this.applyUniforms(out.uniforms, out.uniformRenames)
    if (this.storeTimer) { clearTimeout(this.storeTimer); this.storeTimer = null }
    this.mat.fragmentSource = out.source
    let positions = renameKeys(this.state.layout.positions, out.renames)
    if (out.created && opts.at) positions = { ...positions, [out.created]: opts.at }
    positions = placeMissing(out.graph, positions)
    this.graphSource = out.source
    this.set({ source: out.source, graph: out.graph, parseError: null, layout: { positions, pinned: out.pinned } })
    const after = this.capture()
    this.host.push?.({ label, coalesceKey: opts.coalesceKey, undo: () => this.restore(before), redo: () => this.restore(after) })
    this.host.changed()
    return out
  }

  /** Nodes dragged on the canvas: positions only, recorded as one undo step. */
  move(moved: Record<string, XY>): void {
    const before = this.capture()
    this.set({ layout: { ...this.state.layout, positions: { ...this.state.layout.positions, ...moved } } })
    const after = this.capture()
    this.host.push?.({ label: 'Move nodes', undo: () => this.restore(before), redo: () => this.restore(after) })
    this.host.changed()
  }

  /** A whole new arrangement (Tidy). */
  arrange(positions: Record<string, XY>): void {
    const before = this.capture()
    this.set({ layout: { ...this.state.layout, positions } })
    const after = this.capture()
    this.host.push?.({ label: 'Tidy graph', undo: () => this.restore(before), redo: () => this.restore(after) })
    this.host.changed()
  }

  /** A parameter's value: written straight to the material, no recompile (like the Uniforms card's values). */
  setParamValue(name: string, value: unknown): void {
    const u = this.mat.uniforms.find(x => x.name === name)
    if (!u) return
    u.value = value
    this.mat.properties.set(name, value)
    this.set({})
    this.host.changed()
  }

  setParamTexture(name: string, texId: string | null): void {
    if (!texId) this.mat.textures.delete(name)
    else this.mat.textures.set(name, texId)
    this.set({})
    this.host.changed()
  }

  setCaret(offset: number | null): void {
    if (offset !== this.state.caret) this.set({ caret: offset })
  }

  /** Ask the code editor to select `span` and scroll it into view. */
  revealSpan(span: Span): void {
    if (span[0] < 0) return
    this.set({ reveal: { span, seq: ++this.revealSeq } })
  }
}

function structuredCloneSafe<T>(v: T): T {
  return Array.isArray(v) ? ([...v] as unknown as T) : v
}

const sessions = new WeakMap<CustomMaterial, ShaderSession>()

/** The session of `mat`, made on first use. */
export function shaderSessionFor(mat: CustomMaterial): ShaderSession {
  let s = sessions.get(mat)
  if (!s) { s = new ShaderSession(mat); sessions.set(mat, s) }
  return s
}

const NULL_STATE = null as ShaderSessionState | null
const noSubscribe = () => () => {}

/** Subscribe a component to `mat`'s session. The host (dirty flag, undo, refusals) is the caller's, refreshed each render. */
export function useShaderSession(mat: CustomMaterial | null, host: ShaderSessionHost): { session: ShaderSession | null; state: ShaderSessionState | null } {
  const session = useMemo(() => (mat ? shaderSessionFor(mat) : null), [mat])
  // Both editors register: merged, so the graph's `refuse` survives the inspector rendering after it.
  if (session) session.host = { ...session.host, ...host }
  const state = useSyncExternalStore(session?.subscribe ?? noSubscribe, session ? session.getSnapshot : () => NULL_STATE)
  return { session, state }
}
