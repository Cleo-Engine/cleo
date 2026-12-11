// Which materials have a Shader Graph arrangement to save, for the material tab's save (EngineContext). A leaf module
// with no imports on purpose: EngineContext reaching into the graph's own modules would make every edit to them
// re-run EngineContext under hot reload, and the contexts it feeds would come back as new objects.

export interface StoredGraphLayout {
  positions: Record<string, { x: number; y: number }>
  pinned: string[]
}

const providers = new WeakMap<object, () => StoredGraphLayout | undefined>()

/** A session says where its material's layout is read from. */
export function registerGraphLayout(material: object, read: () => StoredGraphLayout | undefined): void {
  providers.set(material, read)
}

/** The layout a save stores with `material`, when the graph has had it open. */
export function shaderGraphLayoutOf(material: unknown): StoredGraphLayout | undefined {
  return material && typeof material === 'object' ? providers.get(material)?.() : undefined
}
